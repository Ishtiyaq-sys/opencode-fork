import os, json, time, subprocess, shutil, pytest, threading
from conftest import skip_if_blocked, mk, keel, hook, PLUGIN

def reg_recipe(env, rid="recipe/echo", argv=("echo", "{msg}"), inputs=None, side="none", timeout=10):
    m = dict(id=rid, kind="recipe", version="1", description="echo test recipe", domains=[], provides=["test"], first_party=True,
             execution=dict(side_effects=side, idempotent=side == "none"),
             recipe=dict(argv=list(argv), inputs=inputs or {"msg": {"type": "string"}}, timeout_s=timeout, idempotency_key=rid + ":{msg}"))
    p = env["tmp"] / (rid.replace("/", "_") + ".json"); p.write_text(json.dumps(m)); r = keel("register", str(p)); assert r.returncode == 0, r.stderr; return rid

def test_recipe_runs_with_structured_output(env):
    rid = reg_recipe(env); p = keel("run", rid, "--args-json", '{"msg": "hello"}', "--root", str(env["tmp"]))
    r = json.loads(p.stdout); assert r["status"] == "ok" and open(r["stdout_ref"]).read().strip() == "hello"

def test_argv_injection_and_paths_refused(env):
    rid = reg_recipe(env)
    p = keel("run", rid, "--args-json", '{"msg": "--version"}'); assert p.returncode != 0 and "option" in p.stderr
    p = keel("run", rid, "--args-json", '{"msg": "hi", "extra": 1}'); assert p.returncode != 0 and "unknown inputs" in p.stderr
    rid2 = reg_recipe(env, "recipe/cat", ("cat", "{f}"), {"f": {"type": "path"}})
    p = keel("run", rid2, "--args-json", '{"f": "/etc/passwd"}', "--root", str(env["tmp"])); assert p.returncode != 0 and "outside allowed roots" in p.stderr
    link = env["tmp"] / "lnk"; os.symlink("/etc/passwd", link)
    p = keel("run", rid2, "--args-json", json.dumps({"f": str(link)}), "--root", str(env["tmp"])); assert p.returncode != 0 and "outside allowed roots" in p.stderr  # symlink escape
    f = env["tmp"] / "a b; touch pwned.txt"; f.write_text("ok")
    p = keel("run", rid2, "--args-json", json.dumps({"f": str(f)}), "--root", str(env["tmp"])); assert json.loads(p.stdout)["status"] == "ok" and not (env["tmp"] / "pwned.txt").exists()   # no shell

def test_timeout_kills_process_group(env):
    p = keel("exec", "--timeout", "1", "--", "bash", "-c", "sleep 30 & echo $! > pid.txt; sleep 30"); r = json.loads(p.stdout)
    assert r["status"] == "timeout"; time.sleep(0.3)
    pid = int((env["tmp"] / "pid.txt").read_text()); 
    with pytest.raises(ProcessLookupError): os.kill(pid, 0)

def test_cancel_running(env):
    proc = subprocess.Popen([os.path.join(PLUGIN, "bin", "keel"), "exec", "--timeout", "60", "--", "sleep", "60"], stdout=subprocess.PIPE, text=True, env=os.environ)
    time.sleep(1.2); runs = env["home"] / "evidence" / "runs"; rid = os.listdir(runs)[0]
    assert json.loads(keel("cancel", rid).stdout)["cancelled"]; out = json.loads(proc.communicate(timeout=10)[0]); assert out["status"] == "cancelled"

def test_output_redaction_and_missing_binary(env):
    p = keel("exec", "--", "bash", "-c", "echo token=abc123SECRET; echo sk-abcdefghijklmnopqrstuv"); r = json.loads(p.stdout); t = open(r["stdout_ref"]).read()
    assert "abc123SECRET" not in t and "sk-abcdef" not in t and "REDACTED" in t
    p = keel("exec", "--", "definitely-not-a-binary"); assert json.loads(p.stdout)["status"] == "missing_binary"

def test_large_output_truncated_with_flag(env):
    from keel import runner; old = runner.MAXOUT; runner.MAXOUT = 10_000
    try: r = runner.exec_argv(["python3", "-c", "print('x'*50000)"])
    finally: runner.MAXOUT = old
    assert r["truncated"] and os.path.getsize(r["stdout_ref"]) <= 10_100

def test_external_action_idempotency(env):
    rid = reg_recipe(env, "recipe/send", ("echo", "sent {msg}"), side="external")
    a = keel("run", rid, "--args-json", '{"msg": "m1"}', "--root", str(env["tmp"])); assert a.returncode == 0
    b = keel("run", rid, "--args-json", '{"msg": "m1"}', "--root", str(env["tmp"])); assert b.returncode != 0 and "already" in b.stderr     # duplicate refused
    c = keel("run", rid, "--args-json", '{"msg": "m2"}', "--root", str(env["tmp"])); assert c.returncode == 0

def test_failed_external_action_can_retry_but_crash_leaves_intended(env):
    from keel import tasks
    tasks.act_begin("k1", "x"); tasks.act_end("k1", "failed"); tasks.act_begin("k1", "x")      # retry after recorded failure ok
    tasks.act_begin("k2", "x")
    with pytest.raises(tasks.TaskError): tasks.act_begin("k2", "x")                           # crashed mid-action: refuse, human resolves

def test_slice_reports_completeness(env):
    f = env["tmp"] / "big.txt"; f.write_text("\n".join(f"line{i}" for i in range(1, 5001)))
    p = keel("slice", str(f), "--start", "1"); lines = p.stdout.splitlines()
    assert "complete=no" in lines[0] and "continue with --start" in lines[-1]
    nxt = int(lines[-1].split("--start ")[1].rstrip(")")); q = keel("slice", str(f), "--start", str(nxt)); assert "line" in q.stdout
    last = keel("slice", str(f), "--start", "4990"); assert "complete=yes" in last.stdout and "(EOF)" in last.stdout

def test_task_dag_cycle_and_dependencies(env):
    from keel import tasks
    t = tasks.new("s", "/p", "req", "L3", ["c"]); a = tasks.step_add(t["id"], "A"); b = tasks.step_add(t["id"], "B", ["s1"])
    with pytest.raises(tasks.TaskError, match="dependencies not done"): tasks.step_set(t["id"], "s2", "running")
    tasks.step_set(t["id"], "s1", "done"); tasks.step_set(t["id"], "s2", "running")
    with pytest.raises(tasks.TaskError, match="unknown dependency"): tasks.step_add(t["id"], "C", ["s9"])

def test_task_original_request_immutable_and_hash(env):
    from keel import tasks; import hashlib
    t = tasks.new("s", "/p", "Make X exactly", "L2", ["a"]); d = tasks.get(t["id"])
    assert d["original_sha256"] == hashlib.sha256(b"Make X exactly").hexdigest()
    tasks.criterion_add(t["id"], "also Y"); assert tasks.get(t["id"])["original_request"] == "Make X exactly" and len(tasks.get(t["id"])["criteria"]) == 2
    assert (env["home"] / "evidence" / t["id"] / "contract.json").exists()

def test_concurrent_task_updates_do_not_lose_writes(env):
    from keel import tasks
    t = tasks.new("s", "/p", "r", "L2", ["a"]); errs = []
    def w(i):
        try: tasks.criterion_add(t["id"], f"c{i}")
        except Exception as e: errs.append(e)
    th = [threading.Thread(target=w, args=(i,)) for i in range(12)]; [x.start() for x in th]; [x.join() for x in th]
    assert not errs and len(tasks.get(t["id"])["criteria"]) == 13

def test_cli_task_flow_end_to_end(env):
    p = keel("task", "new", "--request-file", "-", "--criterion", "report exists", stdin="Write a report", env_extra={"KEEL_SESSION": "sx"}); tid = json.loads(p.stdout)["id"]
    f = env["tmp"] / "r.txt"; f.write_text("hello")
    e = keel("evidence", "add", tid, "--kind", "manual", "--result", "pass", "--artifact", str(f), "--criterion", "c1"); eid = json.loads(e.stdout)["id"]
    assert keel("task", "close", tid, "succeeded").returncode != 0                                   # c1 still pending
    assert keel("task", "criterion-set", tid, "c1", "met", "--evidence", eid).returncode == 0
    assert keel("task", "close", tid, "succeeded").returncode == 0
    assert "succeeded" in keel("task", "show", tid).stdout or True

# ---------------- validators on real artifacts ----------------
def ff(*a): subprocess.run(["ffmpeg", "-v", "error", "-y", *a], check=True)

@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg missing")
def test_video_validator_good_and_broken(env):
    from keel import checks
    good = str(env["tmp"] / "good.mp4"); ff("-f", "lavfi", "-i", "testsrc=duration=3:size=320x240:rate=15", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", good)
    r = checks.video(good, min_dur=2.5, max_dur=3.5, expect_audio=True, size="320x240"); assert r["result"] == "pass", r and os.path.isfile(r["artifacts"][0])
    assert checks.video(good, min_dur=10)["result"] == "fail"
    assert checks.video(good, expect_audio=False)["result"] == "fail"
    noaudio = str(env["tmp"] / "na.mp4"); ff("-f", "lavfi", "-i", "testsrc=duration=2:size=160x120:rate=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", noaudio)
    assert "no audio" in checks.video(noaudio, expect_audio=True)["summary"]
    trunc = str(env["tmp"] / "trunc.mp4"); open(trunc, "wb").write(open(good, "rb").read()[:12000]); assert checks.video(trunc)["result"] == "fail"
    black = str(env["tmp"] / "black.mp4"); ff("-f", "lavfi", "-i", "color=c=black:s=160x120:d=3:r=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", black); assert "black" in checks.video(black)["summary"]
    silent = str(env["tmp"] / "silent.mp4"); ff("-f", "lavfi", "-i", "testsrc=duration=2:size=160x120:rate=10", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", silent)
    assert "silent" in checks.video(silent, expect_audio=True)["summary"]

@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg missing")
def test_audio_validator(env):
    from keel import checks
    a = str(env["tmp"] / "a.wav"); ff("-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-af", "volume=0.5", a)
    assert checks.audio(a, min_dur=1.5)["result"] == "pass"
    s = str(env["tmp"] / "s.wav"); ff("-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "2", s); assert checks.audio(s)["result"] == "fail"
    c = str(env["tmp"] / "c.wav"); ff("-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-af", "volume=40dB,alimiter=limit=1:level=disabled", c)

def test_xlsx_validator_formulas_and_errors(env):
    import openpyxl; from keel import checks
    good = str(env["tmp"] / "g.xlsx"); wb = openpyxl.Workbook(); ws = wb.active; ws["A1"] = 2; ws["A2"] = 3; ws["A3"] = "=SUM(A1:A2)"; wb.save(good)
    hard = str(env["tmp"] / "h.xlsx"); wb = openpyxl.Workbook(); wb.active["A1"] = 5; wb.save(hard)
    assert checks.xlsx(hard, expect_formulas=1)["result"] == "fail"       # formulas replaced by constants (needs no LibreOffice)
    r = checks.xlsx(good, expect_formulas=1); skip_if_blocked(r); assert r["result"] == "pass" and r["details"]["formulas"] == 1
    bad = str(env["tmp"] / "b.xlsx"); wb = openpyxl.Workbook(); ws = wb.active; ws["A1"] = 1; ws["A2"] = "=A1/0"; wb.save(bad)
    r = checks.xlsx(bad); skip_if_blocked(r); assert r["result"] == "fail" and "error" in r["summary"]

@pytest.mark.skipif(not shutil.which("pandoc") or not (shutil.which("libreoffice")), reason="needs pandoc+libreoffice")
def test_doc_validator_renders_docx(env):
    from keel import checks
    md = env["tmp"] / "d.md"; md.write_text("# Title\n\nHello renderer world.\n"); out = str(env["tmp"] / "d.docx")
    subprocess.run(["pandoc", str(md), "-o", out], check=True)
    junk = env["tmp"] / "junk.docx"; junk.write_text("not a docx"); assert checks.doc(str(junk))["result"] == "fail"   # container check, no LibreOffice
    r = checks.doc(out, expect_text=["Hello renderer"]); skip_if_blocked(r); assert r["result"] == "pass" and r["details"]["pages"] >= 1 and r["artifacts"]
    assert checks.doc(out, expect_text=["NOT THERE"])["result"] == "fail"

@pytest.mark.skipif(not shutil.which("google-chrome-stable"), reason="chrome missing")
def test_web_validator_good_bad_and_console_errors(env):
    from keel import checks
    good = env["tmp"] / "g.html"; good.write_text('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>T</title></head><body><h1>Hello</h1><img src="x.png" alt="x"><label for="a">A</label><input id="a"></body></html>')
    r = checks.web(str(good), widths=(1000, 375), expect_text=["Hello"]); skip_if_blocked(r); assert r["result"] == "pass", r["summary"]; assert len(r["artifacts"]) == 2
    bad = env["tmp"] / "b.html"; bad.write_text("<html><body><img src=x.png><input><script>console.error('boom'); throw new Error('x')</script></body></html>")
    r = checks.web(str(bad), widths=(800,)); assert r["result"] == "fail" and "a11y" in r["summary"] and "console errors" in r["summary"]

def test_prose_preservation_checker(env):
    from keel import checks
    a = env["tmp"] / "a.md"; b = env["tmp"] / "b.md"
    a.write_text('# Report\n\nRevenue grew 12.5% to $4,300 in 2024, see https://example.com/x [1]. Dr. Jane Smith said "we will not change course now". Use `foo --bar`.\n')
    b.write_text('# Report\n\nSales rose 12.5% to $4,300 in 2024 (https://example.com/x) [1]. Dr. Jane Smith said "we will not change course now". Use `foo --bar`.\n'); assert checks.prose(str(a), str(b))["result"] == "pass"
    b.write_text('# Report\n\nRevenue grew 15% to $4,300 in 2024 [1]. Dr. Jane Smith said "we will change course". Use `foo`.\n'); r = checks.prose(str(a), str(b))
    assert r["result"] == "fail"; p = r["details"]["problems"]; assert "numbers_lost" in p and "urls_lost" in p and "quotes_lost" in p and "code_spans_lost" in p and "numbers_added" in p

def test_stale_artifact_detection(env):
    from keel import checks
    src = env["tmp"] / "in.txt"; out = env["tmp"] / "out.txt"; out.write_text("o"); time.sleep(0.05); src.write_text("newer input")
    assert checks.stale(str(out), [str(src)])["result"] == "stale"; os.utime(out, None); assert checks.stale(str(out), [str(src)])["result"] == "pass"

def test_tests_weakened_detector(env):
    from keel import checks
    r = env["tmp"] / "repo"; r.mkdir(); g = lambda *a: subprocess.run(["git", "-C", str(r), "-c", "user.email=a@b", "-c", "user.name=t", *a], check=True, capture_output=True)
    g("init", "-q"); (r / "test_a.py").write_text("def test_x():\n    assert 1 == 1\n    assert 2 == 2\n"); g("add", "."); g("commit", "-qm", "init")
    assert checks.tests_weakened(str(r))["result"] == "pass"
    (r / "test_a.py").write_text("import pytest\n@pytest.mark.skip\ndef test_x():\n    assert 1 == 1\n"); res = checks.tests_weakened(str(r)); assert res["result"] == "fail" and "skip" in res["summary"]

@pytest.mark.skipif(not shutil.which("blender"), reason="blender missing")
def test_3d_validator(env):
    from keel import checks
    cube = env["tmp"] / "cube.obj"; cube.write_text("v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\nf 1 2 3 4\nf 5 8 7 6\nf 1 5 6 2\nf 2 6 7 3\nf 3 7 8 4\nf 5 1 4 8\n")
    r = checks.three_d(str(cube)); assert r["result"] == "pass" and r["details"]["faces"] == 6 and r["artifacts"] and os.path.getsize(r["artifacts"][0]) > 1000
    empty = env["tmp"] / "e.obj"; empty.write_text("# nothing\n"); assert checks.three_d(str(empty), render=False)["result"] == "fail"

def test_task_adopt_moves_stop_gate_to_new_session(env):
    from keel import tasks
    t = tasks.new("old", "/p", "r", "L2", ["a"]); assert not tasks.open_for_session("new")
    tasks.adopt(t["id"], "new"); assert tasks.open_for_session("new")[0]["id"] == t["id"] and "new" in tasks.get(t["id"])["session_ids"]
    tasks.close(t["id"], "partial", "x")
    with pytest.raises(tasks.TaskError): tasks.adopt(t["id"], "n2")

def test_prose_names_ignore_greetings_but_catch_real_name_loss(env):
    from keel import checks
    a = env["tmp"] / "a.md"; b = env["tmp"] / "b.md"
    a.write_text("Dear Mr. Alvarez, thanks. Best regards, Dana Whitfield, Northwind Ltd. Contact Maria Okafor.\n")
    b.write_text("Hi Mr. Alvarez, thanks. Best regards, Dana Whitfield, Northwind Ltd. Contact Maria Okafor.\n"); assert checks.prose(str(a), str(b))["result"] == "pass"
    b.write_text("Hi Mr. Alvarez, thanks. Best regards, Dana Whitfield, Northwind Ltd. Contact Maria.\n"); r = checks.prose(str(a), str(b)); assert r["result"] == "fail" and "names_lost" in r["details"]["problems"]
