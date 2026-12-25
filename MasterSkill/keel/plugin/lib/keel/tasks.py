"""Task contracts, criteria, steps (DAG), evidence, external-action ledger. Original request is stored verbatim and hashed."""
import os, json, time, uuid, hashlib, re
from . import db, paths

class TaskError(Exception): pass
def _now(): return time.strftime("%Y-%m-%dT%H:%M:%S%z")

def new(session, project, request, level="L2", criteria=None, brief="", assumptions=None, non_goals=None) -> dict:
    if level not in ("L2", "L3"): raise TaskError("contracts exist only for L2/L3")
    tid = "t" + uuid.uuid4().hex[:10]
    doc = dict(id=tid, level=level, project=project, session_ids=[session], original_request=request, original_sha256=hashlib.sha256(request.encode()).hexdigest(),
               brief=brief, assumptions=assumptions or [], non_goals=non_goals or [], criteria=[], steps=[], active_owners={}, permissions_needed=[],
               external_actions=[], checkpoints=[], status="open", created_at=_now())
    for i, ct in enumerate(criteria or [], 1):
        doc["criteria"].append(dict(id=f"c{i}", text=ct if isinstance(ct, str) else ct["text"], source="original" if isinstance(ct, str) else ct.get("source", "original"),
                                    method="verifier" if isinstance(ct, str) else ct.get("method", "verifier"), status="pending", evidence=[]))
    if not doc["criteria"]: doc["criteria"].append(dict(id="c1", text="Request is satisfied as stated", source="original", method="verifier", status="pending", evidence=[]))
    c = db.connect()
    with db.tx(c): c.execute("insert into tasks values(?,?,?,?,?,?,?,?)", (tid, project, "open", level, session, db.jl(doc), time.time(), time.time()))
    _mirror(doc); return doc

def _mirror(doc):
    d = paths.sub("evidence", doc["id"]); tmp = os.path.join(d, f".contract.{os.getpid()}.{uuid.uuid4().hex[:6]}.tmp")
    open(tmp, "w").write(json.dumps(doc, indent=1, ensure_ascii=False)); os.replace(tmp, os.path.join(d, "contract.json"))

def get(tid) -> dict:
    r = db.connect().execute("select doc from tasks where id=?", (tid,)).fetchone()
    if not r: raise TaskError(f"unknown task {tid}")
    return json.loads(r[0])

def _mut(tid, fn):
    c = db.connect()
    with db.tx(c):
        r = c.execute("select doc from tasks where id=?", (tid,)).fetchone()
        if not r: raise TaskError(f"unknown task {tid}")
        doc = json.loads(r[0]); out = fn(doc)
        c.execute("update tasks set doc=?, status=?, updated_at=? where id=?", (db.jl(doc), doc["status"], time.time(), tid))
    _mirror(doc); return out if out is not None else doc

def criterion_add(tid, text, source="user_added", method="verifier"):
    def f(d):
        n = len(d["criteria"]) + 1; d["criteria"].append(dict(id=f"c{n}", text=text, source=source, method=method, status="pending", evidence=[])); return d["criteria"][-1]
    return _mut(tid, f)

def criterion_set(tid, cid, status, evidence_ids=()):
    if status not in ("pending", "met", "unmet", "waived_by_user", "blocked"): raise TaskError("bad status")
    def f(d):
        cr = next((x for x in d["criteria"] if x["id"] == cid), None)
        if not cr: raise TaskError(f"no criterion {cid}")
        if status == "met" and not (list(evidence_ids) or cr["evidence"]): raise TaskError("a criterion cannot be 'met' without evidence ids")
        if status == "met":  # evidence must exist and not be a failing/stale result
            c = db.connect()
            for e in list(evidence_ids) + cr["evidence"]:
                row = c.execute("select doc from evidence where id=?", (e,)).fetchone()
                if not row: raise TaskError(f"unknown evidence {e}")
            bad = [json.loads(c.execute("select doc from evidence where id=?", (e,)).fetchone()[0])["result"] for e in list(evidence_ids) + cr["evidence"]]
            if all(b in ("fail", "stale", "error", "blocked") for b in bad): raise TaskError("all linked evidence failed/stale/error; criterion cannot be met")
        cr["status"] = status; cr["evidence"] = sorted(set(cr["evidence"]) | set(evidence_ids)); return cr
    return _mut(tid, f)

def step_add(tid, title, depends_on=(), owner=(), owned_paths=()):
    def f(d):
        sid = f"s{len(d['steps'])+1}"
        for dep in depends_on:
            if dep not in [s["id"] for s in d["steps"]]: raise TaskError(f"unknown dependency {dep}")
        d["steps"].append(dict(id=sid, title=title, depends_on=list(depends_on), owner_capabilities=list(owner), owned_paths=list(owned_paths), status="pending"))
        _assert_dag(d["steps"]); return d["steps"][-1]
    return _mut(tid, f)

def _assert_dag(steps):
    g = {s["id"]: s["depends_on"] for s in steps}; state = {}
    def v(x, p):
        if state.get(x) == 2: return
        if state.get(x) == 1: raise TaskError(f"dependency cycle through {x}")
        state[x] = 1
        for y in g.get(x, []): v(y, p)
        state[x] = 2
    for x in g: v(x, [])

def step_set(tid, sid, status):
    def f(d):
        s = next((x for x in d["steps"] if x["id"] == sid), None)
        if not s: raise TaskError(f"no step {sid}")
        if status == "running":
            blocked = [dep for dep in s["depends_on"] if next(x for x in d["steps"] if x["id"] == dep)["status"] != "done"]
            if blocked: raise TaskError(f"dependencies not done: {blocked}")
        s["status"] = status; return s
    return _mut(tid, f)

def evidence_add(tid, kind, result, summary="", artifact=None, command=None, output_ref=None, criteria=(), complete=True) -> dict:
    get(tid)
    eid = "e" + uuid.uuid4().hex[:10]; rec = dict(id=eid, task_id=tid, criterion_ids=list(criteria), kind=kind, result=result, summary=summary[:2000], complete=complete, created_at=_now())
    if command: rec["command"] = list(command)
    if artifact:
        st = os.stat(artifact); rec["artifact"] = dict(path=os.path.realpath(artifact), sha256=hashlib.sha256(open(artifact, "rb").read()).hexdigest() if st.st_size < 500_000_000 else "too-large",
                                                      mtime=time.strftime("%Y-%m-%dT%H:%M:%S%z", time.localtime(st.st_mtime)), bytes=st.st_size)
    if output_ref and os.path.isfile(output_ref): rec["output_ref"] = os.path.realpath(output_ref); rec["output_sha256"] = hashlib.sha256(open(output_ref, "rb").read()).hexdigest()
    c = db.connect()
    with db.tx(c): c.execute("insert into evidence values(?,?,?,?)", (eid, tid, db.jl(rec), time.time()))
    for cid in criteria:
        if cid not in [x["id"] for x in get(tid)["criteria"]]: raise TaskError(f"no criterion {cid}")
        _mut(tid, lambda d, cid=cid: next(x for x in d["criteria"] if x["id"] == cid)["evidence"].append(eid))
    return rec

def close(tid, status, reason=""):
    if status not in ("succeeded", "partial", "failed", "blocked", "cancelled", "needs_authorization"): raise TaskError("bad status")
    def f(d):
        unmet = [c["id"] for c in d["criteria"] if c["status"] in ("pending", "unmet", "blocked")]
        if status == "succeeded" and unmet: raise TaskError(f"cannot close as succeeded; unmet/pending criteria: {unmet}")
        if status != "succeeded" and not reason: raise TaskError("a reason is required for non-success status")
        d["status"] = status; d["status_reason"] = reason; d["closed_at"] = _now(); return d
    doc = _mut(tid, f)
    try:                                               # deterministic learning hooks: episode/failure memory + skill execution outcomes (no model call)
        from . import memory
        sess = doc["session_ids"][-1] if doc["session_ids"] else ""
        memory.episode_from_task(doc, sess); memory.record_outcomes(sess, doc)
    except Exception: pass
    return doc

def checkpoint(tid, reason):
    def f(d): d["checkpoints"].append(dict(at=_now(), reason=reason, criteria={c["id"]: c["status"] for c in d["criteria"]}, steps={s["id"]: s["status"] for s in d["steps"]})); return d["checkpoints"][-1]
    return _mut(tid, f)

def open_for_session(session):
    return [json.loads(r[0]) for r in db.connect().execute("select doc from tasks where session=? and status='open'", (session,))]

def digest(doc, limit=1500):
    lines = [f"Keel task {doc['id']} ({doc['level']}, {doc['status']}): {doc['original_request'][:200]!r}"]
    for c in doc["criteria"]: lines.append(f" - {c['id']} [{c['status']}] {c['text'][:140]} ({c['method']})")
    return "\n".join(lines)[:limit]

# ---- external actions (idempotency) ----
def act_begin(key, kind, task_id=""):
    c = db.connect()
    with db.tx(c):
        r = c.execute("select state from actions where key=?", (key,)).fetchone()
        if r and r["state"] in ("intended", "done"): raise TaskError(f"action '{key}' already {r['state']}; refusing duplicate")
        c.execute("insert or replace into actions values(?,?,?,?,?,?,?)", (key, task_id, kind, "intended", "", time.time(), time.time()))
    return dict(key=key, state="intended")

def act_end(key, state, result=""):
    if state not in ("done", "failed", "refused"): raise TaskError("bad state")
    c = db.connect()
    with db.tx(c):
        if not c.execute("select 1 from actions where key=?", (key,)).fetchone(): raise TaskError("unknown action; call begin first")
        c.execute("update actions set state=?, result=?, updated_at=? where key=?", (state, result[:2000], time.time(), key))
    return dict(key=key, state=state)

def adopt(tid, session):
    """Attach an open task from an earlier session to this session so the Stop gate and digests apply to it."""
    def f(d):
        if d["status"] != "open": raise TaskError(f"task {tid} is {d['status']}, nothing to adopt")
        if session not in d["session_ids"]: d["session_ids"].append(session)
        return d
    _mut(tid, f)
    c = db.connect()
    with db.tx(c): c.execute("update tasks set session=? where id=?", (session, tid))
    return get(tid)
