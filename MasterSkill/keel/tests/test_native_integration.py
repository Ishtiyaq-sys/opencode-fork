"""Native Code Mode (REPL) hooks, on-request routing, fail-closed gates, profile generator, domains, capability inventory."""
import os, json, pytest
from conftest import mk, keel, hook, full_approve, PLUGIN

def sess(n="n1", **kw): return dict(session_id=n, cwd="/tmp/x", **kw)

def test_repl_output_offloaded_but_shape_preserved(env):
    big = "x" * 50000
    r = hook("PostToolUse", sess(tool_name="REPL", tool_input={"code": "1"}, tool_response=dict(code="1", result=big, stdout="", stderr="", toolsUsed=["Bash"])), {"KEEL_REPL_INLINE_MAX": "1000"})
    new = r["hookSpecificOutput"]["updatedToolOutput"]
    assert isinstance(new["result"], str) and len(new["result"]) < 5000 and "omitted by Keel" in new["result"] and new["code"] == "1" and new["stderr"] == ""
    path = new["result"].split("full text in ")[1].split(" ...")[0]; assert open(path).read() == big
def test_repl_small_output_untouched(env):
    assert hook("PostToolUse", sess(tool_name="REPL", tool_input={}, tool_response=dict(code="1", result="ok", stdout="", stderr=""))) == {}
def test_repl_denied_when_writing_protected_files(env):
    prot = os.path.join(PLUGIN, "lib", "keel", "hooks.py")
    r = hook("PreToolUse", sess(tool_name="REPL", tool_input={"code": f'await edit("{prot}", "a", "b")'}))
    assert r["hookSpecificOutput"]["permissionDecision"] == "deny"
    assert hook("PreToolUse", sess(tool_name="REPL", tool_input={"code": "await $`ls`.text()"})) == {}
def test_gate_fails_closed_for_skill_on_internal_error(env):
    env_x = {"KEEL_HOME": "/proc/does/not/exist"}                     # db cannot open -> hook raises
    r = hook("PreToolUse", sess(tool_name="Skill", tool_input={"skill": "anything"}), env_x)
    assert r["hookSpecificOutput"]["permissionDecision"] == "deny" and "internally" in r["hookSpecificOutput"]["permissionDecisionReason"]
def test_unrelated_tool_fails_open_on_internal_error(env):
    assert hook("PreToolUse", sess(tool_name="Bash", tool_input={"command": "ls"}), {"KEEL_HOME": "/proc/does/not/exist"}) == {}

def test_on_request_skill_never_auto_installed(env):
    from keel import ingest
    src = env["tmp"] / "src"; mk(src, "systematic-debugging", "Root cause debugging of intermittent crashes and failing tests", "D\n"); (src / "LICENSE").write_text("MIT License"); ingest.ingest(str(src))
    (env["home"] / "thresholds.json").write_text('{"min_raw": 0.1, "min_cov": 0.1}'); full_approve("skill/systematic-debugging")
    hook("UserPromptSubmit", sess(prompt="there is an intermittent crash and failing tests, find the root cause please"))
    assert not os.path.isdir(os.path.join(env["skills"], "systematic-debugging"))
def test_domain_hint_in_prompt_card(env):
    r = hook("UserPromptSubmit", sess(prompt="please make a 60 second video with captions and a voiceover for my product"))
    assert "Keel domains: video" in r["hookSpecificOutput"]["additionalContext"]
    assert hook("UserPromptSubmit", sess(prompt="what is 17 times 23, quickly")) == {}

def test_domains_classification_and_playbook(env):
    from keel import domains
    assert domains.classify("fix the failing unit test and refactor") == ["software"]
    pb = domains.playbook("browser"); assert "playwright-cli" in pb and "keel act begin" in pb
    inv = domains.inventory("research")["research"]; assert any(p["provider"] == "validator/research" for p in inv["providers"])
    assert domains.playbook("nope") is None
def test_every_domain_check_is_a_real_validator():
    from keel import domains, checks, checks2
    for k, v in domains.load().items():
        for x in v["validators"]:
            name = x.split(" ")[0].replace("-", "_")
            assert name in checks.REGISTRY or name in ("a11y",), (k, x)

def test_profile_dry_run_apply_restore(tmp_path):
    from keel import profile
    s = tmp_path / "settings.json"; s.write_text(json.dumps({"permissionMode": "bypassPermissions", "allowedTools": ["*"], "model": "opus", "enabledPlugins": {"x@y": True}}))
    d = profile.apply(str(s), yes=False); assert d["applied"] is False and json.loads(s.read_text())["permissionMode"] == "bypassPermissions"
    a = profile.apply(str(s), yes=True); new = json.loads(s.read_text())
    assert a["applied"] and "permissionMode" not in new and "allowedTools" not in new and new["permissions"]["defaultMode"] == "auto" and new["model"] == "opus" and new["enabledPlugins"] == {"x@y": True}
    assert new["sandbox"]["enabled"] and new["sandbox"]["allowUnsandboxedCommands"] is False and any("terraform apply" in x for x in new["permissions"]["deny"]) and "~/.local/share/keel" in new["sandbox"]["filesystem"]["allowWrite"]
    assert os.path.dirname(a["backup"]) == str(tmp_path / "keel-backups")                 # backup lands next to the settings file, never elsewhere
    profile.restore(a["backup"], str(s)); assert json.loads(s.read_text())["permissionMode"] == "bypassPermissions"
def test_profile_keeps_existing_rules(tmp_path):
    from keel import profile
    s = tmp_path / "s.json"; s.write_text(json.dumps({"permissions": {"deny": ["Bash(foo)"], "allow": ["Read"]}})); profile.apply(str(s), yes=True)
    p = json.loads(s.read_text())["permissions"]; assert "Bash(foo)" in p["deny"] and p["allow"] == ["Read"] and len(p["deny"]) > 5

def test_cli_capabilities_and_playbook(env):
    r = keel("capabilities", "--domain", "video"); assert r.returncode == 0 and "validator" in r.stdout or "video" in r.stdout
    r = keel("playbook", "video"); assert r.returncode == 0 and "Procedure" in r.stdout
    assert keel("playbook", "zzz").returncode == 2
