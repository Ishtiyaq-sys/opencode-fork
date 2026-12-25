"""Keel harness API, version keel/1. One JSON request in, one JSON response out; the same envelope over `keel api` (one shot or --stdio JSON lines).
Request : {"api":"keel/1","id":<any>,"method":"retrieve","session":"<harness session id>","params":{...}}
Response: {"api":"keel/1","id":<echo>,"ok":true,"result":{...}}  or  {"api":"keel/1","id":<echo>,"ok":false,"error":{"code","message","details"}}
Rules: unknown params and unknown methods are errors (a typo never silently degrades); every state-changing method needs an explicit `session`
(no shared default: two harness sessions cannot see each other's tasks, owners or read receipts); the schema is docs/contracts/keel-api-v1.schema.json.
Compatible changes (new methods, new result fields) keep keel/1; anything else becomes keel/2 and keel/1 keeps working for one release."""
import json, os, re, sys, time, sqlite3
from . import db, paths, human

API = "keel/1"
SESSION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:@-]{2,127}$")
SHARED = {"cli", "default", "unknown", "none", "null"}      # CLI fallback names that would merge sessions

class ApiError(Exception):
    def __init__(self, code, message, details=None): super().__init__(message); self.code, self.details = code, details

METHODS = {}
def method(name, summary, params=None, session=True, writes=False):
    """params: {name: (type|tuple_of_types, required, default)}"""
    def deco(fn): METHODS[name] = dict(fn=fn, summary=summary, params=params or {}, session=session, writes=writes); return fn
    return deco

def _check_params(spec, given):
    unknown = sorted(set(given) - set(spec))
    if unknown: raise ApiError("bad_request", f"unknown parameter(s): {', '.join(unknown)}", dict(allowed=sorted(spec)))
    out = {}
    for k, (typ, req, default) in spec.items():
        if k in given and given[k] is not None:
            v = given[k]
            if not isinstance(v, typ) or (typ is int and isinstance(v, bool)): raise ApiError("bad_request", f"parameter '{k}' has the wrong type", dict(expected=getattr(typ, "__name__", str(typ))))
            out[k] = v
        elif req: raise ApiError("bad_request", f"missing parameter '{k}'")
        else: out[k] = default
    return out

def handle(req) -> dict:
    rid = req.get("id") if isinstance(req, dict) else None
    def fail(code, msg, details=None): return dict(api=API, id=rid, ok=False, error=dict(code=code, message=msg, details=details))
    try:
        if not isinstance(req, dict): return fail("bad_request", "request must be a JSON object")
        v = req.get("api", API)
        if v != API: return fail("unsupported_version", f"this runtime speaks {API}; asked for {v}", dict(supported=[API]))
        name = req.get("method")
        m = METHODS.get(name) if isinstance(name, str) else None
        if not m: return fail("unknown_method", f"unknown method {req.get('method')!r}", dict(methods=sorted(METHODS)))
        given = req.get("params")                             # a malformed request is reported before a missing session
        if given is not None and not isinstance(given, dict): raise ApiError("bad_request", "`params` must be a JSON object")
        sess = req.get("session")
        if m["session"]:
            if not isinstance(sess, str) or not SESSION_RE.match(sess) or sess.lower() in SHARED: raise ApiError("session_required", "an explicit, unique `session` (3-128 chars: letters, digits, . _ : @ -) is required; never share one across harness sessions")
        p = _check_params(m["params"], given or {})
        return dict(api=API, id=rid, ok=True, result=m["fn"](sess, **p))
    except ApiError as e: return fail(e.code, str(e), e.details)
    except human.HumanRequired as e: return fail("needs_human", str(e))
    except sqlite3.OperationalError as e: return fail("blocked", f"state store unavailable: {e}", dict(fix="set KEEL_HOME to a writable directory"))
    except Exception as e:
        from . import materialize, tasks, memory
        code = "refused" if isinstance(e, (materialize.MaterializeError, tasks.TaskError, memory.MemoryError_, FileNotFoundError)) else "internal"
        return fail(code, f"{type(e).__name__}: {e}", getattr(e, "errors", None) or None)

def serve(stdin=sys.stdin, stdout=sys.stdout):
    """JSON lines: one request per line, one response per line, until EOF. Keeps no state of its own besides the registry."""
    for line in stdin:
        if not line.strip(): continue
        try: req = json.loads(line)
        except ValueError: resp = dict(api=API, id=None, ok=False, error=dict(code="bad_request", message="not valid JSON", details=None))
        else: resp = handle(req)
        stdout.write(json.dumps(resp, ensure_ascii=False, default=str) + "\n"); stdout.flush()
    return 0

def _ledger(session, event, cap_id=None, detail=None):
    """Best effort: a read-only state directory must not stop retrieval (the CLI's `find` behaves the same)."""
    try: _ledger_write(session, event, cap_id, detail)
    except sqlite3.OperationalError: pass

def _ledger_write(session, event, cap_id, detail):
    c = db.connect()
    with db.tx(c): c.execute("insert into ledger(ts,session,event,cap_id,detail) values(?,?,?,?,?)", (time.time(), session, event, cap_id, db.jl(detail or {})))

def _own(tid, session):
    """A task is visible only to the sessions attached to it. `task.adopt` is the explicit way to take one over."""
    from . import tasks
    try: d = tasks.get(tid)
    except tasks.TaskError as e: raise ApiError("not_found", str(e))
    if session not in d["session_ids"]: raise ApiError("forbidden", f"task {tid} belongs to another session; use task.adopt to take it over")
    return d

def _owners(session): return {r["domain"]: r["cap_id"] for r in db.connect().execute("select * from owners where session=?", (session,))}

# ---------------------------------------------------------------- discovery
@method("describe", "Runtime version, host, supported API versions, methods and live registry counts.", session=False)
def _describe(_):
    from . import host
    c = db.connect()
    counts = {f"{r[0]}/{r[1]}": r[2] for r in c.execute("select c.kind, c.state, count(*) from capabilities c join current u on u.id=c.id and u.version=c.version group by 1,2")}
    return dict(api=API, supported=[API], runtime_version=host.runtime_version(), host=host.detect()[0], registry=counts, home=paths.home(),
                methods={k: dict(summary=v["summary"], writes=v["writes"], session_required=v["session"], params={p: dict(type=(t.__name__ if isinstance(t, type) else "|".join(x.__name__ for x in t)), required=r) for p, (t, r, _d) in v["params"].items()}) for k, v in sorted(METHODS.items())},
                session_policy="explicit unique session id per harness session; tasks, owners, activations and read receipts are scoped to it",
                guarantees=["no model calls", "unknown params rejected", "state-changing methods never use a shared default session", "text delivered by `deliver` comes from the hash-verified vault copy"])

# ---------------------------------------------------------------- retrieval and composition
@method("retrieve", "Rank capabilities for ONE need (bands: confident | candidates | abstain).", dict(query=(str, True, None), limit=(int, False, 5), domains=(list, False, None), discover=(bool, False, False), ungated=(bool, False, False)), writes=True)
def _retrieve(session, query, limit, domains, discover, ungated):
    from . import rank
    if not 1 <= limit <= 25: raise ApiError("bad_request", "limit must be 1..25")
    r = rank.find(query, limit=limit, discover=discover, domains=tuple(domains or ()), gate=not ungated)
    _ledger(session, "find", detail=dict(q=query[:200], band=r["band"], ids=[x["id"] for x in r["results"]], all=ungated))
    keep = ("id", "kind", "name", "state", "score", "coverage", "matched", "domains", "description", "installable", "suspicious", "confident")
    return dict(query=query, band=r["band"], reason=r.get("reason"), repaired=r.get("repaired"), results=[{k: x[k] for k in keep if k in x} for x in r["results"]])

@method("plan", "Split a request into intents, retrieve per intent, order confident picks by dependency, report conflicts and shared decision domains.", dict(query=(str, True, None), limit=(int, False, 3)), writes=True)
def _plan(session, query, limit):
    from . import intents
    r = intents.plan(query, limit=max(1, min(limit, 10)), session_owners=_owners(session))
    _ledger(session, "plan", detail=dict(q=query[:200], intents=len(r["intents"]), picks=[s["pick"] for s in r["steps"]])); return r

# ---------------------------------------------------------------- instruction delivery and context integrity
@method("activate", "Open a skill (and its requirement closure) for this session: manifest of files with sha256, mandatory references flagged. A repeat call returns a compact already_active answer unless refresh=true.", dict(id=(str, True, None), refresh=(bool, False, False)), writes=True)
def _activate(session, id, refresh):
    from . import materialize
    return materialize.activate(id, session, session_owners=_owners(session), refresh=refresh)

@method("deliver", "One page of a file of an activated skill, from the verified vault copy; records a read receipt. Page until next_page is null.", dict(id=(str, True, None), rel=(str, False, "SKILL.md"), page=(int, False, 1), max_chars=(int, False, 24000)), writes=True)
def _deliver(session, id, rel, page, max_chars):
    from . import materialize
    return materialize.deliver(id, rel, page, session, max_chars)

@method("ack", "Confirm the skill was read. verified_by=read_log when every required file was delivered in full through `deliver`; otherwise self (hash only). strict=true refuses self-attestation.", dict(id=(str, True, None), sha=(str, True, None), strict=(bool, False, False)), writes=True)
def _ack(session, id, sha, strict):
    from . import materialize
    return materialize.ack(id, sha, session, strict=strict)

@method("owner.switch", "Hand a decision domain to another skill from a step boundary on (supersession notice returned).", dict(domain=(str, True, None), id=(str, True, None)), writes=True)
def _switch(session, domain, id):
    from . import materialize
    return materialize.switch_owner(session, domain, id)

@method("context.restore", "Everything needed to rebuild context after compaction or in a fresh subagent: active skills (with delivery state), owners, open task digest.", dict(max_chars=(int, False, 4000)))
def _restore(session, max_chars):
    from . import materialize, tasks
    act = materialize.active_skills(session)
    for a in act:
        try: a["delivery"] = materialize.receipts(session, a["id"])
        except materialize.MaterializeError: pass
    open_tasks = tasks.open_for_session(session)
    return dict(session=session, active_skills=act, owners=_owners(session), open_tasks=[dict(id=d["id"], level=d["level"], digest=tasks.digest(d, max_chars)) for d in open_tasks],
                instruction="Re-deliver each active skill with `deliver` (changed_since_activation=true means activate it again) and continue the open task; do not restart it.")

# ---------------------------------------------------------------- task contract and evidence
@method("task.open", "Open a contract for L2/L3 work. The request is stored verbatim and hashed.", dict(request=(str, True, None), level=(str, False, "L2"), criteria=(list, False, None), brief=(str, False, ""), assumptions=(list, False, None), project=(str, False, None)), writes=True)
def _task_open(session, request, level, criteria, brief, assumptions, project):
    from . import tasks
    d = tasks.new(session, project or os.environ.get("KEEL_PROJECT") or os.getcwd(), request.strip(), level, criteria, brief, assumptions)
    return dict(id=d["id"], criteria=d["criteria"], status=d["status"])

@method("task.get", "The contract (or its digest) of a task attached to this session; with no id, the session's latest open task.", dict(id=(str, False, None), digest=(bool, False, False)))
def _task_get(session, id, digest):
    from . import tasks
    if not id:
        o = tasks.open_for_session(session)
        if not o: raise ApiError("not_found", "no open task for this session")
        id = o[-1]["id"]
    d = _own(id, session); return dict(digest=tasks.digest(d, 4000)) if digest else d

@method("task.adopt", "Attach an open task from an earlier session to this one (the only cross-session operation).", dict(id=(str, True, None)), writes=True)
def _task_adopt(session, id):
    from . import tasks
    return tasks.adopt(id, session)

@method("task.close", "Close a task. `done` is refused while a criterion lacks passing evidence.", dict(id=(str, True, None), status=(str, True, None), reason=(str, False, "")), writes=True)
def _task_close(session, id, status, reason):
    from . import tasks
    _own(id, session); return tasks.close(id, status, reason)

@method("step.add", "Add a step to the task DAG (cycles are refused).", dict(id=(str, True, None), title=(str, True, None), after=(list, False, None), owners=(list, False, None), paths=(list, False, None)), writes=True)
def _step_add(session, id, title, after, owners, paths):
    from . import tasks
    _own(id, session); return tasks.step_add(id, title, after or (), owners or (), paths or ())

@method("step.set", "Set a step status.", dict(id=(str, True, None), step=(str, True, None), status=(str, True, None)), writes=True)
def _step_set(session, id, step, status):
    from . import tasks
    _own(id, session); return tasks.step_set(id, step, status)

@method("evidence.add", "Attach evidence to a task and optionally map it to criteria.", dict(task=(str, True, None), kind=(str, True, None), result=(str, True, None), summary=(str, False, ""), artifact=(str, False, None), output_ref=(str, False, None), criteria=(list, False, None), complete=(bool, False, True)), writes=True)
def _evidence_add(session, task, kind, result, summary, artifact, output_ref, criteria, complete):
    from . import tasks
    _own(task, session); return tasks.evidence_add(task, kind, result, summary, artifact, None, output_ref, criteria or (), complete)

@method("criterion.set", "Mark a criterion met/failed/waived; `met` needs passing evidence ids.", dict(task=(str, True, None), criterion=(str, True, None), status=(str, True, None), evidence=(list, False, None)), writes=True)
def _criterion_set(session, task, criterion, status, evidence):
    from . import tasks
    _own(task, session); return tasks.criterion_set(task, criterion, status, evidence or ())

@method("verify", "Run an objective check (see describe.checks) on an artifact; optionally record it as task evidence.", dict(kind=(str, True, None), target=(str, False, None), args=(list, False, None), options=(dict, False, None), task=(str, False, None), criteria=(list, False, None)), writes=True)
def _verify(session, kind, target, args, options, task, criteria):
    from . import checks, checks2, tasks
    k = kind.replace("-", "_"); fn = checks.REGISTRY.get(k)
    if not fn: raise ApiError("bad_request", f"unknown check '{kind}'", dict(available=sorted(checks.REGISTRY)))
    if task: _own(task, session)
    a = ([target] if target else []) + list(args or []); opts = {x.replace("-", "_"): v for x, v in (options or {}).items()}
    need = 2 if k in ("prose", "added_claims", "av_sync", "fresh") else (0 if k in ("tests_weakened", "stubs") else 1)
    if len(a) < need: raise ApiError("bad_request", f"check '{kind}' needs {need} argument(s) (target + args)")
    if k in ("prose", "added_claims", "av_sync"): res = fn(a[0], a[1], **opts)
    elif k == "fresh": res = fn(a[0], a[1:])
    elif k in ("tests_weakened", "stubs"): res = fn(a[0] if a else ".", **opts)
    else: res = fn(a[0], **opts)
    d = paths.sub("evidence", "checks"); ref = os.path.join(d, f"{k}-{int(time.time() * 1000)}.json")
    with open(ref, "w") as f: json.dump(res, f, indent=1, default=str)
    res["output_ref"] = ref
    if task: res["evidence_id"] = tasks.evidence_add(task, k, res["result"], res["summary"], None, None, ref, criteria or ())["id"]
    return res

@method("action.begin", "Claim an irreversible/external action key before doing it; a repeated key is refused (no duplicate sends).", dict(key=(str, True, None), kind=(str, False, "external"), task=(str, False, "")), writes=True)
def _act_begin(session, key, kind, task):
    from . import tasks
    if task: _own(task, session)
    return tasks.act_begin(key, kind, task)

@method("action.end", "Record the outcome of a claimed action (done | failed | refused).", dict(key=(str, True, None), state=(str, True, None), result=(str, False, "")), writes=True)
def _act_end(session, key, state, result):
    from . import tasks
    return tasks.act_end(key, state, result)

# ---------------------------------------------------------------- memory
@method("memory.search", "Search project and global memory (stale entries hidden unless asked).", dict(query=(str, True, None), project=(str, False, None), kinds=(list, False, None), limit=(int, False, 5), stale=(bool, False, False)))
def _mem_search(session, query, project, kinds, limit, stale):
    from . import memory
    pid = memory.project_id(project or os.environ.get("KEEL_PROJECT") or os.getcwd())
    return memory.search(query, scopes=[pid, "global"], kinds=kinds, limit=max(1, min(limit, 25)), include_stale=stale)

@method("memory.add", "Store a durable fact. Secrets and injection patterns are refused; verified_outcome needs evidence ids.", dict(text=(str, True, None), kind=(str, True, None), source=(str, False, "inferred"), key=(str, False, None), evidence=(list, False, None), project=(str, False, None), scope=(str, False, "project"), ttl_days=(int, False, None)), writes=True)
def _mem_add(session, text, kind, source, key, evidence, project, scope, ttl_days):
    from . import memory
    sc = memory.project_id(project or os.environ.get("KEEL_PROJECT") or os.getcwd()) if scope == "project" else scope
    return memory.add(text, scope=sc, kind=kind, source=source, key=key, evidence=evidence or (), session=session, ttl_days=ttl_days)

def main(argv) -> int:
    """keel api [METHOD] [--session S] [--params JSON]   |   keel api --stdio   |   keel api --request JSON|-"""
    import argparse
    p = argparse.ArgumentParser(prog="keel api"); p.add_argument("method", nargs="?"); p.add_argument("--session"); p.add_argument("--params", default="{}"); p.add_argument("--request"); p.add_argument("--stdio", action="store_true")
    a = p.parse_args(argv)
    if a.stdio: return serve()
    if a.request: raw = sys.stdin.read() if a.request == "-" else a.request
    elif a.method:
        try: params = json.loads(a.params)
        except ValueError: params = "invalid"
        raw = json.dumps(dict(api=API, id=1, method=a.method, session=a.session or paths.session_id(), params=params))
    else: p.error("give a METHOD, --request, or --stdio")
    try: req = json.loads(raw)
    except ValueError: req = None
    resp = handle(req if req is not None else "invalid")
    print(json.dumps(resp, indent=1, ensure_ascii=False, default=str)); return 0 if resp["ok"] else 1
