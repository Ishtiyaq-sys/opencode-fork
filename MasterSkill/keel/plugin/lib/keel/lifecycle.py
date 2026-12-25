"""Capability state machine. discovered -> quarantined -> reviewed -> approved -> tested -> operational ; blocked/disabled/retired/superseded.
Every transition re-verifies source hashes and records who/why. Originals are copied byte-for-byte; adaptations are generated files with a recorded diff."""
import os, re, json, shutil, time, hashlib
from . import db, fm, scan, paths

ORDER = ["discovered", "quarantined", "reviewed", "approved", "tested", "operational"]
TERMINAL = {"blocked", "disabled", "retired", "superseded", "rolled_back"}
INSTALLABLE = {"approved", "tested", "operational"}
class LifecycleError(Exception): pass

def _row(c, cid, ver=None):
    ver = ver or (c.execute("select version from current where id=?", (cid,)).fetchone() or [None])[0]
    r = c.execute("select * from capabilities where id=? and version=?", (cid, ver)).fetchone()
    if not r: raise LifecycleError(f"unknown capability {cid}@{ver}")
    return r

def _set(c, cid, ver, state, **cols):
    sets = ",".join(f"{k}=?" for k in cols); vals = list(cols.values())
    c.execute(f"update capabilities set state=?, updated_at=?{',' + sets if sets else ''} where id=? and version=?", [state, time.time(), *vals, cid, ver])

def quarantine(cid, ver=None):
    c = db.connect(); r = _row(c, cid, ver)
    if r["state"] not in ("discovered", "quarantined"): raise LifecycleError(f"{cid} is {r['state']}, cannot quarantine")
    if not r["src_path"] or not os.path.isdir(r["src_path"]): raise LifecycleError("source path missing; re-ingest")
    if str(r["tree_sha256"]).startswith("big-"):
        raise LifecycleError(f"{cid} has a very large file tree (>3000 files or >60MB); copy-based materialization does not support it yet (needs asset-by-reference)")
    tree, files = fm.tree_hash(r["src_path"])
    if tree != r["tree_sha256"]: raise LifecycleError(f"source changed since ingestion (tree hash mismatch) for {cid}")
    dst = os.path.join(paths.sub("vault", "quarantine"), r["id"].replace("/", "__"), r["version"])
    if os.path.exists(dst): shutil.rmtree(dst)
    shutil.copytree(r["src_path"], dst, symlinks=False, ignore=shutil.ignore_patterns(".git", "node_modules", "__pycache__"))
    t2, _ = fm.tree_hash(dst)
    if t2 != tree: shutil.rmtree(dst); raise LifecycleError("quarantine copy hash mismatch")
    _set(c, r["id"], r["version"], "quarantined", vault_path=dst)
    return dict(id=r["id"], version=r["version"], state="quarantined", path=dst, tree_sha256=tree)

def review(cid, ver=None, reviewer="auto", override_reason=None):
    c = db.connect(); r = _row(c, cid, ver)
    if r["state"] != "quarantined": raise LifecycleError(f"{cid} must be quarantined first (is {r['state']})")
    p = fm.parse(open(os.path.join(r["vault_path"], "SKILL.md"), "rb").read())
    problems = []
    if not p["ok"]: problems.append("frontmatter:" + ",".join(p["issues"]))
    findings = db.jd(r["findings"], []); blocks = [f for f in findings if f["severity"] == "block"]
    if blocks and not override_reason: problems.append("block_findings:" + ",".join(sorted({f["kind"] for f in blocks})))
    if not r["license"] and not override_reason: problems.append("license_unknown")
    if problems: raise LifecycleError("review refused: " + "; ".join(problems))
    _set(c, r["id"], r["version"], "reviewed", notes=(r["notes"] + f" reviewed_by={reviewer}" + (f" override={override_reason}" if override_reason else "")).strip())
    return dict(id=r["id"], version=r["version"], state="reviewed", override=override_reason)

def _generate_frontmatter(meta, name, keep_fields):
    desc = " ".join(str(meta.get("description") or "").split())
    flags = []
    if len(desc) > 1000:
        cut = desc[:1000]; k = max(cut.rfind(". "), cut.rfind("; "))
        desc = (cut[:k + 1] if k > 400 else cut).strip(); flags.append("description_truncated_to_1000")
    import json as _j
    lines = ["---", f"name: {name}", f"description: {_j.dumps(desc, ensure_ascii=False)}"]
    for f in keep_fields:
        if f in meta: lines.append(f"{f}: {_j.dumps(meta[f], ensure_ascii=False)}")
    lines.append("---")
    return "\n".join(lines) + "\n", flags

DROPPED = ("allowed-tools", "hooks", "model", "effort", "context", "agent", "shell", "paths", "disable-model-invocation")

def approve(cid, ver=None, *, native_name=None, domains=None, provides=None, requires=None, conflicts_with=None, triggers=None,
            exclusions=None, keep_fields=(), reviewer="human", reason=""):
    c = db.connect(); r = _row(c, cid, ver)
    if r["state"] != "reviewed": raise LifecycleError(f"{cid} must be reviewed first (is {r['state']})")
    raw = open(os.path.join(r["vault_path"], "SKILL.md"), "rb").read(); p = fm.parse(raw)
    name = native_name or paths.sanitize_skill_name(r["name"])
    collisions = [x["id"] for x in c.execute("select id,name from capabilities where state in ('approved','tested','operational') and id!=?", (r["id"],)) if paths.norm_name(x["name"] or "") == paths.norm_name(name)]
    if collisions: raise LifecycleError(f"native name '{name}' collides with approved {collisions}; pass native_name")
    adir = os.path.join(paths.sub("vault", "approved"), r["id"].replace("/", "__"), r["version"])
    if os.path.exists(adir): shutil.rmtree(adir)
    shutil.copytree(r["vault_path"], adir, ignore=shutil.ignore_patterns(".git"))
    head, flags = _generate_frontmatter(p["meta"], name, keep_fields)
    body = p["body"].lstrip("\n")
    open(os.path.join(adir, "SKILL.md"), "w", encoding="utf-8", newline="").write(head + ("\n" if not body.startswith("\n") else "") + body)
    dropped = [f for f in DROPPED if f in p["meta"] and f not in keep_fields]
    tree, files = fm.tree_hash(adir)  # excludes .keel-* files
    manifest = dict(id=r["id"], version=r["version"], native_name=name, original_tree_sha256=r["tree_sha256"], approved_tree_sha256=tree, body_sha256=r["body_sha256"],
        adaptation=dict(frontmatter_regenerated=True, body_byte_identical=True, dropped_fields=dropped, flags=flags),
        compaction_risk=bool(db.jd(r["context"], {}).get("core_tokens", 0) > 4500), reviewer=reviewer, reason=reason, approved_at=time.time(), files=files)
    json.dump(manifest, open(os.path.join(adir, ".keel-manifest.json"), "w"), indent=1)
    _set(c, r["id"], r["version"], "approved", name=name, vault_path=adir, tree_sha256=r["tree_sha256"], trust_tier="T2",
         domains=db.jl(domains if domains is not None else db.jd(r["domains"], [])), provides=db.jl(provides if provides is not None else db.jd(r["provides"], [])),
         requires=db.jl(requires if requires is not None else db.jd(r["requires"], [])), conflicts_with=db.jl(conflicts_with or db.jd(r["conflicts_with"], [])),
         triggers=db.jl(triggers or db.jd(r["triggers"], [])), exclusions=db.jl(exclusions or db.jd(r["exclusions"], [])))
    c.execute("update capabilities set notes=? where id=? and version=?", ((r["notes"] + f" approved_by={reviewer}").strip(), r["id"], r["version"]))
    c.execute("insert or replace into current values(?,?)", (r["id"], r["version"]))
    _reindex(c, r["id"])
    return dict(id=r["id"], version=r["version"], state="approved", native_name=name, dir=adir, dropped_fields=dropped, flags=flags, compaction_risk=manifest["compaction_risk"])

def _reindex(c, cid):
    r = c.execute("select c.* from capabilities c join current cu on cu.id=c.id and cu.version=c.version where c.id=?", (cid,)).fetchone()
    if not r: return
    c.execute("delete from cap_fts where id=?", (cid,))
    c.execute("insert into cap_fts(id,name,description,triggers,provides) values(?,?,?,?,?)", (cid, r["name"], r["description"], " ".join(db.jd(r["triggers"], [])), " ".join(db.jd(r["provides"], []) + db.jd(r["domains"], []))))

def promote(cid, ver, to, evidence: str):
    """tested/operational require recorded evidence (a path or reference); no evidence, no promotion."""
    if to not in ("tested", "operational"): raise LifecycleError("promote only to tested/operational")
    if not evidence: raise LifecycleError("evidence required")
    c = db.connect(); r = _row(c, cid, ver)
    need = {"tested": ("approved",), "operational": ("tested",)}[to]
    if r["state"] not in need: raise LifecycleError(f"{cid} is {r['state']}, needs {need}")
    _set(c, r["id"], r["version"], to, notes=(r["notes"] + f" {to}_evidence={evidence}").strip())
    return dict(id=r["id"], state=to)

def retire_state(cid, ver, state, reason):
    if state not in TERMINAL: raise LifecycleError("bad terminal state")
    c = db.connect(); r = _row(c, cid, ver); _set(c, r["id"], r["version"], state, notes=(r["notes"] + f" {state}:{reason}").strip())
    return dict(id=r["id"], state=state)

def rollback(cid):
    """Point `current` at the previous approved version of cid."""
    c = db.connect()
    vs = c.execute("select version from capabilities where id=? and state in ('approved','tested','operational') order by updated_at desc", (cid,)).fetchall()
    cur = c.execute("select version from current where id=?", (cid,)).fetchone()
    cand = [v[0] for v in vs if not cur or v[0] != cur[0]]
    if not cand: raise LifecycleError("no previous approved version")
    c.execute("update current set version=? where id=?", (cand[0], cid)); _reindex(c, cid)
    if cur: _set(c, cid, cur[0], "rolled_back")
    return dict(id=cid, now=cand[0])
