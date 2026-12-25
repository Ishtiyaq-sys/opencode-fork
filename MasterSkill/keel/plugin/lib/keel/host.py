"""Host detection, capability profile and hook translation. Stdlib only.
Detection is evidence-based and conservative: an explicit --host/KEEL_HOST wins; otherwise only markers a host itself sets; otherwise `generic`.
API-key variables are never markers (a shell profile can set OPENCODE_* keys inside any host). Unknown means strictest assumptions: no gates are enforced."""
import os, json, sys, shutil
from . import paths

VERSION_FILE = "VERSION"
def _root(): return os.path.realpath(os.path.join(os.path.dirname(__file__), "..", ".."))
def hosts():
    for p in (os.path.join(_root(), "data", "hosts.json"), os.path.join(_root(), "assets", "hosts.json")):
        if os.path.exists(p): return {k: v for k, v in json.load(open(p)).items() if not k.startswith("_")}
    return {}
def runtime_version():
    for p in (os.path.join(_root(), VERSION_FILE), os.path.join(_root(), "..", VERSION_FILE)):
        if os.path.exists(p): return open(p).read().strip()
    return "0.0.0-dev"
def code_hash(root=None):
    """Identity of the runtime code (lib, data, kernel): equal across the Claude plugin, the portable skill and an installed copy built from the same source.
    A version string alone cannot show a stale copy of the same version (audit F2)."""
    import hashlib
    root = root or _root(); h = hashlib.sha256()
    for sub in ("lib", "data", "kernel"):
        for dp, dn, fn in os.walk(os.path.join(root, sub)):
            dn[:] = sorted(d for d in dn if not d.startswith(".") and d != "__pycache__")
            for f in sorted(x for x in fn if not x.endswith(".pyc") and not x.startswith(".")):
                p = os.path.join(dp, f); h.update(os.path.relpath(p, root).encode() + b"\0"); h.update(open(p, "rb").read())
    return h.hexdigest()[:16]

def detect(explicit=None):
    H = hosts(); ev = []
    name = explicit or os.environ.get("KEEL_HOST")
    if name:
        if name not in H: return "generic", [f"unknown host '{name}' given explicitly; treated as generic"]
        return name, [f"explicit ({'--host' if explicit else 'KEEL_HOST'})"]
    for k, v in H.items():
        for m in v.get("markers", []):
            if os.environ.get(m["env"]): ev.append(f"{m['env']} set ({k}{'' if m['verified'] else ', unverified marker'})"); return k, ev
    return "generic", ["no host marker found"]

def profile(name):
    """E1..E5 environment profile (see research/portable/02_HOSTS.md). Shell/Python availability is probed here, hooks come from the host table."""
    H = hosts().get(name) or hosts()["generic"]; hk = H.get("hooks", {})
    has_hooks = hk.get("supported") is True or hk.get("supported") == "plugin"
    return "E1" if has_hooks else "E2"

def home_writable():
    h = paths.home()
    try: os.makedirs(h, exist_ok=True); t = os.path.join(h, f".w{os.getpid()}"); open(t, "w").close(); os.unlink(t); return True
    except OSError: return False

def report(explicit=None):
    name, ev = detect(explicit); H = hosts().get(name) or {}; hk = H.get("hooks", {}); enforced = []; missing = []
    if profile(name) == "E1":
        enforced = list(H["enforces"]) if "enforces" in H else ["protected-path write gate", "skill owner gate", "stop gate (open contract)" if hk.get("can_block_stop", True) else None, "context injection" if hk.get("context_injection") is True else None]      # `enforces`: what the host's adapter really implements
        if "enforces" in H: missing.append("skill owner gate and stop gate are advisory here: this adapter implements only " + ", ".join(H["enforces"]))
        if hk.get("known_gap"): missing.append(hk["known_gap"])
        if hk.get("can_block_stop") is False: missing.append("this host cannot block a stop: finish contracts and run `keel task show` yourself before reporting done")
        ci = hk.get("context_injection")
        if isinstance(ci, str) and ci != "unconfirmed": missing.append("context injection: " + ci)
        elif ci is not True: missing.append("context injection unconfirmed: kernel rules apply only through SKILL.md")
    else:
        missing += ["no hooks: gates, stop check and kernel injection are advisory (instructions only)"]
    if not H.get("live_tested"): missing.append("documentation-based adapter: not live-tested in this repository")
    wr = home_writable()
    if not wr: missing.append(f"state directory not writable ({paths.home()}): retrieval works, tasks/memory/jobs do not persist")
    tools = {t: bool(shutil.which(t)) for t in ("python3", "ffmpeg", "pandoc", "git", "rg", "node")}
    return dict(host=name, label=H.get("label"), evidence=ev, profile=profile(name), live_tested=bool(H.get("live_tested")), enforced=[e for e in enforced if e], limitations=missing,
                runtime_version=runtime_version(), build=code_hash(), home=paths.home(), home_writable=wr, skill_dirs=H.get("user_skill_dirs", []), tools=tools)

# ---------------- hook translation ----------------
def to_core(host, payload):
    """Host event payload -> the canonical (Claude-shaped) event consumed by the shared handlers. Returns None when the event is not one we handle."""
    H = hosts().get(host) or {}; evmap = H.get("events", {}); tmap = H.get("tools", {})
    if host == "claude": return payload
    raw_ev = payload.get("hook_event_name") or payload.get("event") or ""
    ev = evmap.get(raw_ev)
    if not ev: return None
    d = dict(payload); d["hook_event_name"] = ev
    d["session_id"] = payload.get("session_id") or payload.get("sessionID") or payload.get("session") or ""
    d["cwd"] = payload.get("cwd") or os.getcwd()
    if ev in ("PreToolUse", "PostToolUse"):
        tool = payload.get("tool_name") or payload.get("tool") or ""
        d["tool_name"] = tmap.get(tool, "other:" + tool)                       # unknown tool -> no gate applies, but it is visible in the ledger
        d["tool_input"] = payload.get("tool_input") or payload.get("args") or {}
        if "tool_response" not in d and "tool_result" in payload: d["tool_response"] = payload["tool_result"]
    return d

def from_core(host, ev_raw, reply):
    """Shared-handler reply (Claude-shaped dict) -> (stdout dict, exit code) for the host."""
    if host in ("claude", "codex", "generic") or not reply: return reply or {}, 0
    h = reply.get("hookSpecificOutput") or {}; ctx = h.get("additionalContext"); out = {}
    if host == "gemini":
        if ctx: out["hookSpecificOutput"] = {"hookEventName": ev_raw, "additionalContext": ctx}
        if h.get("permissionDecision") == "deny": out.update(decision="deny", reason=h.get("permissionDecisionReason", "blocked by Keel"))
        if reply.get("decision") == "block": out.update(decision="deny", reason=reply.get("reason", "Keel stop gate"))
        return out, 0
    if host == "opencode":                                             # consumed by the JS plugin, not by the host
        if ctx: out["context"] = ctx
        if h.get("permissionDecision") == "deny": out.update(deny=True, reason=h.get("permissionDecisionReason", "blocked by Keel"))
        if reply.get("decision") == "block": out.update(advisory=reply.get("reason", ""))        # OpenCode cannot block a stop
        return out, 0
    return reply, 0

def run_hook(host, stdin_text):
    """Entry for `keel hook --host H`. Never raises; a translation failure leaves the host unaffected (fails open) except where the core handler itself denies."""
    from . import hooks
    try: payload = json.loads(stdin_text or "{}")
    except ValueError: return {}, 0
    core = to_core(host, payload)
    if core is None: return {}, 0
    import io, contextlib
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        sys.stdin = io.StringIO(json.dumps(core)); hooks.main()
    try: reply = json.loads(buf.getvalue() or "{}")
    except ValueError: reply = {}
    return from_core(host, payload.get("hook_event_name") or payload.get("event") or "", reply)
