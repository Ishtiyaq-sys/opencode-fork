"""Regression tests for defects found by the independent audit (docs/AUDIT.md). Each test failed before its repair."""
import os, json, time, threading, subprocess, sys, pytest
from conftest import mk, keel, hook, full_approve, PLUGIN

def seed(env):
    from keel import ingest
    src = env["tmp"] / "src"; mk(src, "pdf-tool", "Extract tables from PDF files", "x\n"); (src / "LICENSE").write_text("MIT License"); ingest.ingest(str(src)); full_approve("skill/pdf-tool")

def test_parallel_sessions_installing_same_skill_do_not_crash(env):          # AUD-1
    seed(env); errs = []
    def w(i):
        p = subprocess.run([os.path.join(PLUGIN, "bin", "keel"), "use", "skill/pdf-tool", "--mode", "native", "--session", f"s{i}"], capture_output=True, text=True, env=os.environ)
        if p.returncode: errs.append(p.stderr[-200:])
    ts = [threading.Thread(target=w, args=(i,)) for i in range(6)]; [t.start() for t in ts]; [t.join() for t in ts]
    assert not errs, errs; from keel import materialize; assert (env["skills"] / "pdf-tool" / "SKILL.md").exists() and len({r["session"] for r in __import__("keel.db", fromlist=["x"]).connect().execute("select session from leases")}) == 6

def test_lease_is_extended_while_session_is_active(env):                      # AUD-2: a >12h session must not lose its skill dir
    seed(env); from keel import materialize, db
    materialize.use("skill/pdf-tool", "long"); c = db.connect(); c.execute("update leases set expires=? where session='long'", (time.time() + 5,))
    hook("PreToolUse", dict(session_id="long", cwd="/x", tool_name="Skill", tool_input={"skill": "pdf-tool"}, tool_use_id="t1"))
    assert c.execute("select expires from leases where session='long'").fetchone()[0] > time.time() + 3600
    c.execute("update leases set expires=? where session='long'", (time.time() - 5,)); materialize.gc(); assert not (env["skills"] / "pdf-tool").exists()   # an expired, untouched lease is still collected

def test_ledger_is_pruned(env):                                               # AUD-3
    from keel import db, hooks
    c = db.connect(); c.execute("insert into ledger(ts,session,event) values(?,?,?)", (time.time() - 90 * 86400, "old", "read")); c.execute("insert into ledger(ts,session,event) values(?,?,?)", (time.time(), "new", "read"))
    hook("SessionEnd", dict(session_id="new", cwd="/x")); assert c.execute("select count(*) from ledger where session='old'").fetchone()[0] == 0 and c.execute("select count(*) from ledger where session='new' and event='read'").fetchone()[0] == 1

def test_research_check_refuses_non_http_and_private_targets(env):              # AUD-4 (local file read / SSRF)
    from keel import checks
    cl = env["tmp"] / "c.json"; (env["tmp"] / "secret.txt").write_text("TOP SECRET LINE")
    for url in (f"file://{env['tmp']}/secret.txt", "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/x", "ftp://example.com/x"):
        cl.write_text(json.dumps([{"claim": "x", "url": url, "quote": "TOP SECRET LINE"}])); r = checks.research(str(cl))
        assert r["result"] == "fail" and "refused" in json.dumps(r["details"]), (url, r)

def test_chrome_recipe_url_is_restricted(env):                                # AUD-5
    from keel import runner
    spec = {"u": {"type": "url"}}
    with pytest.raises(runner.RunError, match="url"): runner._validate_inputs(spec, {"u": "file:///etc/passwd"}, [str(env["tmp"])])
    with pytest.raises(runner.RunError, match="url"): runner._validate_inputs(spec, {"u": "javascript:alert(1)"}, [str(env["tmp"])])
    with pytest.raises(runner.RunError, match="url"): runner._validate_inputs(spec, {"u": "http://169.254.169.254/"}, [str(env["tmp"])])
    f = env["tmp"] / "p.html"; f.write_text("x")
    assert runner._validate_inputs(spec, {"u": f"file://{f}"}, [str(env["tmp"])])["u"].startswith("file://")
    import socket
    try: socket.getaddrinfo("example.com", 443)
    except OSError: pytest.skip("no DNS in this environment: public-host acceptance cannot be tested (refusal above still verified)")
    assert runner._validate_inputs(spec, {"u": "https://example.com/a"}, [str(env["tmp"])])

def test_read_only_job_tools_are_allowlisted(env):                            # AUD-6: WebFetch/Skill/MCP are not read-only
    from keel import jobs
    for t in ("WebFetch", "Skill", "mcp__x__y", "Agent"):
        with pytest.raises(jobs.JobError, match="read_only"): jobs.create(dict(name="w", schedule={"kind": "every", "seconds": 60}, detector={"kind": "always"}, action={"kind": "claude", "prompt": "x", "allowed_tools": [t]}))
    jobs.create(dict(name="ok", schedule={"kind": "every", "seconds": 60}, detector={"kind": "always"}, action={"kind": "claude", "prompt": "x", "allowed_tools": ["Read", "Grep", "Glob"]}))
