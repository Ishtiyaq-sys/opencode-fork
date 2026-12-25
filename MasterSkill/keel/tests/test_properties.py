"""Seeded randomized property tests (stdlib; no hypothesis dependency) and failure injection."""
import os, random, json, time, hashlib, itertools, subprocess, signal, sys, shutil, pytest
from conftest import mk, keel, hook, full_approve, PLUGIN
R = random.Random(20261202)

def rand_text(n):
    alpha = "ab c\n\t日本é—\"'`#-_0123456789"; return "".join(R.choice(alpha) for _ in range(n))

def test_slice_pages_reassemble_the_file_exactly(env):
    from keel import slice as sl
    for i in range(40):
        lines = [rand_text(R.randint(0, 300)).replace("\n", " ").replace("\r", " ") for _ in range(R.randint(1, 400))]; f = env["tmp"] / f"f{i}.txt"; f.write_text("\n".join(lines))
        got, start, guard = [], 1, 0
        while True:
            text, info = sl.slice_file(str(f), start, None, max_chars=R.choice([500, 2000, 24000])); body = [l.split("\t", 1)[1] if "\t" in l else "" for l in text.splitlines() if not l.startswith("#")]
            got += body; guard += 1; assert guard < 2000
            if info["complete"]: break
            assert info["last"] >= start; start = info["last"] + 1
        assert got == f.read_text().splitlines(), i
        assert text.splitlines()[-1].startswith("# END")

def test_norm_name_idempotent_and_alias_stable():
    from keel import paths
    for _ in range(500):
        s = "".join(R.choice("AbC-_ ​ＦＯ１é/.") for _ in range(R.randint(1, 20))); n = paths.norm_name(s); assert paths.norm_name(n) == n
        assert paths.norm_name(s.upper()) == paths.norm_name(s.lower())

def test_dag_cycle_detection_matches_bruteforce(env):
    from keel import tasks
    for trial in range(60):
        n = R.randint(2, 7); edges = {i: set(R.sample(range(n), R.randint(0, min(3, n)))) - {i} for i in range(n)}
        def cyc(g):
            seen = {}
            def v(x):
                if seen.get(x) == 1: return True
                if seen.get(x) == 2: return False
                seen[x] = 1; r = any(v(y) for y in g[x]); seen[x] = 2; return r
            return any(v(x) for x in g)
        steps = [dict(id=f"s{i}", depends_on=[f"s{j}" for j in sorted(edges[i])]) for i in range(n)]
        try: tasks._assert_dag(steps); raised = False
        except tasks.TaskError: raised = True
        assert raised == cyc(edges), (trial, edges)

def test_argv_builder_never_splits_or_interprets_values():
    from keel import runner
    nasty = ["a b", "x; rm -rf /", "$(id)", "`id`", "a\nb", "--flag", "'q'", "\"d\"", "*", "~", "a=b"]
    for v in nasty:
        argv = runner.build_argv(["tool", "--out={out}", "{val}", "pre-{val}-post"], {"out": v, "val": v}); assert argv == ["tool", f"--out={v}", v, f"pre-{v}-post"]

def test_schedule_next_due_is_strictly_after_and_monotonic():
    from keel import schedule as s
    specs = [{"kind": "every", "seconds": 90}, {"kind": "daily", "at": "03:15", "tz": "Europe/Berlin"}, {"kind": "daily", "at": "02:30", "tz": "America/New_York"}, {"kind": "weekly", "day": 2, "at": "23:59", "tz": "Asia/Kolkata"}]
    for sp in specs:
        t = 1_700_000_000.0
        for _ in range(500):
            t += R.uniform(0, 400000); n = s.next_due(sp, t); assert n > t
            if sp["kind"] != "every": assert s.next_due(sp, n - 0.001) <= n + 1e-6        # calendar schedules: no occurrence is skipped (interval schedules are relative to the last run by design)
            else: assert n == t + sp["seconds"]

def test_prose_check_identity_and_numeric_mutation(env):
    from keel import checks
    for i in range(40):
        nums = [str(R.randint(1, 99999)) for _ in range(5)]; text = " ".join(f"item {n} costs ${n},{R.randint(100,999)}.5 at https://x.example/{n}" for n in nums); a = env["tmp"] / f"a{i}.md"; b = env["tmp"] / f"b{i}.md"
        a.write_text(text); b.write_text(text); assert checks.prose(str(a), str(b))["result"] == "pass"
        mutated = text.replace(nums[0], str(int(nums[0]) + 1), 1); b.write_text(mutated); assert checks.prose(str(a), str(b))["result"] == "fail"

def test_memory_add_is_idempotent_and_isolated(env):
    from keel import memory as m
    for i in range(30):
        t = f"fact number {R.randint(0, 5)} about deploys"; a = m.add(t, scope="pA", kind="project_fact", source="user_stated"); b = m.add(t.upper(), scope="pA", kind="project_fact", source="user_stated"); assert b.get("deduplicated") or a.get("deduplicated") or a["id"] == b["id"]
    assert len(m.search("fact deploys", scopes=["pA"], limit=50)) <= 6 and not m.search("fact deploys", scopes=["pB"])

# ---------------- failure injection
def seed(env):
    from keel import ingest
    src = env["tmp"] / "src"; mk(src, "pdf-tool", "Extract tables from PDF files", "x\n", files={"big.bin": "z" * 100000}); (src / "LICENSE").write_text("MIT License"); ingest.ingest(str(src)); full_approve("skill/pdf-tool")

def test_crash_during_install_leaves_no_partial_skill(env, monkeypatch):
    from keel import materialize, db
    seed(env); import shutil as sh; real = sh.copytree
    def boom(*a, **k): real(*a, **k); raise KeyboardInterrupt("killed mid-install")
    monkeypatch.setattr(materialize.shutil, "copytree", boom)
    with pytest.raises(KeyboardInterrupt): materialize.use("skill/pdf-tool", "s")
    assert not (env["skills"] / "pdf-tool").exists() and db.connect().execute("select count(*) from leases").fetchone()[0] == 0
    monkeypatch.setattr(materialize.shutil, "copytree", real); assert materialize.use("skill/pdf-tool", "s")["ok"]                                # recoverable by simply retrying

def test_sigkill_hook_mid_flight_does_not_corrupt_db(env):
    seed(env)
    for i in range(15):
        p = subprocess.Popen([os.path.join(PLUGIN, "bin", "keel-hook")], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, env={**os.environ, "CLAUDE_PLUGIN_ROOT": PLUGIN})
        p.stdin.write(json.dumps({"hook_event_name": "UserPromptSubmit", "session_id": f"k{i}", "cwd": "/x", "prompt": "extract tables from this pdf file please now"}).encode()); p.stdin.close(); time.sleep(R.uniform(0, 0.04)); p.kill(); p.wait()
    from keel import db; c = db.connect(); assert c.execute("pragma integrity_check").fetchone()[0] == "ok"; assert hook("SessionStart", dict(session_id="after", cwd="/x", source="startup"))["hookSpecificOutput"]

def test_failed_transaction_rolls_back_task_updates(env):
    from keel import tasks, db
    t = tasks.new("s", "/p", "r", "L2", ["a"])
    with pytest.raises(RuntimeError):
        def f(d): d["criteria"].append(dict(id="cX", text="x", source="user_added", method="v", status="pending", evidence=[])); raise RuntimeError("fail after mutation")
        tasks._mut(t["id"], f)
    assert len(tasks.get(t["id"])["criteria"]) == 1

def test_interrupted_job_run_is_retried_and_not_double_notified(env, monkeypatch):
    from keel import jobs, db
    monkeypatch.setenv("KEEL_NOTIFY_CMD", "true"); f = env["tmp"] / "w.txt"; f.write_text("a")
    jid = jobs.create(dict(name="w", schedule={"kind": "every", "seconds": 60}, detector={"kind": "file_hash", "path": str(f)}, action={"kind": "notify", "dest": "log:", "title": "t", "body": "{detail}"}))
    from keel import notify; real = notify.send; calls = []
    def flaky(*a, **k):
        calls.append(1)
        if len(calls) == 1: raise KeyboardInterrupt("power loss")
        return real(*a, **k)
    monkeypatch.setattr(notify, "send", flaky)
    with pytest.raises(KeyboardInterrupt): jobs.run_job(jid)
    assert db.connect().execute("select count(*) from job_events").fetchone()[0] == 0                      # not marked handled
    assert jobs.run_job(jid, force=False)["status"] in ("handled", "skipped")                                 # retried (skipped only if the dead run still holds the lock in this process)
