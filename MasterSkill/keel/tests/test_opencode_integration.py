"""Regression tests for the OpenCode integration (copied into keel/tests/)."""
import json, os, shutil, subprocess, sys, pathlib
import pytest

from conftest import PLUGIN
ROOT = pathlib.Path(__file__).resolve().parent.parent


def _clean(monkeypatch):
    for k in ("CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "KEEL_HOST", "OPENCODE", "OPENCODE_TERMINAL", "GEMINI_CLI"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("OPENCODE_MAX_ZAI_FREE_APIKEY", "x")           # API-key variables are never host markers


def test_opencode_shell_marker_selects_the_opencode_host(env, monkeypatch):
    from keel import host
    _clean(monkeypatch)
    assert host.detect()[0] == "generic"
    monkeypatch.setenv("OPENCODE_TERMINAL", "1")                       # set by the OpenCode shell tool (core/src/shell.ts)
    assert host.detect()[0] == "opencode"


def test_opencode_shell_tool_reaches_the_bash_gates(env, monkeypatch):
    from keel import host
    _clean(monkeypatch)
    for tool in ("shell", "apply_patch", "bash", "edit"):
        d = host.to_core("opencode", {"event": "tool.execute.before", "sessionID": "s", "tool": tool, "args": {}})
        assert not d["tool_name"].startswith("other:"), tool


def test_protected_write_through_the_opencode_shell_tool_is_denied(env, monkeypatch, tmp_path):
    _clean(monkeypatch)
    from keel import paths
    payload = {"event": "tool.execute.before", "sessionID": "s", "cwd": str(tmp_path), "tool": "shell", "args": {"command": f"rm {paths.db_path()}"}}
    p = subprocess.run([os.path.join(PLUGIN, "bin", "keel"), "host-hook", "--host", "opencode"], input=json.dumps(payload), capture_output=True, text=True, env=dict(os.environ))
    assert p.returncode == 0, p.stderr
    assert json.loads(p.stdout or "{}").get("deny") is True, p.stdout


@pytest.mark.skipif(not shutil.which("bun"), reason="bun not installed")
def test_opencode_plugin_is_valid_javascript(tmp_path):
    src = (ROOT / "skill" / "adapters" / "opencode" / "keel.js").read_text().replace("__KEEL__", "/x/scripts/keel")
    f = tmp_path / "keel.js"; f.write_text(src)
    p = subprocess.run(["bun", "build", "--no-bundle", str(f)], capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    assert "KeelPlugin" in src and "shell.hook" in src and "tool.hook" in src
