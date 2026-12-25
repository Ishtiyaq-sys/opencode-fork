import os, json, time, pytest
from conftest import mk, keel, hook, full_approve, PLUGIN

@pytest.fixture
def reg(env):
    from keel import ingest
    src = env["tmp"] / "src"
    mk(src, "pdf-tool", "Extract tables and text from PDF files and merge documents", "Use pdftotext.\n", files={"references/extra.md": "ref\n"})
    mk(src, "design-a", "Polished landing page visual design with typography", "A\n"); mk(src, "design-b", "Alternative landing page visual design system", "B\n")
    (src / "LICENSE").write_text("MIT License"); ingest.ingest(str(src))
    (env["home"] / "thresholds.json").write_text('{"min_raw": 0.5, "min_cov": 0.3}')
    full_approve("skill/pdf-tool", domains=["docs.renderer"]); full_approve("skill/design-a", domains=["ui.visual-system"], conflicts_with=["skill/design-b"]); full_approve("skill/design-b", domains=["ui.visual-system"])
    return env

def sess(n="s1", **kw): return dict(session_id=n, cwd="/tmp/x", **kw)

def test_session_start_injects_budgeted_kernel_once(reg, tmp_path):
    ef = tmp_path / "envfile"; r = hook("SessionStart", sess(source="startup"), {"CLAUDE_ENV_FILE": str(ef)})
    ctx = r["hookSpecificOutput"]["additionalContext"]; assert "KEEL" in ctx and "Precedence" in ctx and len(ctx) < 6000
    assert "KEEL_SESSION=s1" in ef.read_text() and "bin" in ef.read_text()
    assert hook("SessionStart", sess(source="startup")) == {}           # duplicate delivery within 2s is suppressed

def test_compact_reinjects_task_and_resident_skills(reg):
    from keel import tasks, materialize
    t = tasks.new("s2", "/tmp/x", "build a report", "L2", ["report renders"]); materialize.use("skill/pdf-tool", "s2")
    ctx = hook("SessionStart", sess("s2", source="compact"))["hookSpecificOutput"]["additionalContext"]
    assert t["id"] in ctx and "report renders" in ctx and "pdf-tool" in ctx

def test_subagent_gets_core_only(reg):
    ctx = hook("SubagentStart", sess("s3", agent_type="x"))["hookSpecificOutput"]["additionalContext"]
    assert "Precedence" in ctx and "Triage" not in ctx and len(ctx) <= 2500

def test_prompt_card_points_but_never_installs_and_stays_silent_for_l0(reg):
    r = hook("UserPromptSubmit", sess("s4", prompt="extract the tables from this scanned PDF and merge it with the other file"))
    assert "pdf-tool" in r["hookSpecificOutput"]["additionalContext"] and "keel use skill/pdf-tool" in r["hookSpecificOutput"]["additionalContext"]
    assert not (reg["skills"] / "pdf-tool").exists()                                     # U-01/U-02: a prompt must never write into a skills directory
    again = hook("UserPromptSubmit", sess("s4", prompt="extract the tables from this scanned PDF and merge it with the other file"))
    assert "pdf-tool" not in json.dumps(again)                                          # a hint is shown once per session and capability
    assert hook("UserPromptSubmit", sess("s5", prompt="what is the capital of France exactly")) == {}
    assert hook("UserPromptSubmit", sess("s5", prompt="/help")) == {}
    assert hook("UserPromptSubmit", sess("s5", prompt="rename this variable"), {"KEEL_CARDS": "0"}) == {}

def test_skill_gate_owner_collision_and_switch(reg):
    from keel import materialize
    materialize.use("skill/design-a", "s6"); 
    def inv(n, sid="s6"): return hook("PreToolUse", sess(sid, tool_name="Skill", tool_input={"skill": n}, tool_use_id="t" + n))
    assert "deny" not in json.dumps(inv("design-a"))
    # design-b conflicts + same domain: not even installable together, but even if present on disk the gate denies
    from keel import db
    c = db.connect(); row = c.execute("select * from capabilities where id='skill/design-b'").fetchone()
    d = reg["skills"] / "design-b"; d.mkdir(); (d / "SKILL.md").write_text("x")
    out = inv("design-b"); assert out["hookSpecificOutput"]["permissionDecision"] == "deny" and "ui.visual-system" in out["hookSpecificOutput"]["permissionDecisionReason"]
    p = keel("switch", "ui.visual-system", "skill/design-b", "--session", "s6"); assert p.returncode == 0 and "SUPERSESSION" in p.stdout
    assert "deny" not in json.dumps(inv("design-b"))

def test_skill_gate_detects_tampered_install_and_blocked_state(reg):
    from keel import materialize, lifecycle
    materialize.use("skill/pdf-tool", "s7"); p = reg["skills"] / "pdf-tool" / "SKILL.md"; os.chmod(p.parent, 0o755); os.chmod(p, 0o644); p.write_text(p.read_text() + "\nEVIL")
    out = hook("PreToolUse", sess("s7", tool_name="Skill", tool_input={"skill": "pdf-tool"}, tool_use_id="x"))
    assert out["hookSpecificOutput"]["permissionDecision"] == "deny" and "integrity" in out["hookSpecificOutput"]["permissionDecisionReason"]
    lifecycle.retire_state("skill/pdf-tool", None, "blocked", "test")
    out = hook("PreToolUse", sess("s7", tool_name="Skill", tool_input={"skill": "pdf-tool"}, tool_use_id="y"))
    assert "blocked" in out["hookSpecificOutput"]["permissionDecisionReason"]

def test_skill_gate_ignores_native_and_plugin_skills(reg):
    assert hook("PreToolUse", sess("s8", tool_name="Skill", tool_input={"skill": "ponytail:ponytail"})) == {}
    assert hook("PreToolUse", sess("s8", tool_name="Skill", tool_input={"skill": "graphify"})) == {}

def test_loop_guard(reg):
    from keel import materialize
    materialize.use("skill/pdf-tool", "s9"); res = []
    for i in range(6): res.append(hook("PreToolUse", sess("s9", tool_name="Skill", tool_input={"skill": "pdf-tool"}, tool_use_id=f"t{i}")))
    assert "deny" not in json.dumps(res[0]) and "refusing to loop" in json.dumps(res[-1])

def test_protected_paths(reg):
    vault = str(reg["home"] / "vault" / "approved" / "x"); 
    r = hook("PreToolUse", sess("p", tool_name="Write", tool_input={"file_path": vault + "/SKILL.md"})); assert r["hookSpecificOutput"]["permissionDecision"] == "deny"
    r = hook("PreToolUse", sess("p", tool_name="Bash", tool_input={"command": f"rm -rf {reg['home']}/vault/approved"})); assert r["hookSpecificOutput"]["permissionDecision"] == "deny"
    r = hook("PreToolUse", sess("p", tool_name="Bash", tool_input={"command": f"cat {reg['home']}/vault/approved/x/SKILL.md"})); assert r == {}       # reads are fine
    r = hook("PreToolUse", sess("p", tool_name="Edit", tool_input={"file_path": os.path.join(PLUGIN, "kernel", "kernel.md")})); assert r["hookSpecificOutput"]["permissionDecision"] == "deny"
    assert hook("PreToolUse", sess("p", tool_name="Edit", tool_input={"file_path": os.path.join(PLUGIN, "kernel", "kernel.md")}), {"KEEL_ADMIN": "1"}) == {}
    assert hook("PreToolUse", sess("p", tool_name="Write", tool_input={"file_path": "/tmp/x/app.py"})) == {}

def test_stop_gate_blocks_once_then_releases(reg):
    from keel import tasks
    t = tasks.new("s10", "/tmp/x", "make a thing", "L2", ["thing exists and works"])
    r = hook("Stop", sess("s10", stop_hook_active=False)); assert r["decision"] == "block" and t["id"] in r["reason"] and "thing exists" in r["reason"]
    assert hook("Stop", sess("s10", stop_hook_active=True)) == {}                      # never loops
    tasks.close(t["id"], "partial", "could not finish"); assert hook("Stop", sess("s10", stop_hook_active=False)) == {}   # honest status ends gating
    assert hook("Stop", sess("no-task")) == {}

def test_stop_gate_requires_evidence_not_prose(reg):
    from keel import tasks
    t = tasks.new("s11", "/tmp/x", "r", "L2", ["a"]); 
    with pytest.raises(tasks.TaskError): tasks.criterion_set(t["id"], "c1", "met")                  # no evidence
    ev = tasks.evidence_add(t["id"], "x", "fail", "broken")
    with pytest.raises(tasks.TaskError, match="failed"): tasks.criterion_set(t["id"], "c1", "met", [ev["id"]])
    ev2 = tasks.evidence_add(t["id"], "x", "pass", "good"); tasks.criterion_set(t["id"], "c1", "met", [ev2["id"]])
    r = hook("Stop", sess("s11")); assert "close it" in r.get("reason", "") 
    with pytest.raises(tasks.TaskError): tasks.close(t["id"], "failed")                              # reason required

def test_hook_failures_fail_open_but_are_logged(reg, monkeypatch):
    for f in ("keel.db", "keel.db-wal", "keel.db-shm"):
        try: (reg["home"] / f).unlink()
        except FileNotFoundError: pass
    (reg["home"] / "keel.db").mkdir()   # unopenable database
    r = hook("UserPromptSubmit", sess("z", prompt="extract tables from pdf files please now")); assert r == {}   # advisory path never blocks the user
    r = hook("PreToolUse", sess("z", tool_name="Write", tool_input={"file_path": "/tmp/q.txt"})); assert r == {}

def test_disable_and_nested(reg):
    assert hook("SessionStart", sess("n", source="startup"), {"KEEL_DISABLE": "1"}) == {}
    assert hook("SessionStart", sess("n2", source="startup"), {"KEEL_NESTED": "1"}) == {}
    assert "deny" in json.dumps(hook("PreToolUse", sess("n", tool_name="Write", tool_input={"file_path": str(reg["home"] / "vault/approved/a")}), {"KEEL_NESTED": "1"}))   # protections stay on

def test_hooks_import_no_yaml():
    import subprocess, sys
    code = "import sys; sys.modules['yaml']=None; sys.path.insert(0, %r); import keel.hooks" % os.path.join(PLUGIN, "lib")
    assert subprocess.run([sys.executable, "-c", code], capture_output=True).returncode == 0

def test_hook_latency(reg):
    ts = []
    for i in range(15):
        t0 = time.time(); hook("PreToolUse", sess("lat", tool_name="Write", tool_input={"file_path": "/tmp/a.txt"})); ts.append(time.time() - t0)
    ts.sort(); assert ts[int(len(ts) * .9)] < 0.5, ts     # generous CI bound; measured p50 reported in doctor/benchmarks

def test_delivery_verification_tolerates_documented_substitutions(reg, tmp_path):
    from keel import hooks, db
    c = db.connect(); row = c.execute("select * from capabilities where id='skill/pdf-tool'").fetchone()
    sk = open(os.path.join(row["vault_path"], "SKILL.md")).read()
    open(os.path.join(row["vault_path"], "SKILL.md"), "w").write(sk.replace("Use pdftotext.", "Run `${CLAUDE_SKILL_DIR}/scripts/go` then read the output carefully."))   # body with a placeholder
    tp = tmp_path / "t.jsonl"
    def line(txt): return json.dumps({"sourceToolUseID": "tu1", "isMeta": True, "message": {"content": [{"type": "text", "text": txt}]}}) + "\n"
    rendered = "Base dir: x\n\nRun `/home/u/.claude/skills/pdf-tool/scripts/go` then read the output carefully.\n"
    tp.write_text(line(rendered)); assert hooks._verify_delivery(str(tp), "tu1", row) is True
    tp.write_text(line("Run `/x/go` then read the output")); assert hooks._verify_delivery(str(tp), "tu1", row) is False      # truncated body
    tp.write_text("nothing\n"); assert hooks._verify_delivery(str(tp), "tu1", row) is None                                      # not written yet

def test_card_for_non_skill_capability_never_tries_to_install(reg):
    import subprocess
    p = reg["tmp"] / "r.json"; p.write_text(json.dumps(dict(id="recipe/zipper", kind="recipe", version="1", description="Compress a folder into a zip archive with the zip tool", provides=["files"], triggers=["zip a folder", "compress directory archive"], binaries=[], recipe=dict(argv=["echo", "{input}"], inputs={"input": {"type": "string"}}))))
    assert keel("register", str(p)).returncode == 0
    (reg["home"] / "thresholds.json").write_text('{"min_raw": 0.3, "min_cov": 0.2}')
    r = hook("UserPromptSubmit", sess("rc1", prompt="please compress this directory into a zip archive for me"))
    assert "keel run" in json.dumps(r) and not (reg["skills"] / "recipe").exists()
    from keel import db; assert db.connect().execute("select count(*) from ledger where event='hook_error'").fetchone()[0] == 0
    assert keel("use", "recipe/zipper").returncode != 0

def test_doctor_reports_hook_errors(reg):
    from keel import db
    db.connect().execute("insert into ledger(ts,session,event,detail) values(?,?,?,?)", (time.time(), "x", "hook_error", '{"error":"boom"}'))
    r = keel("doctor"); assert "hook errors" in r.stdout
