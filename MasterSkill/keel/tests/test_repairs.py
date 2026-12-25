"""Regression tests for the confirmed findings of the independent audit (research/portable/08_FINAL_AUDIT.md). Ids refer to that report."""
import os, re, sys, json, stat, shutil, subprocess, pytest
from conftest import hook, PLUGIN
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
KEEL = os.path.join(PLUGIN, "bin", "keel")

def kenv(tmp, **extra):
    return {"PATH": os.environ["PATH"], "HOME": str(tmp), "KEEL_HOME": str(tmp / "kh"), "LANG": "C.UTF-8", **extra}
def run(tmp, *args, env=None, tty=False, **extra):
    return subprocess.run([sys.executable, KEEL, *args], capture_output=True, text=True, env=env or kenv(tmp, **extra), cwd=str(tmp), stdin=subprocess.DEVNULL, start_new_session=not tty)

@pytest.fixture
def built(tmp_path_factory):
    out = tmp_path_factory.mktemp("dist"); p = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_portable.py"), "--out", str(out)], capture_output=True, text=True); assert p.returncode == 0, p.stderr
    return out

# ---- A2: read-only state directory ----
def test_readonly_state_dir_keeps_read_paths_working_and_blocks_writes(tmp_path):
    kh = tmp_path / "kh"; kh.mkdir()
    assert run(tmp_path, "host").returncode == 0                                         # creates a DB while writable
    os.chmod(kh / "keel.db", 0o444); os.chmod(kh, 0o555)
    try:
        h = json.loads(run(tmp_path, "host").stdout); assert h["home_writable"] is False
        assert json.loads(run(tmp_path, "find", "convert video to gif").stdout)["band"] == "abstain"
        (tmp_path / "a.json").write_text("{}"); c = run(tmp_path, "check", "json", str(tmp_path / "a.json")); assert c.returncode == 0 and json.loads(c.stdout)["result"] == "pass"
        t = run(tmp_path, "task", "new", "--level", "L2", "--request-file", "-"); assert t.returncode == 3 and "KEEL_HOME" in t.stderr
        assert run(tmp_path, "playbook", "video").returncode == 0
    finally: os.chmod(kh, 0o755)

def test_readonly_with_no_registry_behaves_as_empty_and_gates_fail_closed(tmp_path, monkeypatch):
    kh = tmp_path / "kh"; kh.mkdir(); os.chmod(kh, 0o555)
    try:
        assert json.loads(run(tmp_path, "find", "anything about video").stdout)["band"] == "abstain"
        sys.path.insert(0, os.path.join(PLUGIN, "lib")); monkeypatch.setenv("KEEL_HOME", str(kh))
        from keel import db
        with pytest.raises(Exception): db.connect(strict=True)                       # hooks/gates must not treat an unreadable registry as empty
    finally: os.chmod(kh, 0o755)

# ---- B5: first-time creation under concurrency ----
def test_concurrent_first_use_loses_no_writes(tmp_path):
    w = tmp_path / "w.py"; w.write_text("import sys,time\nsys.path.insert(0,sys.argv[1])\nfrom keel import memory,db\nn=int(sys.argv[2]);bad=0\nfor i in range(40):\n    try: memory.add(f'fact {n} {i} deploy', scope='global', kind='project_fact', source='inferred')\n    except Exception as e: bad+=1\nprint(bad)\n")
    ps = [subprocess.Popen([sys.executable, str(w), os.path.join(PLUGIN, "lib"), str(i)], stdout=subprocess.PIPE, text=True, env=kenv(tmp_path)) for i in range(8)]
    assert [p.communicate()[0].strip() for p in ps] == ["0"] * 8
    import sqlite3; c = sqlite3.connect(tmp_path / "kh" / "keel.db"); assert c.execute("select count(*) from memories").fetchone()[0] == 320 and c.execute("pragma integrity_check").fetchone()[0] == "ok"

# ---- B6: slice refuses credential files ----
@pytest.mark.parametrize("name,ok", [(".env", False), (".env.production", False), ("id_rsa", False), ("server.pem", False), ("credentials.json", False), (".env.example", True), ("notes.md", True)])
def test_slice_refuses_credential_files(tmp_path, name, ok):
    (tmp_path / name).write_text("SECRET=1\n"); r = run(tmp_path, "slice", str(tmp_path / name)); assert (r.returncode == 0) == ok and (ok or "SECRET" not in r.stdout + r.stderr)
def test_slice_refuses_ssh_dir_by_home(tmp_path):
    (tmp_path / ".ssh").mkdir(); (tmp_path / ".ssh" / "config").write_text("Host x\n"); r = run(tmp_path, "slice", str(tmp_path / ".ssh" / "config")); assert r.returncode != 0 and "credentials" in r.stderr

# ---- A3: approvals belong to a human ----
def test_approval_verbs_refuse_without_a_terminal(tmp_path):
    for args in (("approve", "skill/x"), ("learn", "promote", "c1", "--approver", "bob", "--reason", "r"), ("job", "approve", "j1", "--by", "bob")):
        r = run(tmp_path, *args); assert r.returncode == 3 and "needs a human" in r.stderr, args
    assert run(tmp_path, "skill", "install", "--yes").returncode == 3                                   # even the installer asks
    assert "needs a human" not in run(tmp_path, "find", "x").stderr
def test_hook_denies_approval_verbs_from_the_agent_shell(env):
    def bash(cmd): return hook("PreToolUse", dict(session_id="s", cwd="/tmp", tool_name="Bash", tool_input=dict(command=cmd)))
    for c in ("keel approve skill/x", "keel learn promote c1 --approver me --reason r", "KEEL_APPROVE_YES=1 keel approve skill/x", "keel adapter install codex --yes", "keel job approve a1", "keel skill install --agents --yes"):
        r = bash(c); assert r["hookSpecificOutput"]["permissionDecision"] == "deny", c
    for c in ("keel find 'convert video'", "keel task show", "keel adapter install codex", "keel check json a.json", "ls"):
        assert bash(c) == {}, c

# ---- B1/B2: adapters follow the stable launcher, keep modes, are removed with the runtime ----
def _kit(built, tmp):
    a = tmp / "src" / "keel"; shutil.copytree(built / "portable" / "keel", a); return a / "scripts" / "keel"
def test_adapter_uses_current_launcher_survives_upgrade_and_is_removed_on_purge(built, tmp_path):
    k = _kit(built, tmp_path); env = kenv(tmp_path, KEEL_APPROVE_YES="1"); cfg = tmp_path / "settings.json"; cfg.write_text('{"x": 1}'); os.chmod(cfg, 0o600)
    assert subprocess.run([str(k), "skill", "install", "--yes"], env=env, capture_output=True).returncode == 0
    r = json.loads(subprocess.run([str(k), "adapter", "install", "gemini", "--target", str(cfg), "--yes"], env=env, capture_output=True, text=True).stdout)
    cur = str(tmp_path / "kh" / "runtime" / "current" / "scripts" / "keel"); assert r["stable"] and cur in cfg.read_text() and "0.2.0" not in cfg.read_text().replace('"x"', "")
    assert stat.S_IMODE(os.stat(cfg).st_mode) == 0o600                                                  # B2
    (k.parent / "runtime" / "VERSION").write_text("0.2.1\n"); assert subprocess.run([str(k), "skill", "install", "--yes"], env=env, capture_output=True).returncode == 0
    hv = subprocess.run(["sh", "-c", cur + " host"], env=env, capture_output=True, text=True); assert json.loads(hv.stdout)["runtime_version"] == "0.2.1"       # hook path followed the upgrade
    assert subprocess.run([str(k), "skill", "uninstall", "--purge", "--yes"], env=env, capture_output=True).returncode == 0
    assert "host-hook" not in cfg.read_text() and json.loads(cfg.read_text())["x"] == 1                 # no dangling hooks
def test_unstable_adapter_warns_and_new_file_is_private(built, tmp_path):
    k = _kit(built, tmp_path); env = kenv(tmp_path, KEEL_APPROVE_YES="1"); cfg = tmp_path / "new.json"
    r = json.loads(subprocess.run([str(k), "adapter", "install", "gemini", "--target", str(cfg), "--yes"], env=env, capture_output=True, text=True).stdout)
    assert r["stable"] is False and "skill install" in r["warning"] and stat.S_IMODE(os.stat(cfg).st_mode) == 0o600
def test_repeated_rollback_walks_back_through_history(built, tmp_path):
    k = _kit(built, tmp_path); env = kenv(tmp_path, KEEL_APPROVE_YES="1"); v = k.parent / "runtime" / "VERSION"; cur = tmp_path / "kh" / "runtime" / "current"
    for ver in ("0.2.0", "0.2.1", "0.2.2"):
        v.write_text(ver + "\n"); assert subprocess.run([str(k), "skill", "install", "--yes"], env=env, capture_output=True).returncode == 0
    names = []
    for _ in range(2):
        assert subprocess.run([str(k), "skill", "rollback", "--yes"], env=env, capture_output=True).returncode == 0; names.append(os.path.basename(os.path.realpath(cur)))
    assert names == ["0.2.1", "0.2.0"]
    assert subprocess.run([str(k), "skill", "rollback", "--yes"], env=env, capture_output=True).returncode != 0
    st = json.loads(subprocess.run([str(k), "skill", "status"], env=env, capture_output=True, text=True).stdout); assert "current" not in st["installed"]
def test_job_units_use_the_stable_launcher_or_warn(built, tmp_path):
    k = _kit(built, tmp_path); env = kenv(tmp_path, KEEL_APPROVE_YES="1")
    r = json.loads(subprocess.run([str(k), "job", "units", "--outdir", str(tmp_path / "u")], env=env, capture_output=True, text=True).stdout); assert "warning" in r
    subprocess.run([str(k), "skill", "install", "--yes"], env=env, capture_output=True)
    r = json.loads(subprocess.run([str(k), "job", "units", "--outdir", str(tmp_path / "u")], env=env, capture_output=True, text=True).stdout); assert "warning" not in r and "/runtime/current/" in (tmp_path / "u" / "keel-tick.service").read_text()

# ---- B3/C4/C8: one source, no contradictions, no stale references ----
def test_kernel_is_fully_generated_and_agrees_with_the_skill():
    sys.path.insert(0, os.path.join(ROOT, "scripts")); import build_master
    sk = open(os.path.join(ROOT, "skill", "SKILL.md")).read(); before = open(os.path.join(PLUGIN, "kernel", "kernel.md")).read()
    build_master.kernel(sk); assert open(os.path.join(PLUGIN, "kernel", "kernel.md")).read() == before, "kernel.md is stale: run scripts/build_master.py"
    assert "only when asked" not in before and "yours to choose" in before and "allowed and expected" in sk
def test_every_keel_command_named_in_the_skill_and_references_exists(built):
    help_ = subprocess.run([sys.executable, KEEL, "--help"], capture_output=True, text=True).stdout; subs = set(re.search(r"\{([^}]*)\}", help_).group(1).split(","))
    bad = []
    for dp, _, fs in os.walk(built / "portable" / "keel"):
        for f in fs:
            if not f.endswith(".md"): continue
            for m in re.finditer(r"`keel ([a-z][a-z-]*)", open(os.path.join(dp, f)).read()):
                if m.group(1) not in subs: bad.append((f, m.group(1)))
    assert not bad, bad
def test_portable_references_have_no_machine_specific_text_and_one_runtime_copy(built):
    assert not [f for f in (built / "portable" / "keel" / "references").glob("*.md") if "development machine" in f.read_text()]
    a = built / "portable" / "keel" / "scripts" / "runtime" / "lib" / "keel"; b = os.path.join(PLUGIN, "lib", "keel")
    assert sorted(os.listdir(a)) == sorted(x for x in os.listdir(b) if x != "__pycache__" and not x.startswith(".")) and all(open(a / x, "rb").read() == open(os.path.join(b, x), "rb").read() for x in os.listdir(a) if x.endswith(".py"))
    tar = next(built.glob("keel-*.tar.gz")); names = subprocess.run(["tar", "-tzf", str(tar)], capture_output=True, text=True).stdout.splitlines()
    assert not [n for n in names if re.search(r"/skill/keel/scripts/runtime/", n)], "the source tarball must not carry a second runtime copy"

# ---- C3/C5/C7 ----
def test_check_with_missing_arguments_is_a_usage_error(tmp_path):
    r = run(tmp_path, "check", "prose", "only-one"); assert r.returncode == 2 and "usage: keel check prose BEFORE AFTER" in r.stderr
def test_prose_numbers_are_not_masked_and_reordered_code_is_flagged(tmp_path):
    def chk(a, b):
        (tmp_path / "a.md").write_text(a); (tmp_path / "b.md").write_text(b); return json.loads(run(tmp_path, "check", "prose", str(tmp_path / "a.md"), str(tmp_path / "b.md")).stdout)
    r = chk("Total 5 items; it has 3 widgets.\n", "We have 3 widgets.\n"); assert r["result"] == "fail" and r["details"]["problems"]["numbers_lost"] == ["5"]
    r = chk("Call `connect()` before `send()`.\n", "Call `send()` before `connect()`.\n"); assert r["result"] == "pass" and "code_spans_reordered" in r["details"]["warnings"] and "warning" in r["summary"]
    assert chk("Revenue was 1,200 in 2025.\n", "In 2025 revenue reached 1200.\n")["result"] == "pass"
def test_prose_style_sees_more_stock_phrasing(tmp_path):
    (tmp_path / "t.md").write_text("Let's dive in! It's important to note that results vary.\n"); r = json.loads(run(tmp_path, "check", "prose_style", str(tmp_path / "t.md")).stdout)
    assert r["details"]["signals"]["stock_words"] >= 2
def test_memory_provenance_records_the_host(tmp_path):
    r = run(tmp_path, "mem", "add", "--kind", "project_fact", "--scope", "global", "--source", "inferred", "deploys go through blue green rollout", env=kenv(tmp_path, KEEL_HOST="codex")); assert r.returncode == 0, r.stderr
    import sqlite3; assert json.loads(sqlite3.connect(tmp_path / "kh" / "keel.db").execute("select provenance from memories").fetchone()[0])["host"] == "codex"

# ---- A1/C2/C6: doctor and the writing card ----
def test_doctor_flags_a_stale_claude_plugin_and_a_dangling_adapter(tmp_path):
    fake = tmp_path / "bin"; fake.mkdir(); (fake / "claude").write_text("#!/bin/sh\nif [ \"$2\" = list ]; then printf 'Installed plugins:\\n\\n  keel@keel-local\\n    Version: 0.1.0\\n    Read from: %s/plug\\n' \"$HOME\"; else echo 2.1.334; fi\n"); os.chmod(fake / "claude", 0o755)
    kh = tmp_path / "kh"; kh.mkdir(); (kh / "adapters.json").write_text(json.dumps({"codex": {"target": "x", "command": "/nonexistent/keel host-hook", "at": 1}}))
    env = kenv(tmp_path); env["PATH"] = f"{fake}:{env['PATH']}"
    d = json.loads(run(tmp_path, "doctor", env=env).stdout); text = " ".join(d["issues"])
    assert "plugin 0.1.0" in text and "no longer exists" in text
def test_writing_card_needs_the_request_near_the_start():
    from keel import hooks
    assert hooks.writing_intent("write a short email to my landlord about the heating")
    assert not hooks.writing_intent("Review the package and the code. " + "Investigate failures in many components and ordering of operations. " * 20 + " then write a report")

# ---- release: install from the source tarball into an empty home, then remove everything ----
def test_tarball_clean_install_use_and_uninstall(built, tmp_path):
    ex = tmp_path / "x"; ex.mkdir(); subprocess.run(["tar", "-xzf", str(next(built.glob("keel-*.tar.gz"))), "-C", str(ex)], check=True); root = next(ex.iterdir())
    env = kenv(tmp_path, KEEL_APPROVE_YES="1"); (tmp_path / ".local" / "bin").mkdir(parents=True)
    dry = subprocess.run(["sh", str(root / "install.sh")], env=env, capture_output=True, text=True); assert dry.returncode == 0 and "dry run" in dry.stdout and not (tmp_path / ".local" / "bin" / "keel").exists()
    ins = subprocess.run(["sh", str(root / "install.sh"), "--agents", "--yes"], env=env, capture_output=True, text=True); assert ins.returncode == 0, ins.stderr + ins.stdout
    kb = tmp_path / ".local" / "bin" / "keel"; assert kb.is_symlink() and (tmp_path / ".agents" / "skills" / "keel" / "SKILL.md").exists()
    h = json.loads(subprocess.run([str(kb), "host"], env=env, capture_output=True, text=True).stdout); assert h["runtime_version"] == open(os.path.join(ROOT, "VERSION")).read().strip() and h["home_writable"]
    assert subprocess.run([str(kb), "doctor"], env=env, capture_output=True, text=True).returncode in (0, 1)
    un = subprocess.run([str(kb), "skill", "uninstall", "--link", str(tmp_path / ".agents" / "skills" / "keel"), "--purge", "--yes"], env=env, capture_output=True, text=True); assert un.returncode == 0
    assert not (tmp_path / ".agents" / "skills" / "keel").exists() and not (tmp_path / "kh" / "runtime").exists() and (tmp_path / "kh" / "keel.db").exists()      # state survives removal

def test_reregistering_with_only_card_text_changes_keeps_verified_state(tmp_path):
    def reg(**kw):
        m = dict(id="cli/demo", kind="cli", description="Demo tool", provides=["demo"], triggers=["demo thing"], binaries=["sh"], version="1"); m.update(kw); f = tmp_path / "m.json"; f.write_text(json.dumps(m))
        return run(tmp_path, "register", str(f), *(["--evidence", str(tmp_path / "ev.json")] if kw.get("_ev") else []))
    (tmp_path / "ev.json").write_text("{}")
    import sqlite3; st = lambda: sqlite3.connect(tmp_path / "kh" / "keel.db").execute("select state from capabilities where id='cli/demo'").fetchone()[0]
    assert reg().returncode == 0 and st() == "approved"
    c = sqlite3.connect(tmp_path / "kh" / "keel.db"); c.execute("update capabilities set state='tested' where id='cli/demo'"); c.commit(); c.close()
    assert reg(triggers=["demo thing", "other phrase"]).returncode == 0 and st() == "tested"             # card text only: still verified
    assert reg(execution={"side_effects": "writes", "idempotent": False}).returncode == 0 and st() == "approved"   # behaviour changed: needs verification again
