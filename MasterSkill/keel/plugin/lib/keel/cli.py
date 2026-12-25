"""keel CLI. Structured JSON output (except slice/task show which print text). Errors: JSON {error,...} on stderr with nonzero exit."""
import argparse, json, os, sys, time, shutil, subprocess, sqlite3
from . import paths, db, human

def out(o, code=0):
    print(json.dumps(o, indent=1, ensure_ascii=False, default=str)); return code
def err(msg, code=2, **kw):
    print(json.dumps(dict(error=msg, **kw), ensure_ascii=False, default=str), file=sys.stderr); return code
def sess(a): return getattr(a, "session", None) or paths.session_id()
def csv(s): return [x.strip() for x in s.split(",") if x.strip()] if s else None

def main(argv=None):
    argv = sys.argv[1:] if argv is None else list(argv)
    if argv[:1] == ["api"]:                                   # harness API: its own envelope, no argparse subcommand table
        from . import api; return api.main(argv[1:])
    P = argparse.ArgumentParser(prog="keel"); S = P.add_subparsers(dest="cmd", required=True)
    def add(name, **kw): return S.add_parser(name, **kw)
    p = add("find"); p.add_argument("query"); p.add_argument("--limit", type=int, default=5); p.add_argument("--discover", action="store_true"); p.add_argument("--tags"); p.add_argument("--domains"); p.add_argument("--all", action="store_true", help="show the ungated ranking (you decide); use when the bands abstained but you suspect a capability exists")
    p = add("deliver"); p.add_argument("id"); p.add_argument("--rel", default="SKILL.md"); p.add_argument("--page", type=int, default=1); p.add_argument("--max-chars", type=int, default=24000); p.add_argument("--session")
    p = add("plan"); p.add_argument("query"); p.add_argument("--limit", type=int, default=3); p.add_argument("--session")
    p = add("host"); p.add_argument("--host"); p = add("host-hook"); p.add_argument("--host", required=True)
    p = add("skill"); p.add_argument("action", choices=["install", "rollback", "uninstall", "status"]); p.add_argument("--link"); p.add_argument("--purge", action="store_true"); p.add_argument("--yes", action="store_true")
    p = add("adapter"); p.add_argument("action", choices=["install", "remove", "show", "bootstrap", "unbootstrap"]); p.add_argument("name"); p.add_argument("--target"); p.add_argument("--launcher"); p.add_argument("--yes", action="store_true")
    add("misses"); p = add("ack"); p.add_argument("id"); p.add_argument("--sha", required=True); p.add_argument("--session")
    p = add("ingest"); p.add_argument("path"); p.add_argument("--license"); p.add_argument("--repo")
    add("dedupe")
    for n in ("quarantine", "review", "approve", "block", "disable", "retire", "rollback", "show", "use", "pin", "unpin"):
        p = add(n); p.add_argument("id"); p.add_argument("--version"); p.add_argument("--session")
        if n == "use": p.add_argument("--mode", choices=["auto", "native", "read"], default="auto", help="native: install into the host skills dir (Claude Code); read: return the verified vault path to read (portable)"); p.add_argument("--host"); p.add_argument("--refresh", action="store_true", help="read mode: send the full manifest again although the skill is already active in this session")
        if n in ("review", "approve"): p.add_argument("--reviewer", default="human")
        if n == "review": p.add_argument("--override-reason")
        if n == "approve":
            for f in ("domains", "provides", "requires", "conflicts", "triggers", "exclusions", "name", "keep-fields", "reason"): p.add_argument("--" + f)
        if n in ("block", "disable", "retire"): p.add_argument("--reason", required=True)
    p = add("promote"); p.add_argument("id"); p.add_argument("--version"); p.add_argument("--to", required=True); p.add_argument("--evidence", required=True)
    p = add("gc"); p.add_argument("--session")
    add("leases")
    p = add("switch"); p.add_argument("domain"); p.add_argument("id"); p.add_argument("--session")
    p = add("owners"); p.add_argument("--session")
    p = add("register"); p.add_argument("manifest"); p.add_argument("--evidence")
    p = add("calibrate"); p.add_argument("queries"); p.add_argument("--target-precision", type=float, default=0.9)
    t = add("task"); ts = t.add_subparsers(dest="sub", required=True)
    q = ts.add_parser("new"); q.add_argument("--request-file", required=True); q.add_argument("--level", default="L2"); q.add_argument("--criterion", action="append", default=[]); q.add_argument("--brief", default=""); q.add_argument("--assume", action="append", default=[]); q.add_argument("--session")
    q = ts.add_parser("show"); q.add_argument("id", nargs="?"); q.add_argument("--json", action="store_true"); q.add_argument("--session")
    q = ts.add_parser("criterion-add"); q.add_argument("id"); q.add_argument("text"); q.add_argument("--method", default="verifier")
    q = ts.add_parser("criterion-set"); q.add_argument("id"); q.add_argument("cid"); q.add_argument("status"); q.add_argument("--evidence", action="append", default=[])
    q = ts.add_parser("step-add"); q.add_argument("id"); q.add_argument("title"); q.add_argument("--after", action="append", default=[]); q.add_argument("--owner", action="append", default=[]); q.add_argument("--path", action="append", default=[])
    q = ts.add_parser("step-set"); q.add_argument("id"); q.add_argument("sid"); q.add_argument("status")
    q = ts.add_parser("close"); q.add_argument("id"); q.add_argument("status"); q.add_argument("--reason", default="")
    q = ts.add_parser("adopt"); q.add_argument("id"); q.add_argument("--session")
    q = ts.add_parser("checkpoint"); q.add_argument("id"); q.add_argument("--reason", default="manual")
    e = add("evidence"); es = e.add_subparsers(dest="sub", required=True)
    q = es.add_parser("add"); q.add_argument("task"); q.add_argument("--kind", required=True); q.add_argument("--result", required=True); q.add_argument("--summary", default=""); q.add_argument("--artifact"); q.add_argument("--output"); q.add_argument("--criterion", action="append", default=[]); q.add_argument("--incomplete", action="store_true")
    q = es.add_parser("list"); q.add_argument("task")
    q = es.add_parser("from-check"); q.add_argument("task"); q.add_argument("check_json"); q.add_argument("--criterion", action="append", default=[])
    k = add("check"); k.add_argument("kind"); k.add_argument("args", nargs="*"); k.add_argument("--task"); k.add_argument("--criterion", action="append", default=[]); k.add_argument("--opt", action="append", default=[], help="key=value options")
    p = add("run"); p.add_argument("recipe"); p.add_argument("--args-json", default="{}"); p.add_argument("--root", action="append"); p.add_argument("--timeout", type=int)
    p = add("exec"); p.add_argument("--timeout", type=int, default=120); p.add_argument("argv", nargs=argparse.REMAINDER)
    p = add("cancel"); p.add_argument("run_id")
    a_ = add("act"); acs = a_.add_subparsers(dest="sub", required=True)
    q = acs.add_parser("begin"); q.add_argument("key"); q.add_argument("--kind", default="external"); q.add_argument("--task", default="")
    q = acs.add_parser("end"); q.add_argument("key"); q.add_argument("state"); q.add_argument("--result", default="")
    p = add("slice"); p.add_argument("file"); p.add_argument("--start", type=int, default=1); p.add_argument("--end", type=int)
    p = add("ref"); p.add_argument("id"); p.add_argument("file")
    m_ = add("mem"); ms = m_.add_subparsers(dest="sub", required=True)
    q = ms.add_parser("add"); q.add_argument("text"); q.add_argument("--kind", required=True); q.add_argument("--scope", default="project"); q.add_argument("--source", default="inferred"); q.add_argument("--key"); q.add_argument("--evidence", action="append", default=[]); q.add_argument("--ref", action="append", default=[]); q.add_argument("--ttl-days", type=int)
    q = ms.add_parser("search"); q.add_argument("query"); q.add_argument("--scope", default="project"); q.add_argument("--kind", action="append"); q.add_argument("--stale", action="store_true")
    q = ms.add_parser("correct"); q.add_argument("id"); q.add_argument("text")
    q = ms.add_parser("forget"); q.add_argument("--id"); q.add_argument("--scope"); q.add_argument("--query")
    q = ms.add_parser("digest"); q = ms.add_parser("gc")
    l_ = add("learn"); ls = l_.add_subparsers(dest="sub", required=True)
    q = ls.add_parser("propose"); q.add_argument("task"); q.add_argument("--name"); q.add_argument("--negative", action="append", default=[])
    q = ls.add_parser("eval"); q.add_argument("id"); q.add_argument("--positives", required=True); q.add_argument("--negatives", required=True); q.add_argument("--holdout", required=True)
    q = ls.add_parser("promote"); q.add_argument("id"); q.add_argument("--approver", required=True); q.add_argument("--reason", required=True)
    q = ls.add_parser("list"); q = ls.add_parser("outcomes"); q.add_argument("--cap")
    j_ = add("job"); js = j_.add_subparsers(dest="sub", required=True)
    q = js.add_parser("add"); q.add_argument("file"); q = js.add_parser("list"); q = js.add_parser("tick"); q = js.add_parser("run"); q.add_argument("id"); q.add_argument("--force", action="store_true")
    for n in ("pause", "resume", "done"): q = js.add_parser(n); q.add_argument("id")
    q = js.add_parser("approvals"); q.add_argument("--state", default="pending"); q = js.add_parser("approve"); q.add_argument("id"); q.add_argument("--by", required=True); q = js.add_parser("reject"); q.add_argument("id"); q.add_argument("--by", required=True)
    q = js.add_parser("units"); q.add_argument("--outdir")
    q = add("code-index"); q.add_argument("path", nargs="?", default=".")
    p = add("tts"); p.add_argument("text"); p.add_argument("out"); p.add_argument("--voice")
    p = add("captions"); p.add_argument("media"); p.add_argument("out_base")
    p = add("scholar"); p.add_argument("query", nargs="?"); p.add_argument("--doi"); p.add_argument("--limit", type=int, default=5)
    p = add("capabilities"); p.add_argument("--domain"); p.add_argument("--md", action="store_true"); p.add_argument("--full", action="store_true", help="every provider of every domain (about 36 KB); default is one line per domain")
    p = add("profile"); p.add_argument("action", choices=["show", "diff", "apply", "restore"]); p.add_argument("--level", default="standard", choices=["standard", "strict"]); p.add_argument("--settings", default=os.path.expanduser("~/.claude/settings.json")); p.add_argument("--yes", action="store_true"); p.add_argument("--backup")
    p = add("playbook"); p.add_argument("domain")
    add("doctor"); add("stats"); add("cm-setup"); add("cm-enable"); add("cm-disable")
    p = add("hook"); p.add_argument("event")
    a = P.parse_args(argv)
    try: return dispatch(a)
    except human.HumanRequired as e: return err(str(e), code=3)
    except sqlite3.OperationalError as e:
        if "readonly" in str(e).lower():
            st = db.schema_status()
            if not st["state_dir_writable"]: print(json.dumps(dict(error="blocked: the state directory is not writable, so this command (which records state) cannot run", home=paths.home(), fix="set KEEL_HOME to a writable directory (for a sandboxed workspace: KEEL_HOME=<workspace>/.keel)")), file=sys.stderr); return 3
            print(json.dumps(dict(error="blocked: registry schema is newer than this runtime", schema=st, fix="install the matching or newer Keel skill/runtime")), file=sys.stderr); return 3
        return err(f"OperationalError: {e}")
    except Exception as e:
        return err(f"{type(e).__name__}: {e}", **({"details": getattr(e, "errors", None)} if getattr(e, "errors", None) else {}))

def ledger_add(c, session, event, cap_id=None, detail=None):
    with db.tx(c): c.execute("insert into ledger(ts,session,event,cap_id,detail) values(?,?,?,?,?)", (time.time(), session, event, cap_id, db.jl(detail or {})))

def _record_miss(c, session, cap_id):
    """The agent loaded a capability that its last `keel find` did not show: a controlled override. Logged so aliases/cards can be improved from real misses."""
    r = c.execute("select ts, detail from ledger where session=? and event='find' order by ts desc limit 1", (session,)).fetchone()
    if r and time.time() - r["ts"] < 3600:
        d = json.loads(r["detail"] or "{}")
        if cap_id not in d.get("ids", []): ledger_add(c, session, "retrieval_miss", cap_id, dict(q=d.get("q"), band=d.get("band"), loaded=cap_id))

def dispatch(a):
    from . import rank, ingest, lifecycle, materialize, resolve, tasks, checks, runner, slice as sl, host as host_mod
    c = db.connect(); cmd = a.cmd
    if cmd == "find":
        r = rank.find(a.query, limit=a.limit, discover=a.discover, tags=csv(a.tags) or (), domains=csv(a.domains) or (), gate=not a.all)
        ids = [x["id"] for x in r["results"]]
        try: ledger_add(c, sess(a), "find", detail=dict(q=a.query[:200], band=r["band"], ids=ids, all=bool(a.all)))
        except Exception: pass
        slim = [{k: x[k] for k in ("id", "kind", "name", "state", "score", "coverage", "matched", "domains", "description", "installable", "suspicious") if k in x} | ({"confident": x["confident"]} if "confident" in x else {}) for x in r["results"]]
        advice = {"confident": "Top result is a confident match: `keel use <id>` (skills) or `keel run`/`keel check` (executables). You may still decline it.",
                  "candidates": "No single confident match. Read the one-line cards and choose one, or decline and use native tools. Re-run with a different phrasing or `--all` if none fits.",
                  "abstain": "Nothing relevant was found: use native tools, or `keel find --all \"<need>\"` to see the ungated ranking."}[r["band"]]
        return out(dict(query=a.query, band=r["band"], advice=advice, repaired=r.get("repaired"), results=slim, reason=r.get("reason")))
    if cmd == "deliver":
        try: r = materialize.deliver(a.id, a.rel, a.page, sess(a), a.max_chars)
        except materialize.MaterializeError as e: return err(str(e), details=e.errors or None)
        print(r["text"]); print(f"# END {a.rel} page {r['page']}/{r['pages']} sha256={r['sha256'][:16]} " + (f"(continue with --page {r['next_page']})" if r["next_page"] else "(EOF)") + f" outstanding={r['outstanding']}"); return 0
    if cmd == "plan":
        from . import intents
        owners = {r["domain"]: r["cap_id"] for r in c.execute("select * from owners where session=?", (sess(a),))}
        r = intents.plan(a.query, limit=a.limit, session_owners=owners)
        try: ledger_add(c, sess(a), "plan", detail=dict(q=a.query[:200], intents=len(r["intents"]), picks=[s["pick"] for s in r["steps"]]))
        except Exception: pass
        return out(r)
    if cmd == "host": return out(host_mod.report(a.host))
    if cmd in ("skill", "adapter"):
        from . import install as ins
        try:
            if cmd == "skill":
                if a.action == "status":
                    cur = os.path.join(ins.rt_dir(), "current"); return out(dict(runtime_version=host_mod.runtime_version(), current=os.path.realpath(cur) if os.path.islink(cur) else None, installed=[v for v in ins._history() if os.path.isdir(os.path.join(ins.rt_dir(), v))], adapters=ins.adapters(), link=a.link and os.path.realpath(a.link)))
                if a.yes and a.action in ("install", "uninstall"): human.confirm(f"skill {a.action}" + (f" and link {a.link}" if a.link else ""))
                return out({"install": lambda: ins.skill_install(a.link, a.yes), "rollback": lambda: ins.skill_rollback(a.yes), "uninstall": lambda: ins.skill_uninstall(a.link, a.purge, a.yes)}[a.action]())
            if a.action == "show": return out(dict(target=ins.DEFAULT_TARGETS.get(a.name), note="dry-run preview: `keel adapter install NAME` without --yes", preview=ins.adapter_install(a.name, a.target, a.launcher, False)))
            if a.yes and a.action != "show": human.confirm(f"change {a.name} ({a.action}); this edits another program's configuration")
            if a.action in ("bootstrap", "unbootstrap"): return out(ins.bootstrap(a.name, a.action == "unbootstrap", a.yes))
            return out(ins.adapter_install(a.name, a.target, a.launcher, a.yes) if a.action == "install" else ins.adapter_remove(a.name, a.target, a.yes))
        except ins.InstallError as e: return err(str(e))
    if cmd == "host-hook":
        o, code = host_mod.run_hook(a.host, sys.stdin.read()); print(json.dumps(o)); return code
    if cmd == "misses":
        rows = c.execute("select ts, session, detail from ledger where event='retrieval_miss' order by ts desc limit 50").fetchall()
        return out([dict(ts=r["ts"], session=r["session"], **json.loads(r["detail"] or "{}")) for r in rows])
    if cmd == "ingest": return out(ingest.ingest(os.path.realpath(a.path), repo_hint=a.repo, license_hint=a.license))
    if cmd == "dedupe":
        g = ingest.near_duplicates(); return out(dict(groups=len(g), sample=dict(list(g.items())[:5])))
    if cmd == "quarantine": return out(lifecycle.quarantine(a.id, a.version))
    if cmd == "review":
        if a.override_reason: human.confirm(f"review {a.id} OVERRIDING scanner findings: {a.override_reason}")
        return out(lifecycle.review(a.id, a.version, a.reviewer, a.override_reason))
    if cmd == "approve":
        human.confirm(f"approve {a.id} for routing and loading (reviewer {a.reviewer})")
        return out(lifecycle.approve(a.id, a.version, native_name=a.name, domains=csv(a.domains), provides=csv(a.provides),
            requires=[{"ref": x} for x in csv(a.requires) or []] if a.requires is not None else None, conflicts_with=csv(a.conflicts), triggers=csv(a.triggers), exclusions=csv(a.exclusions),
            keep_fields=tuple(csv(a.keep_fields) or ()), reviewer=a.reviewer, reason=a.reason or ""))
    if cmd in ("block", "disable", "retire"): return out(lifecycle.retire_state(a.id, a.version, {"block": "blocked", "disable": "disabled", "retire": "retired"}[cmd], a.reason))
    if cmd == "rollback": return out(lifecycle.rollback(a.id))
    if cmd == "promote": return out(lifecycle.promote(a.id, a.version, a.to, a.evidence))
    if cmd == "show":
        r = resolve._cur(c, a.id) if not a.version else c.execute("select * from capabilities where id=? and version=?", (a.id, a.version)).fetchone()
        if not r: return err("not found")
        d = dict(r); [d.update({k: db.jd(d[k])}) for k in ("domains", "provides", "requires", "conflicts_with", "context", "findings", "source", "permissions") if k in d]; return out(d)
    if cmd == "use":
        _record_miss(c, sess(a), a.id)
        owners = {r["domain"]: r["cap_id"] for r in c.execute("select * from owners where session=?", (sess(a),))}
        mode = a.mode if a.mode != "auto" else ("native" if host_mod.detect(getattr(a, "host", None))[0] == "claude" else "read")
        if mode == "read": return out(materialize.activate(a.id, sess(a), session_owners=owners, refresh=getattr(a, "refresh", False)))
        return out(materialize.use(a.id, sess(a), session_owners=owners))
    if cmd == "ack": return out(materialize.ack(a.id, a.sha, sess(a)))
    if cmd in ("pin", "unpin"):
        if cmd == "pin": return out(materialize.use(a.id, "*", pinned=True))
        with db.tx(c): c.execute("update leases set pinned=0 where cap_id=? and session='*'", (a.id,))
        return out(dict(unpinned=a.id))
    if cmd == "gc": return out(materialize.gc(a.session))
    if cmd == "leases": return out(materialize.status())
    if cmd == "switch":
        try: return out(materialize.switch_owner(sess(a), a.domain, a.id))
        except materialize.MaterializeError as e: return err(str(e))
    if cmd == "owners": return out([dict(r) for r in c.execute("select * from owners where session=?", (sess(a),))])
    if cmd == "register": return out(_register(a, c))
    if cmd == "calibrate": return out(_calibrate(a))
    if cmd == "task": return _task(a)
    if cmd == "evidence":
        if a.sub == "list":
            rows = [json.loads(r[0]) for r in c.execute("select doc from evidence where task_id=? order by created_at", (a.task,))]
            return out([dict(id=r["id"], kind=r["kind"], result=r["result"], summary=r["summary"][:120], criteria=r["criterion_ids"]) for r in rows])
        if a.sub == "add": return out(tasks.evidence_add(a.task, a.kind, a.result, a.summary, a.artifact, None, a.output, a.criterion, not a.incomplete))
        r = json.load(open(a.check_json)); return out(tasks.evidence_add(a.task, r["kind"], r["result"], r["summary"], None, None, a.check_json, a.criterion))
    if cmd == "check": return _check(a)
    if cmd == "run":
        res = runner.run_recipe(a.recipe, json.loads(a.args_json), roots=a.root, timeout=a.timeout); return out(res, 0 if res["status"] == "ok" else 1)
    if cmd == "exec":
        av = a.argv[1:] if a.argv and a.argv[0] == "--" else a.argv
        res = runner.exec_argv(av, timeout=a.timeout); return out(res, 0 if res["status"] == "ok" else 1)
    if cmd == "cancel": return out(runner.cancel(a.run_id))
    if cmd == "act": return out(tasks.act_begin(a.key, a.kind, a.task) if a.sub == "begin" else tasks.act_end(a.key, a.state, a.result))
    if cmd == "slice":
        text, info = sl.slice_file(a.file, a.start, a.end); print(text); return 0 if info["complete"] else 0
    if cmd == "ref":
        r = resolve._cur(c, a.id)
        if not r: return err("unknown capability")
        base = r["vault_path"]; fp = os.path.realpath(os.path.join(base, a.file))
        if not paths.within(base, fp): return err("path escapes capability directory")
        text, info = sl.slice_file(fp, 1, None, 60000); print(text); return 0
    if cmd == "mem": return _mem(a)
    if cmd == "learn": return _learn(a)
    if cmd == "job": return _job(a)
    if cmd == "code-index": return out(_code_index(a.path))
    if cmd == "cm-setup":
        venv = os.path.join(paths.home(), "venv-cm"); req = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__)))), "codemode", "requirements.txt")
        if not shutil.which("uv"): return err("uv is required (https://docs.astral.sh/uv/)")
        for argv in (["uv", "venv", "-q", "--python", "3.13", venv], ["uv", "pip", "install", "-q", "--python", os.path.join(venv, "bin", "python"), "--only-binary", ":all:", "-r", req]):
            p = subprocess.run(argv, capture_output=True, text=True)
            if p.returncode: return err("cm-setup failed", stderr=p.stderr[-400:])
        return out(dict(venv=venv, ok=True))
    if cmd in ("cm-enable", "cm-disable"):       # Code Mode is opt-in: it costs ~0.7 s + backend start-up per session when enabled
        launcher = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__)))), "bin", "keel-cm")
        argv = ["claude", "mcp", "add", "--scope", "user", "keel-cm", "-e", f"KEEL_HOME={paths.home()}", "--", launcher] if cmd == "cm-enable" else ["claude", "mcp", "remove", "--scope", "user", "keel-cm"]
        p = subprocess.run(argv, capture_output=True, text=True); return out(dict(ok=p.returncode == 0, output=(p.stdout + p.stderr).strip()[-300:], tools="mcp__keel-cm__search / get_schema / execute", config=os.path.join(paths.home(), "codemode.json")), 0 if p.returncode == 0 else 1)
    if cmd in ("tts", "captions", "scholar"):
        from . import media
        try:
            if cmd == "tts": return out(media.tts(a.text, a.out, a.voice))
            if cmd == "captions": return out(dict(srt=media.captions(a.media, a.out_base)))
            if not (a.query or a.doi): return err("give a query or --doi")
            r = media.scholar(a.query, a.doi, a.limit); return out(r, 0 if r.get("ok") else 1)
        except media.MediaError as e: return err(str(e))
    if cmd == "profile":
        from . import profile
        if a.action == "show": return out(profile.build(a.level))
        if a.action == "diff": pl = profile.plan(a.settings, a.level); return out(dict(settings=a.settings, changes=pl["changes"], removed_bypass_keys=[k for k, _ in pl["removed"]]))
        if a.action == "apply":
            if a.yes: human.confirm(f"rewrite {a.settings} with the Keel sandbox/permission profile")
            return out(profile.apply(a.settings, a.level, a.yes))
        return out(profile.restore(a.backup, a.settings))
    if cmd == "playbook":
        from . import domains
        t = domains.playbook(a.domain); print(t) if t else err(f"unknown domain '{a.domain}'", domains=sorted(domains.load())); return 0 if t else 2
    if cmd == "capabilities":
        from . import domains
        inv = domains.inventory(a.domain)
        if not a.md and not a.domain and not a.full:          # default stays small: a 36 KB reply is truncated by most hosts and wastes context
            return out(dict(summary=domains.summary(), domains={k: dict(label=d["label"], **{st: n for st in ("operational", "available", "native", "planned") if (n := sum(1 for r in d["providers"] if r["status"] == st))}) for k, d in inv.items()}, hint="`keel capabilities --domain NAME` lists the providers of one domain; `--full` lists all"))
        if not a.md: return out(dict(summary=domains.summary(), domains=inv))
        print("# Operational capability inventory\n\n" + "\n".join(f"- **{d['label']}** ({k}): " + ", ".join(f"{r['provider']} [{r['status']}]" for r in d["providers"]) for k, d in inv.items())); return 0
    if cmd == "doctor": return _doctor()
    if cmd == "stats":
        st = {r[0]: r[1] for r in c.execute("select state,count(*) from capabilities group by state")}
        return out(dict(capabilities_by_state=st, leases=c.execute("select count(*) from leases").fetchone()[0], tasks=c.execute("select count(*) from tasks").fetchone()[0]))
    if cmd == "hook":
        from . import hooks; return hooks.main()
    return err("unknown command")

def _mem(a):
    from . import memory
    scope = lambda s: memory.project_id(os.environ.get("KEEL_PROJECT") or os.getcwd()) if s == "project" else s
    if a.sub == "add": return out(memory.add(a.text, scope=scope(a.scope), kind=a.kind, source=a.source, key=a.key, evidence=a.evidence, refs=a.ref, session=sess(a), ttl_days=a.ttl_days))
    if a.sub == "search": return out(memory.search(a.query, scopes=[scope("project"), "global"] if a.scope == "project" else [a.scope], kinds=a.kind, include_stale=a.stale))
    if a.sub == "correct": return out(memory.correct(a.id, a.text))
    if a.sub == "forget": return out(memory.forget(a.id, scope=scope(a.scope) if a.scope else None, query=a.query))
    if a.sub == "digest": print(memory.digest(scope("project"))); return 0
    if a.sub == "gc": return out(memory.gc())

def _learn(a):
    from . import learn
    c = db.connect()
    if a.sub == "propose": return out(learn.propose(a.task, name=a.name, negatives=a.negative))
    if a.sub == "eval": return out(learn.evaluate(a.id, json.load(open(a.positives)), json.load(open(a.negatives)), json.load(open(a.holdout))))
    if a.sub == "promote":
        human.confirm(f"promote learned candidate {a.id} into the approved vault (approver {a.approver})"); return out(learn.promote(a.id, approver=a.approver, reason=a.reason))
    if a.sub == "list": return out([dict(id=r["id"], state=r["state"], task=r["task_id"]) for r in c.execute("select * from candidates")])
    if a.sub == "outcomes": return out([dict(r) for r in c.execute("select cap_id,outcome,verified,task_id,datetime(ts,'unixepoch') t from skill_outcomes" + (" where cap_id=?" if a.cap else "") + " order by ts desc limit 50", ((a.cap,) if a.cap else ()))])

def _job(a):
    from . import jobs
    if a.sub == "add": return out(dict(id=jobs.create(json.load(open(a.file)))))
    if a.sub == "list":
        return out([dict(id=r["id"], name=r["name"], state=r["state"], next_due=r["next_due"] and time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(r["next_due"])), last_status=r["last_status"]) for r in db.connect().execute("select * from jobs")])
    if a.sub == "tick": return out(jobs.tick())
    if a.sub == "run": return out(jobs.run_job(a.id, force=a.force))
    if a.sub in ("pause", "resume", "done"): return out(dict(state=jobs.set_state(a.id, {"pause": "paused", "resume": "active", "done": "done"}[a.sub])))
    if a.sub == "approvals": return out(jobs.approvals(a.state))
    if a.sub == "approve": human.confirm(f"approve job action {a.id}")
    if a.sub in ("approve", "reject"): return out(jobs.decide(a.id, a.sub == "approve", a.by))
    if a.sub == "units":
        from . import install as ins
        kb = ins.stable_launcher() or os.path.realpath(os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", "..", "bin", "keel"))
        d = jobs.write_units(kb, a.outdir); return out(dict(written=d, launcher=kb, **({} if kb == ins.stable_launcher() else dict(warning="runtime not installed: the timer calls this copy, which breaks if it moves or the plugin updates. Run `keel skill install --yes` and re-run `keel job units`.")), enable="systemctl --user enable --now keel-tick.timer  (not run: needs your decision)"))

def _code_index(path):
    """Freshness of Graphify output vs source; stale graph data must never override the current source."""
    path = os.path.realpath(path); g = next((os.path.join(path, d) for d in ("graphify-out", ".graphify") if os.path.isdir(os.path.join(path, d))), None)
    if not g: return dict(graph=None, advice="no graph; use native Grep/LSP; run graphify only for cross-file relationship questions")
    gm = max(os.path.getmtime(os.path.join(dp, f)) for dp, _, fn in os.walk(g) for f in fn)
    newer = []
    for dp, dn, fn in os.walk(path):
        dn[:] = [d for d in dn if d not in (".git", "node_modules", "graphify-out", ".graphify", "__pycache__", ".venv")]
        for f in fn:
            p = os.path.join(dp, f)
            if f.endswith((".py", ".js", ".ts", ".go", ".rs", ".java", ".c", ".cpp", ".md")) and os.path.getmtime(p) > gm: newer.append(os.path.relpath(p, path))
    return dict(graph=g, graph_age_s=int(time.time() - gm), source_files_newer_than_graph=len(newer), examples=newer[:5], fresh=not newer, advice="graph is FRESH" if not newer else "graph is STALE for these files: read the source, then re-run graphify; do not trust the graph for them")

def _task(a):
    from . import tasks
    c = db.connect()
    if a.sub == "new":
        req = sys.stdin.read() if a.request_file == "-" else open(a.request_file).read()
        d = tasks.new(sess(a), os.environ.get("KEEL_PROJECT") or os.getcwd(), req.strip(), a.level, a.criterion or None, a.brief, a.assume); return out(dict(id=d["id"], criteria=d["criteria"], contract=os.path.join(paths.sub("evidence", d["id"]), "contract.json")))
    if a.sub == "show":
        tid = a.id or (tasks.open_for_session(sess(a)) or [{}])[0].get("id")
        if not tid:
            r = c.execute("select id from tasks where status='open' order by updated_at desc limit 1").fetchone(); tid = r and r[0]
        if not tid: return err("no open task")
        d = tasks.get(tid)
        if a.json: return out(d)
        print(tasks.digest(d, 4000)); print("original_request:", d["original_request"])
        from . import materialize; act = materialize.active_skills(sess(a))
        if act: print("active skills (logical activation; their text may no longer be in context: re-read the path when needed):\n" + "\n".join(f" - {x['id']} v{x['version']} [{x['mode']}{', acked' if x['acked'] else ', NOT acked' if x['mode']=='read' else ''}{', CHANGED since activation: re-read' if x.get('changed_since_activation') else ''}] {x.get('path','')}" for x in act))
        print("contract:", os.path.join(paths.sub("evidence", tid), "contract.json")); return 0
    if a.sub == "criterion-add": return out(tasks.criterion_add(a.id, a.text, method=a.method))
    if a.sub == "criterion-set": return out(tasks.criterion_set(a.id, a.cid, a.status, a.evidence))
    if a.sub == "step-add": return out(tasks.step_add(a.id, a.title, a.after, a.owner, a.path))
    if a.sub == "step-set": return out(tasks.step_set(a.id, a.sid, a.status))
    if a.sub == "close": d = tasks.close(a.id, a.status, a.reason); return out(dict(id=a.id, status=d["status"]))
    if a.sub == "adopt": d = tasks.adopt(a.id, sess(a)); return out(dict(id=d["id"], status=d["status"], session=sess(a), criteria=[(x["id"], x["status"], x["text"][:80]) for x in d["criteria"]]))
    if a.sub == "checkpoint": return out(tasks.checkpoint(a.id, a.reason))

def _check(a):
    from . import checks, checks2, tasks
    k = a.kind.replace("-", "_"); fn = checks.REGISTRY.get(k)
    if not fn: return err(f"unknown check '{a.kind}'", available=sorted(checks.REGISTRY))
    opts = {}
    for o in a.opt:
        key, _, v = o.partition("=")
        try: v = json.loads(v)
        except ValueError: pass
        opts[key.replace("-", "_")] = v
    need = 2 if k in ("prose", "added_claims", "av_sync", "fresh") else (0 if k in ("tests_weakened", "stubs") else 1)
    if len(a.args) < need: return err(f"usage: keel check {a.kind} " + ("BEFORE AFTER" if k in ("prose", "added_claims") else "TARGET_A TARGET_B" if k == "av_sync" else "TARGET COMMAND..." if k == "fresh" else "TARGET") + f"  (needs {need} argument{'s' if need > 1 else ''}, got {len(a.args)})")
    if k in ("prose", "added_claims", "av_sync"): res = fn(a.args[0], a.args[1], **opts)
    elif k == "fresh": res = fn(a.args[0], a.args[1:])
    elif k in ("tests_weakened", "stubs"): res = fn(a.args[0] if a.args else ".", **opts)
    else: res = fn(a.args[0], **opts)
    d = paths.sub("evidence", "checks"); ref = os.path.join(d, f"{k}-{int(time.time()*1000)}.json"); json.dump(res, open(ref, "w"), indent=1, default=str); res["output_ref"] = ref
    if a.task: res["evidence_id"] = tasks.evidence_add(a.task, k, res["result"], res["summary"], None, None, ref, a.criterion)["id"]
    print(json.dumps(res, indent=1, ensure_ascii=False, default=str)); return 0 if res["result"] == "pass" else (3 if res["result"] == "blocked" else 1)

def _register(a, c):
    """Register a non-skill capability (cli, recipe, validator, mcp, native, plugin, agent) from a JSON manifest."""
    from . import fm, lifecycle
    m = json.load(open(a.manifest)); kind = m["kind"]; cid = m["id"]; ver = m.get("version", "0")
    if not cid.startswith(kind + "/"): raise ValueError(f"id must start with '{kind}/'")
    vault = None; tree = ""
    if kind == "recipe":
        vault = os.path.join(paths.sub("vault", "approved"), cid.replace("/", "__"), ver); os.makedirs(vault, exist_ok=True)
        json.dump(m["recipe"], open(os.path.join(vault, "recipe.json"), "w"), indent=1)
        tree, _ = fm.tree_hash(vault); json.dump(dict(approved_tree_sha256=tree, native_name=cid, original_tree_sha256=tree), open(os.path.join(vault, ".keel-manifest.json"), "w"))
    now = time.time(); requires = [{"ref": "bin:" + b} for b in m.get("binaries", [])] + m.get("requires", [])
    old = c.execute("select state,execution,requires,permissions,tree_sha256 from capabilities where id=? and version=?", (cid, ver)).fetchone()
    with db.tx(c):
        c.execute("delete from capabilities where id=? and version=?", (cid, ver))
        c.execute("""insert into capabilities(id,version,kind,state,trust_tier,name,description,domains,provides,triggers,exclusions,requires,conflicts_with,permissions,execution,verification,context,resources,source,license,tree_sha256,vault_path,created_at,updated_at,notes)
          values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
          (cid, ver, kind, "approved", "T1" if m.get("first_party") else "T2", m.get("name", cid), m["description"], db.jl(m.get("domains", [])), db.jl(m.get("provides", [])), db.jl(m.get("triggers", [])), db.jl(m.get("exclusions", [])), db.jl(requires),
           db.jl(m.get("conflicts_with", [])), db.jl(m.get("permissions", {})), db.jl(m.get("execution", {"side_effects": "none", "idempotent": True})), db.jl(m.get("verification", {})),
           db.jl(dict(description_chars=len(m["description"]), core_tokens=0)), db.jl(m.get("resources", {})), db.jl(m.get("source", {"origin": "first-party"})), m.get("license", "MIT"), tree, vault, now, now, m.get("notes", "")))
        c.execute("insert or replace into current values(?,?)", (cid, ver)); lifecycle._reindex(c, cid)
    missing = [b for b in m.get("binaries", []) if not shutil.which(b)]
    st = dict(id=cid, state="approved", missing_binaries=missing)
    if old and old["state"] in ("tested", "operational"):
        new = c.execute("select execution,requires,permissions,tree_sha256 from capabilities where id=? and version=?", (cid, ver)).fetchone()
        if all(old[k] == new[k] for k in ("execution", "requires", "permissions", "tree_sha256")):      # only the card text changed: a verified executable stays verified (re-registering must not demote it)
            with db.tx(c): c.execute("update capabilities set state=? where id=? and version=?", (old["state"], cid, ver))
            st["state"] = old["state"]; st["kept_state"] = True; return st
    if a.evidence and not missing: lifecycle.promote(cid, ver, "tested", a.evidence); st["state"] = "tested"
    return st

def _calibrate(a):
    from . import rank
    qs = json.load(open(a.queries)); rows = []
    for q in qs:
        r = rank.find(q["q"], limit=3, thresholds=dict(min_raw=0, min_cov=0), gate=False); t = r["results"][0] if r["results"] else None
        rows.append((q["q"], t, set(q.get("expect", []))))
    best = None
    for mr in [x / 2 for x in range(0, 40)]:
        for mc in [0.0, 0.2, 0.34, 0.5, 0.66]:
            tp = fp = fn = 0
            for _, t, exp in rows:
                conf = t and t["raw"] >= mr and t["coverage"] >= mc
                if exp:
                    if conf and t["id"] in exp: tp += 1
                    elif conf: fp += 1
                    else: fn += 1
                elif conf: fp += 1
            prec = tp / (tp + fp) if tp + fp else 1.0; rec = tp / max(1, sum(1 for r in rows if r[2]))
            if prec >= a.target_precision and (best is None or rec > best[2]): best = (mr, mc, rec, prec)
    if not best: return dict(error="no threshold reaches target precision", target=a.target_precision)
    n_app = db.connect().execute("select count(*) from capabilities where state in ('approved','tested','operational')").fetchone()[0]
    th = dict(min_raw=best[0], min_cov=best[1], n_approved=n_app, calibrated_at=time.strftime("%Y-%m-%d")); json.dump(th, open(os.path.join(paths.home(), "thresholds.json"), "w"))
    return dict(thresholds=th, recall=round(best[2], 3), precision=round(best[3], 3), n=len(rows))

def _doctor():
    import platform
    from . import host as host_mod
    c = db.connect(); issues = []; info = {}
    info["claude_version"] = subprocess.run(["claude", "--version"], capture_output=True, text=True, timeout=20).stdout.strip() if shutil.which("claude") else None      # other hosts have no `claude`
    TESTED = ("2.1.334",); ver_note = None; adv_pre = []
    m_ = __import__("re").search(r"(\d+\.\d+\.\d+)", info["claude_version"] or "")
    if m_ and m_[1] not in TESTED: ver_note = (f"Claude Code {m_[1]} differs from the live-tested {TESTED} (hooks were observed working on it, but the skill settle delay was not re-measured): re-measure the skill settle delay (KEEL_SETTLE_S) and run tests/native checks before relying on hooks")
    info["integrity_check"] = c.execute("pragma integrity_check").fetchone()[0]
    if info["integrity_check"] != "ok": issues.append("sqlite integrity_check failed")
    sj = os.path.expanduser("~/.claude/settings.json")
    if os.path.exists(sj):
        try:
            s = json.load(open(sj)); flags = [k for k in ("dangerouslySkipPermissions", "allowDangerouslySkipPermissions") if s.get(k)]
            if s.get("permissionMode") == "bypassPermissions": flags.append("permissionMode=bypassPermissions")
            if s.get("allowedTools") == ["*"]: flags.append('allowedTools=["*"]')
            info["permission_flags"] = flags
            if flags: issues.append("global permissive settings: " + ", ".join(flags) + " (Keel hook denials still apply, native permission prompts do not)")
        except ValueError: issues.append("~/.claude/settings.json unreadable")
    sd = paths.skills_dir(); n = len([x for x in os.listdir(sd)]) if os.path.isdir(sd) else 0; dchars = 0
    if os.path.isdir(sd):
        for x in os.listdir(sd):
            try: dchars += len(open(os.path.join(sd, x, "SKILL.md"), errors="ignore").read(3000).split("---")[1])
            except Exception: pass
    info["skills_dir"] = dict(path=sd, count=n, approx_frontmatter_chars=dchars)
    bad = [r["name"] for r in c.execute("select * from leases") if not os.path.isdir(r["path"])]
    if bad: issues.append(f"leases with missing dirs: {bad}")
    from . import hooks, fm
    kl = len(hooks.kernel_text()); info["kernel_chars"] = kl
    if kl > hooks.KERNEL_BUDGET: issues.append(f"kernel {kl} > budget {hooks.KERNEL_BUDGET}")
    tam = []
    for r in c.execute("select * from capabilities where state in ('approved','tested','operational') and kind='skill'"):
        try:
            mf = json.load(open(os.path.join(r["vault_path"], ".keel-manifest.json")))
            if fm.tree_hash(r["vault_path"])[0] != mf["approved_tree_sha256"]: tam.append(r["id"])
        except Exception as e: tam.append(r["id"] + ":" + type(e).__name__)
    if tam: issues.append(f"vault integrity failures: {tam}")
    info["yaml_available"] = fm.yaml is not None
    he = c.execute("select count(*), max(detail) from ledger where event='hook_error' and ts>?", (time.time() - 86400,)).fetchone(); info["hook_errors_24h"] = he[0]
    if he[0]: issues.append(f"{he[0]} hook errors in the last 24h (hooks fail open, so features silently degrade); latest: {str(he[1])[:160]}")
    n_app = c.execute("select count(*) from capabilities where state in ('approved','tested','operational')").fetchone()[0]
    th = {}
    for tp in (os.path.join(host_mod._root(), "data", "thresholds.json"), os.path.join(paths.home(), "thresholds.json")):
        if os.path.exists(tp): th.update(json.load(open(tp)))
    if th:
        info["thresholds"] = th
        if abs(n_app - th.get("n_approved", n_app)) > max(3, 0.3 * th.get("n_approved", 1)): issues.append(f"retrieval thresholds calibrated at {th.get('n_approved')} approved capabilities, now {n_app}: raw-score gates are rescaled automatically, but re-run e2e/tune_thresholds.py after a large vault change")
    elif n_app > 5: issues.append("no calibrated retrieval thresholds shipped; built-in defaults apply")
    # ---- portability checks ----
    sv = db.schema_status(c); info["schema"] = sv
    if not sv["writable"]: issues.append(f"registry schema v{sv['db']} is newer than this runtime (v{sv['runtime']}): read-only until the skill/runtime is upgraded")
    hr = host_mod.report(); info["host"] = {k: hr[k] for k in ("host", "profile", "live_tested", "runtime_version", "home_writable")}; info["host_limitations"] = hr["limitations"]
    if sys.version_info < (3, 10): issues.append("Python >= 3.10 required")
    try: sqlite3.connect(":memory:").execute("create virtual table t using fts5(a)"); info["fts5"] = True
    except sqlite3.Error: info["fts5"] = False; issues.append("SQLite without FTS5: retrieval cannot work")
    found = {}
    cands = [os.path.expanduser(d) for h in host_mod.hosts().values() for d in h.get("user_skill_dirs", [])] + [os.path.join(os.getcwd(), d) for h in host_mod.hosts().values() for d in h.get("project_skill_dirs", [])]
    for d in dict.fromkeys(cands):
        f = os.path.join(d, "keel", "SKILL.md")
        if os.path.isfile(f): found.setdefault(os.path.realpath(os.path.dirname(f)), []).append(d)
    info["master_skill_locations"] = {k: v for k, v in found.items()}
    if len(found) > 1: issues.append("master skill `keel` exists in several different places (hosts that scan more than one would list it twice, possibly at different versions): " + "; ".join(f"{k} via {v}" for k, v in found.items()))
    kp = shutil.which("keel")
    if kp:
        rp = os.path.realpath(kp); info["keel_on_path"] = rp; q = rp
        for _ in range(6):
            q = os.path.dirname(q)
            if os.path.exists(os.path.join(q, ".git")): issues.append(f"`keel` on PATH resolves into a source checkout ({rp}); install it with `scripts/install.sh --yes` so cleaning the checkout cannot break it"); break
    cur = os.path.join(os.path.join(paths.home(), "runtime"), "current")
    if os.path.islink(cur):
        vf = os.path.join(os.path.realpath(cur), "scripts", "runtime", "VERSION"); iv = open(vf).read().strip() if os.path.exists(vf) else "?"; info["installed_runtime"] = iv
        if iv != host_mod.runtime_version(): issues.append(f"runtime in use is {host_mod.runtime_version()} but the installed `current` is {iv}: two Keel versions are active (upgrade or `keel skill rollback`)")
        ib = host_mod.code_hash(os.path.join(os.path.realpath(cur), "scripts", "runtime")); info["installed_build"] = ib; info["build"] = host_mod.code_hash()
        if iv == host_mod.runtime_version() and ib != info["build"]: issues.append(f"installed runtime `current` ({cur}) is version {iv} but different code (build {ib}) from this runtime (build {info['build']}): hosts that call it (OpenCode, Codex, Gemini adapters) run a stale copy. Rebuild and redeploy: `python3 scripts/build_portable.py --deploy`")
    lp = subprocess.run(["claude", "plugin", "list"], capture_output=True, text=True, timeout=20).stdout if shutil.which("claude") else ""      # what Claude Code itself reports (installed_plugins.json can be stale)
    m_p = __import__("re").search(r"keel@keel-local\s+Version:\s*(\S+)(?:\s+Read from:\s*(\S+))?", lp)
    if m_p:
        info["claude_plugin"] = dict(version=m_p[1], read_from=m_p[2])
        if m_p[1] != host_mod.runtime_version() and host_mod.runtime_version() != "0.0.0-dev":
            issues.append(f"Claude Code reports Keel plugin {m_p[1]} but this runtime is {host_mod.runtime_version()}: the fixes in the newer version are not active until the plugin is reinstalled (install_plugin.sh) and Claude Code restarted")
        if m_p[2] and os.path.isdir(os.path.join(m_p[2], "lib")) and m_p[1] == host_mod.runtime_version():
            pb = host_mod.code_hash(os.path.realpath(m_p[2])); info["claude_plugin"]["build"] = pb
            if pb != host_mod.code_hash(): issues.append(f"Claude Code's Keel plugin ({m_p[2]}, build {pb}) and this runtime (build {host_mod.code_hash()}) are the same version but different code: run scripts/package.sh (or redeploy the runtime) so both hosts run one build")
        q = os.path.realpath(m_p[2] or "/")
        for _ in range(6):
            q = os.path.dirname(q)
            if os.path.exists(os.path.join(q, ".git")): adv_pre.append(f"the Claude plugin is read live from a build directory inside a source checkout ({m_p[2]}): every `scripts/package.sh` changes the running plugin, mid-session included. Install from a release copy if you want it stable."); break
    from . import install as ins
    ad = ins.adapters(); info["adapters"] = {n: v["target"] for n, v in ad.items()}
    for n, v in ad.items():
        cmd = (v.get("command") or "").split(" ")[0]
        if cmd and not os.path.exists(cmd): issues.append(f"adapter '{n}' ({v['target']}) calls {cmd}, which no longer exists: `keel adapter install {n} --yes` again or `keel adapter remove {n} --yes`")
        elif cmd and ins.stable_launcher() and cmd != ins.stable_launcher(): issues.append(f"adapter '{n}' calls {cmd}, not the installed `current` launcher: it will not follow upgrades or rollbacks (reinstall the adapter)")
    info["python"] = platform.python_version(); info["keel_home"] = paths.home()
    info["tools"] = {t: bool(shutil.which(t)) for t in ("ffmpeg", "ffprobe", "libreoffice", "pdftoppm", "google-chrome-stable", "blender", "pandoc", "typst", "bwrap", "socat", "uv", "node", "playwright-cli", "whisper-cli")}
    adv = []                                   # advisories: capability gaps, never failures
    sj2 = os.path.expanduser("~/.claude/settings.json"); sb = {}
    try: sb = (json.load(open(sj2)).get("sandbox") or {}) if os.path.exists(sj2) else {}
    except ValueError: pass
    info["sandbox"] = dict(enabled=bool(sb.get("enabled")), strict=sb.get("allowUnsandboxedCommands") is False, bwrap=bool(shutil.which("bwrap")), socat=bool(shutil.which("socat")))
    if not sb.get("enabled"): adv.append("native sandbox is off: run `keel profile diff` to preview the sandbox + auto-mode profile (applied only with --yes, with backup)")
    elif sb.get("allowUnsandboxedCommands") is not False: adv.append("sandbox lets failed commands retry unsandboxed (allowUnsandboxedCommands != false)")
    lsp = {b: bool(shutil.which(b)) for b in ("pyright-langserver", "typescript-language-server", "gopls", "rust-analyzer", "clangd")}; info["lsp_servers"] = lsp
    if not any(lsp.values()): adv.append("no LSP server binary found: native LSP diagnostics need a code-intelligence plugin plus its server (e.g. npm i -g pyright)")
    from . import domains
    try: info["capabilities"] = domains.summary()
    except Exception as e: adv.append(f"capability inventory failed: {type(e).__name__}")
    h = paths.home()
    info["tools_venv"] = os.path.exists(os.path.join(h, "venv-tools", "bin", "python")); info["whisper_model"] = bool(domains._model_present()); info["tts_voice"] = os.path.exists(os.path.join(h, "voices", "en_US-lessac-medium.onnx"))
    for k, hint in (("tools_venv", "run setup.sh --tools"), ("whisper_model", "captions need a ggml model"), ("tts_voice", "TTS needs a Piper voice")):
        if not info[k]: adv.append(f"{k} missing: {hint}")
    if hr["host"] != "claude" and os.path.isdir(sd):                                      # C2: leases created by Claude Code are visible to hosts that also read ~/.claude/skills
        foreign = [x for x in os.listdir(sd) if os.path.isfile(os.path.join(sd, x, ".keel-lease.json"))]
        if foreign: adv.append(f"{len(foreign)} Keel-leased skill(s) in {sd} ({', '.join(sorted(foreign)[:4])}) were installed by Claude Code and are visible to hosts that read that directory; `keel gc` drops expired ones")
    adv += adv_pre
    if ver_note: adv.append(ver_note)
    info["advisories"] = adv
    return out(dict(ok=not issues, issues=issues, info=info), 0 if not issues else 1)

if __name__ == "__main__": sys.exit(main())
