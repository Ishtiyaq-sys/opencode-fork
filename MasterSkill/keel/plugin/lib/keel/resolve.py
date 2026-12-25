"""Dependency + conflict resolution. Pure functions over registry rows; deterministic."""
import shutil
from . import db, paths

def _cur(c, cid):
    return c.execute("select c.* from capabilities c join current cu on cu.id=c.id and cu.version=c.version where c.id=?", (cid,)).fetchone()

def closure(c, ids):
    """Transitive requires closure over capabilities. Returns (order, errors). Detects cycles (Tarjan SCC) and missing/unapproved deps."""
    errors, seen, graph = [], set(), {}
    stack = list(ids)
    while stack:
        x = stack.pop()
        if x in seen: continue
        seen.add(x); r = _cur(c, x)
        if not r: errors.append(dict(type="missing", ref=x)); graph[x] = []; continue
        if r["state"] not in ("approved", "tested", "operational"): errors.append(dict(type="not_installable", ref=x, state=r["state"]))
        deps = [d["ref"] for d in db.jd(r["requires"], []) if isinstance(d, dict) and not str(d.get("ref", "")).startswith("bin:") and not d.get("optional")]
        graph[x] = deps; stack.extend(deps)
    # Tarjan
    idx, low, on, st, comps, i = {}, {}, set(), [], [], [0]
    def sc(v):
        idx[v] = low[v] = i[0]; i[0] += 1; st.append(v); on.add(v)
        for w in graph.get(v, []):
            if w not in graph: continue
            if w not in idx: sc(w); low[v] = min(low[v], low[w])
            elif w in on: low[v] = min(low[v], idx[w])
        if low[v] == idx[v]:
            comp = []
            while True:
                w = st.pop(); on.discard(w); comp.append(w)
                if w == v: break
            comps.append(comp)
    for v in list(graph):
        if v not in idx: sc(v)
    for comp in comps:
        if len(comp) > 1 or (comp[0] in graph.get(comp[0], [])): errors.append(dict(type="cycle", members=sorted(comp)))
    order, done = [], set()
    def visit(v, path=()):
        if v in done or v in path: return
        for w in graph.get(v, []): visit(w, path + (v,))
        done.add(v); order.append(v)
    for v in graph: visit(v)
    return order, errors

def conflicts(c, ids, session_owners=None):
    """Direct + transitive conflicts among `ids`, and owner-domain collisions with active session owners."""
    session_owners = session_owners or {}
    errs = []; rows = {x: _cur(c, x) for x in ids}
    for a, ra in rows.items():
        if not ra: continue
        for b in db.jd(ra["conflicts_with"], []):
            if b in rows: errs.append(dict(type="conflict", a=a, b=b))
    seen_dom = {}
    for a, ra in rows.items():
        if not ra: continue
        for d in db.jd(ra["domains"], []):
            if d in seen_dom and seen_dom[d] != a: errs.append(dict(type="owner_collision", domain=d, a=seen_dom[d], b=a))
            seen_dom[d] = a
            cur = session_owners.get(d)
            if cur and cur != a: errs.append(dict(type="owner_collision", domain=d, a=cur, b=a, active=True))
    names = {}
    for a, ra in rows.items():
        if not ra: continue
        k = paths.norm_name(ra["name"] or a)
        if k in names and names[k] != a: errs.append(dict(type="alias_collision", name=ra["name"], a=names[k], b=a))
        names[k] = a
    return errs

def preflight(c, ids):
    """Binary/version requirements ('bin:ffmpeg') and resource hints."""
    errs = []
    for x in ids:
        r = _cur(c, x)
        if not r: continue
        for d in db.jd(r["requires"], []):
            ref = str(d.get("ref", "")) if isinstance(d, dict) else str(d)
            if ref.startswith("bin:") and not shutil.which(ref[4:]) and not (isinstance(d, dict) and d.get("optional")):
                errs.append(dict(type="missing_binary", capability=x, binary=ref[4:]))
        res = db.jd(r["resources"], {})
        for b in res.get("binaries", []):
            if not shutil.which(b): errs.append(dict(type="missing_binary", capability=x, binary=b))
    return errs
