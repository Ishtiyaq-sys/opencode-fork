import os, sys, json, subprocess, textwrap, pytest
PLUGIN = os.path.realpath(os.path.join(os.path.dirname(__file__), "..", "plugin"))
sys.path.insert(0, os.path.join(PLUGIN, "lib"))

@pytest.fixture
def env(tmp_path, monkeypatch):
    home = tmp_path / "home"; skills = tmp_path / "proj" / ".claude" / "skills"; skills.mkdir(parents=True); home.mkdir()
    monkeypatch.setenv("KEEL_HOME", str(home)); monkeypatch.setenv("KEEL_SKILLS_DIR", str(skills)); monkeypatch.setenv("KEEL_SETTLE_S", "0")
    monkeypatch.setenv("CLAUDE_PLUGIN_ROOT", PLUGIN); monkeypatch.delenv("KEEL_DISABLE", raising=False); monkeypatch.delenv("KEEL_NESTED", raising=False); monkeypatch.delenv("KEEL_ADMIN", raising=False)
    monkeypatch.chdir(tmp_path)
    yield dict(home=home, skills=skills, tmp=tmp_path)
    for dp, dn, fn in os.walk(tmp_path):
        os.chmod(dp, 0o755)
        for f in fn:
            try: os.chmod(os.path.join(dp, f), 0o644)
            except OSError: pass

def skip_if_blocked(*results):
    """A validator that reports `blocked` could not run here (sandbox/network). That is a skipped test with a reason, never a pass."""
    for r in results:
        if r["result"] == "blocked": pytest.skip(f"environment blocks this check: {r['summary'][:140]}")

def mk(root, name, desc, body="Body.\n", extra="", files=None):
    d = root / name; d.mkdir(parents=True, exist_ok=True)
    (d / "SKILL.md").write_text(f"---\nname: {name}\ndescription: {desc}\n{extra}---\n{body}", encoding="utf-8")
    for k, v in (files or {}).items():
        (d / k).parent.mkdir(parents=True, exist_ok=True); (d / k).write_text(v)
    return d

def keel(*args, stdin=None, env_extra=None, check=False):
    e = {**os.environ, **(env_extra or {})}
    p = subprocess.run([os.path.join(PLUGIN, "bin", "keel"), *args], capture_output=True, text=True, input=stdin, env=e)
    return p

def hook(event, payload, env_extra=None):
    e = {**os.environ, **(env_extra or {})}
    p = subprocess.run([os.path.join(PLUGIN, "bin", "keel-hook")], input=json.dumps({"hook_event_name": event, **payload}), capture_output=True, text=True, env=e)
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout or "{}")

def full_approve(cid, **kw):
    from keel import lifecycle
    lifecycle.quarantine(cid); lifecycle.review(cid, reviewer="t", override_reason=kw.pop("override", None) or ("test" if kw.pop("force", False) else None)) if False else lifecycle.review(cid, reviewer="t", **({"override_reason": kw.pop("override")} if "override" in kw else {}))
    return lifecycle.approve(cid, reviewer="t", **kw)
