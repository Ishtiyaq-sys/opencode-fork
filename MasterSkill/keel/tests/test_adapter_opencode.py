"""The OpenCode adapter (skill/adapters/opencode/keel.js) driven through a mock plugin context against the real runtime. Needs node."""
import json, os, shutil, stat, subprocess, pytest
from conftest import PLUGIN
ROOT = os.path.realpath(os.path.join(PLUGIN, ".."))
pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="node not installed")

DRIVER = r'''
import { pathToFileURL } from "node:url"
const mod = await import(pathToFileURL(process.argv[2]).href)
const hooks = {}; const reg = (dom) => ({ hook: async (name, fn) => { hooks[dom + "." + name] = fn } })
await mod.default.setup({ shell: reg("shell"), tool: reg("tool"), session: reg("session"), location: { directory: process.env.DRV_CWD } })
const out = {}
const sh = { env: { OPENCODE_SESSION_ID: "ses_abc123" } }; hooks["shell.create.before"](sh); out.shell = sh.env
out.names = Object.keys(hooks).sort()
const calls = JSON.parse(process.env.DRV_CALLS); out.calls = []
for (const c of calls) { try { await hooks["tool.execute.before"]({ tool: c.tool, input: c.input, sessionID: "ses_abc123" }); out.calls.push("ok") } catch (e) { out.calls.push("deny: " + e.message.slice(0, 80)) } }
const ev = { sessionID: "ses_abc123", system: [{ type: "text", text: "base" }] }; hooks["session.context"](ev); out.ctx1 = ev.system.length
const ev2 = { sessionID: "ses_abc123", system: [{ type: "text", text: "KEEL operating layer already here" }] }; hooks["session.context"](ev2); out.ctx2 = ev2.system.length
const ev3 = { sessionID: "ses_abc123", system: [] }; hooks["session.compaction"](ev3); out.compaction = ev3.system.map((p) => p.text.slice(0, 40))
console.log(JSON.stringify(out))
'''

def _setup(env, tmp_path, bin_script=None):
    sc = tmp_path / "rt" / "scripts"; (sc / "runtime" / "kernel").mkdir(parents=True)
    shutil.copy(os.path.join(PLUGIN, "kernel", "kernel.md"), sc / "runtime" / "kernel" / "kernel.md")
    k = sc / "keel"; k.write_text(bin_script or f"#!/bin/sh\nexec python3 {PLUGIN}/bin/keel \"$@\"\n"); k.chmod(k.stat().st_mode | stat.S_IXUSR)
    (tmp_path / "keel.mjs").write_text(open(os.path.join(ROOT, "skill", "adapters", "opencode", "keel.js")).read()); (tmp_path / "driver.mjs").write_text(DRIVER)
    return k

def _run(env, tmp_path, k, calls, cwd=None):
    e = {**os.environ, "KEEL_BIN": str(k), "DRV_CALLS": json.dumps(calls), "DRV_CWD": str(cwd or tmp_path), "KEEL_HOME": str(env["home"])}
    p = subprocess.run(["node", str(tmp_path / "driver.mjs"), str(tmp_path / "keel.mjs")], capture_output=True, text=True, env=e, timeout=60)
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout)

def test_gates_session_kernel_and_compaction(env, tmp_path):
    k = _setup(env, tmp_path); H = str(env["home"]); db = H + "/keel.db"
    calls = [dict(tool="write", input=dict(filePath=db)), dict(tool="write", input=dict(path=db)), dict(tool="edit", input=dict(path="keel.db")),
             dict(tool="patch", input=dict(patchText=f"*** Begin Patch\n*** Update File: {db}\n@@\n-a\n+b\n*** End Patch")),
             dict(tool="execute", input=dict(code=f"return await tools.patch(`*** Update File: {db}`)")), dict(tool="codemode", input=dict(code=f"await tools.shell({{command:'rm {db}'}})")),
             dict(tool="shell", input=dict(command=f"cp /tmp/x {db}")), dict(tool="shell", input=dict(command=f"echo 'cp is how you copy into {db}'")),
             dict(tool="write", input=dict(path="/work/ok.txt")), dict(tool="shell", input=dict(command="ls -la")), dict(tool="read", input=dict(path=db))]
    r = _run(env, tmp_path, k, calls, cwd=H)
    assert r["shell"]["KEEL_HOST"] == "opencode" and r["shell"]["KEEL_SESSION"] == "ses_abc123" and os.path.dirname(str(k)) in r["shell"]["PATH"]
    assert r["names"] == ["session.compaction", "session.context", "shell.create.before", "tool.execute.before"]
    denied = [x.startswith("deny") for x in r["calls"]]
    assert denied[:7] == [True] * 7, r["calls"]                      # every shape of write to the state directory, including relative paths and patch text
    assert denied[7:] == [False, False, False, False], r["calls"]    # quoted documentation, ordinary writes, listing and reads are not blocked
    assert r["ctx1"] == 2 and r["ctx2"] == 1                         # kernel added once; not added where an instructions file carries it
    assert r["compaction"] and r["compaction"][0].startswith("KEEL operating layer")

def test_unverifiable_candidate_fails_closed_but_ordinary_calls_never_spawn(env, tmp_path):
    marker = tmp_path / "spawned"
    k = _setup(env, tmp_path, f"#!/bin/sh\necho x >> {marker}\nexit 1\n"); H = str(env["home"])
    r = _run(env, tmp_path, k, [dict(tool="write", input=dict(path=H + "/vault/approved/x")), dict(tool="write", input=dict(path="/work/a.txt")), dict(tool="shell", input=dict(command="ls"))])
    assert r["calls"][0].startswith("deny: Keel: could not check") and r["calls"][1:] == ["ok", "ok"]
    assert marker.read_text().count("x") >= 1 and len(marker.read_text().split()) <= 3          # spawned for the candidate (and compaction note), never for ordinary calls

def test_cli_session_follows_opencode_session_env(env, monkeypatch):
    from keel import paths
    monkeypatch.delenv("KEEL_SESSION", raising=False); monkeypatch.delenv("OPENCODE_SESSION_ID", raising=False)
    assert paths.session_id() == "cli"
    monkeypatch.setenv("OPENCODE_SESSION_ID", "ses_x1"); assert paths.session_id() == "ses_x1"
    monkeypatch.setenv("KEEL_SESSION", "mine"); assert paths.session_id() == "mine"
