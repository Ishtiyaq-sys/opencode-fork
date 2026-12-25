"""Materialize approved capabilities into the native skills dir (leases, hash verification, settle wait, GC).
Never touches foreign skills. Physical files can be removed; resident model context cannot (documented in ARCHITECTURE)."""
import os, json, time, shutil, stat
from . import db, fm, paths, resolve, lifecycle

SETTLE_S = float(os.environ.get("KEEL_SETTLE_S", "3.5"))  # measured: 2.2s failed, 3.0s worked (experiments MD/ME)
LEASE_TTL = 12 * 3600
class MaterializeError(Exception):
    def __init__(self, msg, errors=None): super().__init__(msg); self.errors = errors or []

def _writable(path):
    for dp, dn, fn in os.walk(path):
        os.chmod(dp, 0o755)
        for f in fn:
            try: os.chmod(os.path.join(dp, f), 0o644)
            except OSError: pass

def _readonly(path):
    for dp, dn, fn in os.walk(path):
        for f in fn:
            try: os.chmod(os.path.join(dp, f), 0o444)
            except OSError: pass
    for dp, dn, fn in os.walk(path, topdown=False): os.chmod(dp, 0o555)

def verify_dir(path, expect_tree):
    t, _ = fm.tree_hash(path); return t == expect_tree

def use(cap_id: str, session: str = "cli", *, settle=True, pinned=False, ttl=LEASE_TTL, session_owners=None) -> dict:
    c = db.connect()
    kinds = {r["id"]: r["kind"] for r in c.execute("select c.id, c.kind from capabilities c join current u on u.id=c.id and u.version=c.version")}
    if kinds.get(cap_id, "skill") != "skill": raise MaterializeError(f"{cap_id} is a {kinds[cap_id]}, not a skill; it is run with `keel run`/`keel check`, not installed", [dict(type="not_a_skill", ref=cap_id)])
    order, errs = resolve.closure(c, [cap_id])
    errs += resolve.conflicts(c, order, session_owners) + resolve.preflight(c, order)
    if errs: raise MaterializeError(f"cannot use {cap_id}", errs)
    done, need_settle = [], False
    for cid in order:
        r = resolve._cur(c, cid); mf = json.load(open(os.path.join(r["vault_path"], ".keel-manifest.json")))
        if not verify_dir(r["vault_path"], mf["approved_tree_sha256"]):
            raise MaterializeError(f"approved vault copy of {cid} was modified", [dict(type="vault_tampered", ref=cid)])
        name = mf["native_name"]; target = os.path.join(paths.skills_dir(), name); fresh = False
        marker = os.path.join(target, ".keel-lease.json")
        if os.path.isdir(target):
            if not os.path.isfile(marker): raise MaterializeError(f"'{name}' exists and is not Keel-managed", [dict(type="foreign_skill_exists", name=name, path=target)])
            cur = json.load(open(marker))
            if cur.get("tree") == mf["approved_tree_sha256"] and verify_dir(target, cur["tree"]): fresh = False
            else: _writable(target); shutil.rmtree(target); fresh = True
        else: fresh = True
        if fresh:
            tmpbase = os.path.join(os.path.dirname(paths.skills_dir()), ".keel-tmp"); os.makedirs(tmpbase, exist_ok=True); os.makedirs(paths.skills_dir(), exist_ok=True)
            tmp = os.path.join(tmpbase, f"{name}.{os.getpid()}.{time.time_ns()}"); shutil.rmtree(tmp, ignore_errors=True)
            shutil.copytree(r["vault_path"], tmp, ignore=shutil.ignore_patterns(".keel-manifest.json"))
            json.dump(dict(id=cid, version=r["version"], tree=mf["approved_tree_sha256"], at=time.time()), open(os.path.join(tmp, ".keel-lease.json"), "w"))
            if not verify_dir(tmp, mf["approved_tree_sha256"]): shutil.rmtree(tmp); raise MaterializeError(f"copy of {cid} failed verification")
            try: os.rename(tmp, target); _readonly(target); need_settle = True
            except OSError:                                    # another session installed the same skill first: accept it only if it is byte-identical
                shutil.rmtree(tmp, ignore_errors=True)
                mk = os.path.join(target, ".keel-lease.json")
                if not (os.path.isfile(mk) and json.load(open(mk)).get("tree") == mf["approved_tree_sha256"] and verify_dir(target, mf["approved_tree_sha256"])): raise MaterializeError(f"could not install {cid}: concurrent write left a different '{name}'")
        with db.tx(c):
            c.execute("insert or replace into leases values(?,?,?,?,?,?,?,?)", (session, cid, r["version"], name, target, mf["approved_tree_sha256"], time.time() + ttl, int(pinned)))
        done.append(dict(id=cid, name=name, path=target, newly_written=fresh))
    if settle and need_settle: time.sleep(SETTLE_S)
    return dict(ok=True, installed=done, invoke=[d["name"] for d in done][-1], settled=bool(settle and need_settle), settle_s=SETTLE_S if need_settle else 0)

def gc(session: str | None = None, now=None) -> dict:
    """Drop this session's leases (or expired ones); delete Keel-managed dirs nobody holds and that are not pinned."""
    c = db.connect(); now = now or time.time(); removed = []
    with db.tx(c):
        if session: c.execute("delete from leases where session=? and pinned=0", (session,))
        c.execute("delete from leases where expires<? and pinned=0", (now,))
    root = paths.skills_dir()
    if os.path.isdir(root):
        held = {r["name"] for r in c.execute("select distinct name from leases")}
        for n in os.listdir(root):
            d = os.path.join(root, n)
            if os.path.isfile(os.path.join(d, ".keel-lease.json")) and n not in held:
                _writable(d); shutil.rmtree(d); removed.append(n)
    return dict(removed=removed)

def status() -> list:
    c = db.connect(); out = []
    for r in c.execute("select * from leases order by name"):
        ok = os.path.isdir(r["path"]) and verify_dir(r["path"], r["tree_sha256"])
        out.append(dict(session=r["session"], id=r["cap_id"], name=r["name"], pinned=bool(r["pinned"]), expires_in_s=int(r["expires"] - time.time()), intact=ok))
    return out

# ---------------- portable activation (read mode) ----------------
# Hosts without a Keel-managed skills directory (or hooks that verify delivery) activate a skill by reading its integrity-checked vault copy.
# The runtime can prove WHAT was offered (sha256 of every mandatory file); it cannot prove the model read or followed it: `ack` is self-attested and labelled so.
import hashlib, re as _re
_REQ_LINE = _re.compile(r"(?i)\b(must|required|mandatory|always|before (you )?(start|begin|proceed|writ))\b")
_REF = _re.compile(r"[`(\[]?((?:references?|scripts?|assets?|docs?|templates?|resources?|examples?|prompts?|rules?|guides?)/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+|[A-Za-z0-9_-]+\.md)")
def mandatory_refs(skill_dir, body):
    """Files the skill's own text marks as required (a line saying must/required/mandatory/always/before-you-start that names an existing file)."""
    out = []
    for line in body.splitlines():
        if _REQ_LINE.search(line):
            for m in _REF.finditer(line):
                rel = m.group(1)
                if rel != "SKILL.md" and rel not in out and os.path.isfile(os.path.join(skill_dir, rel)) and paths.within(skill_dir, os.path.join(skill_dir, rel)): out.append(rel)
    return out

def _fileinfo(root, rel):
    b = open(os.path.join(root, rel), "rb").read(); return dict(path=os.path.join(root, rel), rel=rel, bytes=len(b), approx_tokens=len(b) // 4, sha256=hashlib.sha256(b).hexdigest())

def activate(cap_id: str, session: str = "cli", *, session_owners=None, refresh=False) -> dict:
    c = db.connect()
    kinds = {r["id"]: r["kind"] for r in c.execute("select c.id, c.kind from capabilities c join current u on u.id=c.id and u.version=c.version")}
    if kinds.get(cap_id, "skill") != "skill": raise MaterializeError(f"{cap_id} is a {kinds[cap_id]}, not a skill; run it with `keel run`/`keel check`", [dict(type="not_a_skill", ref=cap_id)])
    order, errs = resolve.closure(c, [cap_id]); errs += resolve.conflicts(c, order, session_owners) + resolve.preflight(c, order)
    if errs: raise MaterializeError(f"cannot activate {cap_id}", errs)
    items = []; claims = []
    for cid in order:
        r = resolve._cur(c, cid); vdir = r["vault_path"]
        mf = json.load(open(os.path.join(vdir, ".keel-manifest.json")))
        if not verify_dir(vdir, mf["approved_tree_sha256"]): raise MaterializeError(f"approved vault copy of {cid} was modified", [dict(type="vault_tampered", ref=cid)])
        main = _fileinfo(vdir, "SKILL.md"); body = open(os.path.join(vdir, "SKILL.md"), encoding="utf-8", errors="replace").read()
        refs = mandatory_refs(vdir, body)
        listed = sorted(os.path.relpath(os.path.join(dp, f), vdir) for dp, _, fs in os.walk(vdir) for f in fs if f != ".keel-manifest.json")
        items.append(dict(id=cid, name=mf["native_name"], version=r["version"], tree=mf["approved_tree_sha256"], skill_file=main, mandatory_refs=[_fileinfo(vdir, x) for x in refs], other_files=[x for x in listed if x not in refs and x != "SKILL.md"][:60], other_files_total=len([x for x in listed if x not in refs and x != "SKILL.md"])))
        claims += [(dm, cid, r["version"]) for dm in db.jd(r["domains"], [])]
    if not refresh and all((c.execute("select tree_sha256 from ledger where session=? and event='activate' and cap_id=? order by ts desc limit 1", (session, it["id"])).fetchone() or [None])[0] == it["tree"] for it in items):
        return dict(ok=True, mode="read", already_active=True, items=[dict(id=it["id"], name=it["name"], version=it["version"], tree=it["tree"], skill_file=dict(path=it["skill_file"]["path"], sha256=it["skill_file"]["sha256"])) for it in items],
                    instruction="Already active in this session with the same content; nothing was recorded again. After compaction or in a fresh context request the full manifest with refresh (keel use ID --mode read --refresh) and re-read the files.")
    now = time.time()
    with db.tx(c):
        for dm, cid, ver in claims: c.execute("insert or ignore into owners values(?,?,?,?,?)", (session, dm, cid, ver, now))
        for it in items: c.execute("insert into ledger(ts,session,event,cap_id,version,tree_sha256,detail) values(?,?,?,?,?,?,?)", (now, session, "activate", it["id"], it["version"], it["tree"], db.jl(dict(mode="read", sha=it["skill_file"]["sha256"], refs={x["rel"]: x["sha256"] for x in it["mandatory_refs"]}))))
    return dict(ok=True, mode="read", items=items, instruction="Read every skill_file and mandatory_refs file COMPLETELY: `keel deliver <id> --rel <file> --page N` until it prints (EOF) (Keel then records the delivery and `keel ack` reports verified_by=read_log), or your own file tool (`keel slice FILE --start N` for large files). Then run `keel ack <id> --sha <skill_file.sha256>`. Do not act on a partial read. other_files are optional references: read them when the skill's text points to them.")

def _pages(text, max_chars):
    """Deterministic pages of whole lines (a line longer than a page is cut). Same text + same size -> same pages, so receipts are comparable."""
    pages, buf, used = [], [], 0
    for ln in text.splitlines():
        pieces = [ln[i:i + max_chars] for i in range(0, len(ln), max_chars)] or [""]
        for pc in pieces:
            if buf and used + len(pc) + 1 > max_chars: pages.append("\n".join(buf)); buf, used = [], 0
            buf.append(pc); used += len(pc) + 1
    pages.append("\n".join(buf)); return pages

def _activation(c, session, cap_id):
    r = c.execute("select detail, ts, version from ledger where session=? and event='activate' and cap_id=? order by ts desc limit 1", (session, cap_id)).fetchone()
    if not r: raise MaterializeError(f"{cap_id} was not activated in this session; run `keel use {cap_id} --mode read` first")
    return r

def deliver(cap_id: str, rel: str = "SKILL.md", page: int = 1, session: str = "cli", max_chars: int = 24000) -> dict:
    """Serve one page of an activated skill's file from the verified vault copy and record a read receipt in the session ledger.
    Receipts are what lets `ack` say verified_by=read_log instead of self-attested. Paging is the harness-independent answer to output truncation."""
    from . import slice as sl
    if not 2000 <= max_chars <= 200000: raise MaterializeError("max_chars must be 2000..200000")
    c = db.connect(); act = _activation(c, session, cap_id); r = resolve._cur(c, cap_id)
    if not r or r["version"] != act["version"]: raise MaterializeError(f"{cap_id} changed since activation; run `keel use {cap_id} --mode read` again")
    vdir = r["vault_path"]; mf = json.load(open(os.path.join(vdir, ".keel-manifest.json")))
    if not verify_dir(vdir, mf["approved_tree_sha256"]): raise MaterializeError(f"approved vault copy of {cap_id} was modified", [dict(type="vault_tampered", ref=cap_id)])
    fp = os.path.join(vdir, rel)
    if rel == ".keel-manifest.json" or not paths.within(vdir, fp) or not os.path.isfile(fp): raise MaterializeError(f"{rel} is not a file of {cap_id}")
    why = sl.secret_reason(fp)
    if why: raise MaterializeError(f"refused: {why}")
    raw = open(fp, "rb").read(); sha = hashlib.sha256(raw).hexdigest(); pgs = _pages(raw.decode("utf-8", "replace"), max_chars)
    if not 1 <= page <= len(pgs): raise MaterializeError(f"page {page} out of range 1..{len(pgs)}")
    with db.tx(c): c.execute("insert into ledger(ts,session,event,cap_id,version,tree_sha256,detail) values(?,?,?,?,?,?,?)", (time.time(), session, "read", cap_id, r["version"], mf["approved_tree_sha256"], db.jl(dict(rel=rel, sha=sha, page=page, pages=len(pgs), max=max_chars))))
    return dict(ok=True, id=cap_id, rel=rel, sha256=sha, page=page, pages=len(pgs), text=pgs[page - 1], next_page=page + 1 if page < len(pgs) else None, **receipts(session, cap_id))

def receipts(session: str, cap_id: str) -> dict:
    """Which required files (SKILL.md + the mandatory refs recorded at activation) have been served completely since the latest activation."""
    c = db.connect(); act = _activation(c, session, cap_id); d = json.loads(act["detail"] or "{}")
    need = {"SKILL.md": d.get("sha")}; need.update(d.get("refs") or {}); got = {}
    for r in c.execute("select detail from ledger where session=? and event='read' and cap_id=? and ts>=? order by ts", (session, cap_id, act["ts"])):
        x = json.loads(r["detail"]); 
        if x.get("sha") == need.get(x.get("rel")): got.setdefault((x["rel"], x["max"], x["pages"]), set()).add(x["page"])
    done = {k[0] for k, v in got.items() if v >= set(range(1, k[2] + 1))}
    return dict(required=sorted(need), delivered_complete=sorted(done & set(need)), outstanding=sorted(set(need) - done))

def ack(cap_id: str, sha: str, session: str = "cli", *, strict: bool = False) -> dict:
    c = db.connect(); r = _activation(c, session, cap_id)
    want = json.loads(r["detail"]).get("sha")
    if want != sha: raise MaterializeError(f"sha mismatch for {cap_id}: you read a different text than the one activated (or a stale copy); re-run `keel use {cap_id} --mode read` and read it again")
    rc = receipts(session, cap_id); verified = "read_log" if not rc["outstanding"] else "self"
    if strict and verified != "read_log": raise MaterializeError(f"{cap_id}: required files not delivered completely through Keel: {rc['outstanding']}", [dict(type="outstanding", ref=x) for x in rc["outstanding"]])
    with db.tx(c): c.execute("insert into ledger(ts,session,event,cap_id,detail) values(?,?,?,?,?)", (time.time(), session, "ack", cap_id, db.jl(dict(verified_by=verified, sha=sha, outstanding=rc["outstanding"]))))
    return dict(ok=True, id=cap_id, verified_by=verified, outstanding=rc["outstanding"], note=("verified from Keel's own delivery log: every required file was served in full" if verified == "read_log" else "self-attested: Keel verified the hash you reported, not that the text was read or is followed"))

def switch_owner(session: str, domain: str, cap_id: str) -> dict:
    """Change which skill owns a decision domain from a step boundary on. Oscillation-guarded (6 per session)."""
    c = db.connect(); cap = resolve._cur(c, cap_id)
    if not cap: raise MaterializeError("unknown capability")
    if domain not in db.jd(cap["domains"], []): raise MaterializeError(f"{cap_id} does not own decision domain '{domain}'")
    if c.execute("select count(*) from ledger where session=? and event='switch'", (session,)).fetchone()[0] >= 6: raise MaterializeError("too many owner switches in this session (oscillation guard); finish in a fresh subagent/session")
    old = c.execute("select cap_id from owners where session=? and domain=?", (session, domain)).fetchone()
    with db.tx(c):
        c.execute("insert or replace into owners values(?,?,?,?,?)", (session, domain, cap_id, cap["version"], time.time()))
        c.execute("insert into ledger(ts,session,event,cap_id,version,detail) values(?,?,?,?,?,?)", (time.time(), session, "switch", cap_id, cap["version"], json.dumps(dict(domain=domain, from_=old and old[0]))))
    note = (f"SUPERSESSION: for decision domain '{domain}', instructions from {old[0]} are superseded by {cap_id} from now on; where they disagree follow {cap_id}. {old[0]}'s guidance on other domains stays valid." if old else f"{cap_id} now owns '{domain}'.")
    return dict(switched=True, domain=domain, owner=cap_id, previous=old and old[0], notice=note, advisory="Loaded text cannot be unloaded; for severe contradictions use a fresh subagent seeded with the contract.")

def active_skills(session: str) -> list:
    """Logical activations for a session (read mode and native), with where to re-read them after compaction or in a fresh context."""
    c = db.connect(); out = {}
    for r in c.execute("select event, cap_id, version, detail from ledger where session=? and event in ('activate','ack','skill_invoke') order by ts", (session,)):
        e = out.setdefault(r["cap_id"], dict(id=r["cap_id"], version=r["version"], mode="native", acked=False))
        if r["event"] == "activate": e.update(mode="read", version=r["version"], sha=json.loads(r["detail"] or "{}").get("sha"), acked=False)
        if r["event"] == "ack": e["acked"] = True
    for e in out.values():
        cur = resolve._cur(c, e["id"])
        if cur:
            e["path"] = os.path.join(cur["vault_path"], "SKILL.md"); e["changed_since_activation"] = bool(e.get("sha")) and hashlib.sha256(open(e["path"], "rb").read()).hexdigest() != e["sha"] if os.path.exists(e["path"]) else None
    return list(out.values())
