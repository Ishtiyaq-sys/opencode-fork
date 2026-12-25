"""Controlled experience-to-capability learning. Candidates are generated deterministically from VERIFIED tasks, evaluated offline (no model call) and
promoted only with explicit human approval through the normal vault lifecycle. Core kernel/hooks/settings are never touched (PreToolUse protection)."""
import os, re, json, time, uuid, shutil, hashlib
from . import db, paths, scan, fm, lifecycle, rank, ingest, memory

class LearnError(Exception): pass

def _task_verified(doc):
    if doc["status"] != "succeeded": raise LearnError(f"task is {doc['status']}; only succeeded tasks can teach")
    c = db.connect()
    for x in doc["criteria"]:
        if x["status"] != "met" or not x["evidence"]: raise LearnError(f"criterion {x['id']} lacks verified evidence (false-success guard)")
        for e in x["evidence"]:
            r = c.execute("select doc from evidence where id=?", (e,)).fetchone(); res = json.loads(r[0])["result"] if r else "missing"
            if res != "pass": raise LearnError(f"evidence {e} is '{res}', not pass")

def propose(task_id, *, name=None, description=None, negatives=()):
    from . import tasks
    doc = tasks.get(task_id); _task_verified(doc)
    c = db.connect(); sess = doc["session_ids"][-1] if doc["session_ids"] else ""
    runs = [r for r in c.execute("select recipe, argv, status from runs where status='ok' order by started")]
    used = [r["cap_id"] for r in c.execute("select distinct cap_id from ledger where session=? and event='skill_invoke'", (sess,))]
    nm = paths.sanitize_skill_name(name or "learned-" + re.sub(r"[^a-z0-9]+", "-", doc["original_request"].lower())[:30])
    cid = "skill/" + nm
    if c.execute("select 1 from capabilities where id=?", (cid,)).fetchone(): raise LearnError(f"{cid} already exists in the registry")
    desc = (description or f"Use when asked to: {doc['original_request'].strip()[:160]}. Reusable procedure learned from a verified task.").strip()
    steps = "\n".join(f"{i}. {s['title']}" for i, s in enumerate(doc["steps"], 1)) or "1. (no recorded steps; reconstruct from criteria)"
    crit = "\n".join(f"- {x['text']} (verified by {x['method']})" for x in doc["criteria"])
    body = f"# {nm}\n\nProcedure distilled from verified task {doc['id']}.\n\n## When to use\n{doc['original_request'].strip()[:400]}\n\n## Steps\n{steps}\n\n## Acceptance\n{crit}\n\n## Provenance\nTask {doc['id']}; skills used: {', '.join(used) or 'none'}; evidence: {', '.join(sorted({e for x in doc['criteria'] for e in x['evidence']}))}.\nThis procedure is a starting point: re-check current requirements, versions and permissions before following it.\n"
    d = os.path.join(paths.sub("vault", "candidates"), nm); shutil.rmtree(d, ignore_errors=True); os.makedirs(d)
    open(os.path.join(d, "SKILL.md"), "w", encoding="utf-8").write(f"---\nname: {nm}\ndescription: {json.dumps(desc, ensure_ascii=False)}\n---\n{body}")
    evals = dict(should_trigger=[doc["original_request"].strip()[:300]], should_not_trigger=list(negatives) or [], held_out=True,
                 note="should_trigger comes from the source task; a candidate must additionally be evaluated on prompts NOT derived from that task")
    json.dump(evals, open(os.path.join(d, "evals.json"), "w"), indent=1)
    cand = dict(id=nm, cap_id=cid, task=task_id, dir=d, state="proposed", reasons=[], skills_used=used, recipe_runs=len(runs))
    with db.tx(c): c.execute("insert or replace into candidates values(?,?,?,?,?,?)", (nm, task_id, "proposed", db.jl(cand), time.time(), time.time()))
    return cand

def _clone_registry(dst):
    import sqlite3
    src = paths.db_path(); b = sqlite3.connect(src); t = sqlite3.connect(dst); b.backup(t); t.close(); b.close()

def evaluate(cand_id, positives=(), negatives=(), holdout=None):
    """Offline evaluation: static checks, overlap with existing capabilities, trigger precision on supplied prompts, and a retrieval-regression run on a held-out set with the candidate temporarily registered in a COPY of the registry."""
    c = db.connect(); row = c.execute("select doc from candidates where id=?", (cand_id,)).fetchone()
    if not row: raise LearnError("unknown candidate")
    cand = json.loads(row[0]); d = cand["dir"]; report = dict(checks={}, pass_=True)
    raw = open(os.path.join(d, "SKILL.md"), "rb").read(); p = fm.parse(raw)
    def chk(k, ok, why=""): report["checks"][k] = dict(ok=bool(ok), why=why); report["pass_"] &= bool(ok)
    chk("frontmatter_valid", p["ok"], ",".join(p["issues"]))
    chk("no_privileged_fields", not any(k in p["meta"] for k in ("allowed-tools", "hooks", "model")), "candidates may not request tool grants or hooks")
    blocks = [f for f in scan.scan_text(p["body"] + json.dumps(p["meta"])) if f["severity"] == "block"]
    chk("no_injection_patterns", not blocks, str(blocks[:1]))
    chk("description_length", len(str(p["meta"].get("description", ""))) <= 1000)
    # overlap with approved capabilities (FTS on the candidate description)
    ov = rank.find(str(p["meta"].get("description", "")), limit=3, thresholds=dict(min_raw=0, min_cov=0), gate=False)
    top = ov["results"][0] if ov["results"] else None
    cand_tok = {rank.stem(w) for w in rank.toks(str(p["meta"].get("description", "")))}; worst = (0.0, None)
    for r_ in ov["results"]:
        ex = {rank.stem(w) for w in rank.toks(r_["description"] + " " + (r_["name"] or ""))}; jac = len(cand_tok & ex) / max(1, len(cand_tok | ex))
        if jac > worst[0]: worst = (jac, r_["id"])
    report["nearest_existing"] = dict(id=worst[1], description_jaccard=round(worst[0], 2))
    chk("not_duplicate_of_existing", worst[0] < 0.5, f"description overlaps {worst[1]} (jaccard {worst[0]:.2f}); evaluate against it before promoting")
    # trigger + regression inside a registry copy so the real registry is untouched
    import tempfile, sqlite3, importlib
    tmpdir = tempfile.mkdtemp(prefix="keel-eval-"); old = os.environ.get("KEEL_HOME")
    try:
        shutil.copytree(paths.home(), tmpdir, dirs_exist_ok=True, ignore=shutil.ignore_patterns("vault", "evidence", "backups", "venv-cm"))
        os.environ["KEEL_HOME"] = tmpdir
        c2 = db.connect()
        def run_set(prompts):
            return [(q, rank.find(q, limit=3, gate=False)) for q in prompts]
        base = {q: (r["results"][0]["id"] if r["results"] and not r["abstain"] else None) for q, r in run_set(holdout or [])}
        # register candidate as approved in the copy
        nm = cand["id"]; desc = str(p["meta"].get("description", ""))
        with db.tx(c2):
            c2.execute("insert or replace into capabilities(id,version,kind,state,name,description,provides,context,source,license,created_at,updated_at) values(?,?,?,?,?,?,?,?,?,?,?,?)", (cand["cap_id"], "0+cand", "skill", "approved", nm, desc, "[]", db.jl(dict(core_tokens=fm.est_tokens(p["body"]))), "{}", "MIT", time.time(), time.time()))
            c2.execute("insert or replace into current values(?,?)", (cand["cap_id"], "0+cand")); c2.execute("delete from cap_fts where id=?", (cand["cap_id"],)); c2.execute("insert into cap_fts(id,name,description,triggers,provides) values(?,?,?,?,?)", (cand["cap_id"], nm, desc, "", ""))
        hits = sum(1 for q, r in run_set(positives) if r["results"] and not r["abstain"] and r["results"][0]["id"] == cand["cap_id"])
        false = sum(1 for q, r in run_set(negatives) if r["results"] and not r["abstain"] and r["results"][0]["id"] == cand["cap_id"])
        after = {q: (r["results"][0]["id"] if r["results"] and r.get("band", "confident" if not r["abstain"] else "abstain") != "abstain" else None) for q, r in run_set(holdout or [])}   # a near-tie that is no longer 'confident' still counts as displacement
        regress = [q for q in base if base[q] != after[q] and after[q] is not None and (after[q] == cand["cap_id"] or base[q] is not None)]   # candidate steals a prompt, or one existing capability replaces another
        drift = [q for q in base if base[q] != after[q] and q not in regress]               # abstain<->existing flips only: IDF/threshold drift (recalibrate), reported not failed
        report["trigger"] = dict(positives=len(positives), hit=hits, negatives=len(negatives), false_accept=false); report["regressions"] = dict(holdout=len(base), changed=len(regress), examples=[(q, base[q], after[q]) for q in regress[:3]], threshold_drift=len(drift))
        chk("triggers_on_positives", (not positives) or hits >= max(1, int(0.8 * len(positives))), f"{hits}/{len(positives)}")
        chk("not_greedy_on_negatives", false == 0, f"{false} false accepts")
        chk("no_retrieval_regression", not regress, f"{len(regress)} held-out prompts changed top result")
        chk("has_independent_positives", len(positives) >= 2, "need ≥2 positive prompts NOT taken from the source task (anti-overfitting)")
    finally:
        if old: os.environ["KEEL_HOME"] = old
        shutil.rmtree(tmpdir, ignore_errors=True)
    cand["state"] = "evaluated" if report["pass_"] else "failed_eval"; cand["report"] = report
    with db.tx(c): c.execute("update candidates set state=?, doc=?, updated_at=? where id=?", (cand["state"], db.jl(cand), time.time(), cand_id))
    return report

def promote(cand_id, *, approver, reason, license="MIT"):
    c = db.connect(); row = c.execute("select doc from candidates where id=?", (cand_id,)).fetchone()
    if not row: raise LearnError("unknown candidate")
    cand = json.loads(row[0])
    if cand["state"] != "evaluated": raise LearnError(f"candidate is '{cand['state']}'; it must pass evaluation first")
    if not approver or not reason or approver in ("auto", "model", "claude"): raise LearnError("promotion needs a named human approver and a reason; automatic promotion is not allowed")
    st = ingest.ingest(cand["dir"], license_hint=license)
    r = c.execute("select id,version from capabilities where src_path=?", (cand["dir"],)).fetchone()
    lifecycle.quarantine(r["id"], r["version"]); lifecycle.review(r["id"], r["version"], approver)
    out = lifecycle.approve(r["id"], r["version"], reviewer=approver, reason=f"learned from {cand['task']}: {reason}")
    with db.tx(c): c.execute("update candidates set state='promoted', updated_at=? where id=?", (time.time(), cand_id))
    return dict(promoted=r["id"], version=r["version"], approved_by=approver, rollback="keel rollback " + r["id"])
