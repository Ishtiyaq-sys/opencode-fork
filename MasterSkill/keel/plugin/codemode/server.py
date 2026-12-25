"""keel-cm: Code Mode MCP server. Proxies configured MCP servers behind FastMCP CodeMode (search / get_schema / execute) with a deny-by-default
authorization policy, call caps, evidence files for large results, and structured error envelopes.
Config: $KEEL_HOME/codemode.json   {"servers": {name: {command,args,env}}, "policy": {...}}"""
import os, sys, json, time, hashlib, asyncio, contextvars, uuid, re
from fastmcp import FastMCP
from fastmcp.server import create_proxy
from fastmcp.server.middleware import Middleware
from fastmcp.exceptions import ToolError
from fastmcp.experimental.transforms.code_mode import CodeMode
try:
    from mcp_types import TextContent      # mcp SDK v2 layout (fastmcp 4.x)
except ImportError:
    from mcp.types import TextContent      # mcp SDK v1 layout (fastmcp 3.x)

HOME = os.path.realpath(os.environ.get("KEEL_HOME") or os.path.expanduser("~/.local/share/keel"))
CFG = os.environ.get("KEEL_CM_CONFIG") or os.path.join(HOME, "codemode.json")
CALLS = contextvars.ContextVar("keel_cm_calls", default=None)

def load_cfg(path=CFG):
    c = json.load(open(path)) if os.path.exists(path) else {"servers": {}}
    c.setdefault("policy", {}); p = c["policy"]
    p.setdefault("classes", {})            # "server_tool" or "tool" -> read | write | external
    p.setdefault("allow_write", [])        # tools approved to run without elicitation (explicit, reviewed)
    p.setdefault("max_tool_calls", 50); p.setdefault("timeout_s", 120); p.setdefault("max_result_chars", 8000)
    p.setdefault("elicit_for_write", True)
    return c

def evidence_dir(): d = os.path.join(HOME, "evidence", "codemode"); os.makedirs(d, exist_ok=True); return d
def save(obj, name="result"):
    b = json.dumps(obj, default=str, indent=1).encode(); h = hashlib.sha256(b).hexdigest()
    p = os.path.join(evidence_dir(), f"{int(time.time()*1000)}-{re.sub(r'[^A-Za-z0-9_.-]', '_', name)[:40]}-{h[:8]}.json"); open(p, "wb").write(b)
    return dict(path=p, sha256=h, bytes=len(b))

class Policy(Middleware):
    """Authorization for every proxied tool call, including calls made from inside execute(). Server-declared annotations are NOT trusted:
    a tool is 'read' only if the config classes it as read, or (when unclassified) the server marks it read-only AND policy.trust_annotations is true."""
    def __init__(self, cfg): self.cfg = cfg; self.p = cfg["policy"]
    def classify(self, name):
        return self.p["classes"].get(name)   # exact tool name (proxied tools are prefixed with the server name when several servers are configured)
    async def on_call_tool(self, context, call_next):
        name = context.message.name
        if name in ("execute", "search", "get_schema", "save_evidence"): return await call_next(context)
        cls = self.classify(name)
        if cls is None and self.p.get("trust_annotations"):
            try:
                t = await context.fastmcp_context.fastmcp.get_tool(name); a = getattr(t, "annotations", None)
                cls = "read" if a and (getattr(a, "read_only_hint", None) or getattr(a, "readOnlyHint", False)) else None
            except Exception: cls = None
        cls = cls or "write"                     # deny-by-default: unknown means may mutate
        calls = CALLS.get()
        if calls is not None:
            if len(calls) >= self.p["max_tool_calls"]: raise ToolError(f"policy: more than {self.p['max_tool_calls']} tool calls in one execute")
        if cls != "read" and name not in self.p["allow_write"]:
            ok = False
            if self.p["elicit_for_write"] and context.fastmcp_context is not None:
                try:
                    r = await context.fastmcp_context.elicit(f"Allow Code Mode to call {cls} tool '{name}' with {json.dumps(context.message.arguments)[:200]}?", response_type=None)
                    ok = getattr(r, "action", "") == "accept"
                except Exception: ok = False
            if not ok:
                _audit("denied", name, cls, context.message.arguments); raise ToolError(f"policy: '{name}' is class '{cls}' and requires approval; denied (add to policy.allow_write only after review)")
        _audit("allowed", name, cls, context.message.arguments)
        try: res = await call_next(context)
        except Exception as e:
            if calls is not None: calls.append(dict(tool=name, ok=False, error=str(e)[:200]))
            raise
        failed = bool(getattr(res, "is_error", False))
        if calls is not None: calls.append(dict(tool=name, ok=not failed, **({"error": "".join(getattr(b, "text", "") for b in res.content)[:200]} if failed else {})))
        return res

def _audit(decision, name, cls, args):
    with open(os.path.join(evidence_dir(), "audit.jsonl"), "a") as f: f.write(json.dumps(dict(ts=time.time(), decision=decision, tool=name, cls=cls, args=str(args)[:300])) + "\n")

class Envelope(Middleware):
    """Wrap execute(): track calls, return structured errors with completed_calls, offload oversized results to evidence files."""
    def __init__(self, cfg): self.p = cfg["policy"]
    async def on_call_tool(self, context, call_next):
        if context.message.name != "execute": return await call_next(context)
        calls = []; tok = CALLS.set(calls)
        try:
            res = await call_next(context)
        except ToolError as e:
            raise ToolError(json.dumps(dict(ok=False, error=str(e)[:400], completed_calls=[c for c in calls if c["ok"]][-20:], failed=[c for c in calls if not c["ok"]][-3:], n_calls=len(calls), note="side effects of completed calls are NOT rolled back; check before retrying")))
        except Exception as e:
            raise ToolError(json.dumps(dict(ok=False, error=f"{type(e).__name__}: {e}"[:400], completed_calls=[c for c in calls if c["ok"]][-20:], n_calls=len(calls))))
        finally: CALLS.reset(tok)
        try:
            txt = "".join(getattr(b, "text", "") for b in res.content)
            if len(txt) > self.p["max_result_chars"]:
                ref = save(json.loads(txt) if txt[:1] in "[{" else txt, "execute-result")
                res.content = [TextContent(type="text", text=json.dumps(dict(ok=True, truncated=True, chars=len(txt), preview=txt[:600], evidence=ref, n_calls=len(calls))))]
                res.structured_content = None
            else:
                pass
        except Exception: pass
        return res

def _shared_factory(single, timeout):
    """One persistent backend connection per event loop (stdio servers are expensive to spawn); the Client context is re-entrant, so ProxyTool's own 'async with' just reuses it."""
    holders = {}
    async def factory():
        from fastmcp import Client
        key = id(asyncio.get_running_loop())
        if key not in holders:
            c = Client(single, timeout=timeout); await c.__aenter__(); holders[key] = c
        return holders[key]
    return factory

def _discover(servers, timeout=60):
    """Discover backend tools with the plain FastMCP Client (tolerant of servers built on older MCP SDKs; the ProxyProvider list path
    is not: fastmcp 4.2.6 + mcp 2.3.0 rejected the official filesystem server's tools/list, see docs/EVIDENCE_M3.md) and wrap each as a ProxyTool."""
    from fastmcp import Client
    from fastmcp.server.providers.proxy import ProxyTool
    async def go():
        out = []
        for name, cfg in servers.items():
            single = {"mcpServers": {name: cfg}}
            async with Client(single) as c: tools = await c.list_tools()
            factory = _shared_factory(single, timeout)
            for t in tools:
                pt = ProxyTool.from_mcp_tool(factory, t)
                if len(servers) > 1: pt = pt.model_copy(update={"name": f"{name}_{t.name}"})
                out.append(pt)
        return out
    try: asyncio.get_running_loop()
    except RuntimeError: return asyncio.run(go())
    import concurrent.futures
    with concurrent.futures.ThreadPoolExecutor(1) as ex: return ex.submit(lambda: asyncio.run(go())).result()

def build(cfg=None) -> FastMCP:
    cfg = cfg or load_cfg()
    mcp = FastMCP("keel-cm")
    for t in _discover(cfg["servers"], cfg["policy"]["timeout_s"]) if cfg["servers"] else []: mcp.add_tool(t)
    @mcp.tool(annotations={"readOnlyHint": False})
    def save_evidence(name: str, data: object) -> dict:
        """Store a JSON value as an evidence file; returns {path, sha256, bytes}. Use for large intermediate results."""
        return save(data, name)
    mcp.add_middleware(Policy(cfg)); mcp.add_middleware(Envelope(cfg))
    p = cfg["policy"]
    mcp.add_transform(CodeMode(max_tool_calls=p["max_tool_calls"], wall_clock_timeout_secs=p["timeout_s"]))
    return mcp

if __name__ == "__main__": build().run()
