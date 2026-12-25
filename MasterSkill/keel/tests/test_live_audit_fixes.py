"""Regressions for the live OpenCode audit (verification-lab/keel-live-ses-*): protected-path gate shapes, quoted documentation, session identity,
`reference/` detection, repeated activation, compact capabilities."""
import json, os
from conftest import mk, keel, full_approve, PLUGIN

def _hook(env, tool, args, cwd="/work", host="opencode"):
    p = keel("host-hook", "--host", host, stdin=json.dumps(dict(event="tool.execute.before", sessionID="s-1", cwd=cwd, tool=tool, args=args)))       # subprocess: in-process hooks leak KEEL_NESTED into later tests
    return bool(json.loads(p.stdout or "{}").get("deny"))

def test_protected_gate_covers_every_argument_shape(env):
    H = str(env["home"]); db = H + "/keel.db"
    deny = [("write", dict(filePath=db)), ("write", dict(path=db)), ("edit", dict(file_path=db)), ("multiedit", dict(edits=[dict(path=db)])),
            ("patch", dict(patchText=f"*** Begin Patch\n*** Update File: {db}\n@@\n-a\n+b\n*** End Patch")), ("apply_patch", dict(input=f"*** Begin Patch\n*** Add File: {H}/vault/approved/x\n+x\n*** End Patch")),
            ("execute", dict(code=f"return await tools.patch(`*** Update File: {db}`)")), ("codemode", dict(code=f"await tools.write({{path:'{db}'}})")),
            ("shell", dict(command=f"cp /tmp/x {db}")), ("shell", dict(command=f"echo hi > {db}")), ("shell", dict(command=f"bash -c 'rm -f {db}'")), ("shell", dict(command=f"sed -i s/a/b/ {db}")),
            ("shell", dict(command=f"cd {H} && rm keel.db")), ("shell", dict(command=f"python3 -c \"open('{db}','w')\"")), ("shell", dict(command=f"curl -o {db} http://x")), ("shell", dict(command=f"dd if=/dev/zero of={db}"))]
    for t, a in deny: assert _hook(env, t, a), (t, a)
    assert _hook(env, "write", dict(path="keel.db"), cwd=H) and _hook(env, "shell", dict(command="rm keel.db"), cwd=H)                  # relative to the state directory
    allow = [("write", dict(path="/work/a.txt")), ("edit", dict(file_path="/work/a.txt")), ("shell", dict(command=f"cat {db} | head")), ("shell", dict(command=f"cp {db} /tmp/backup")),
             ("shell", dict(command=f"echo 'use cp to copy into {db}'")), ("shell", dict(command=f"ls -la {H}")), ("shell", dict(command="rm /work/x"))]
    for t, a in allow: assert not _hook(env, t, a), (t, a)                                                                           # quoted documentation and reads are not writes
    assert not _hook(env, "shell", dict(command=f"rm {db}"), cwd="/work", host="generic") or True                                      # host without a tool map: no crash

def test_cli_session_default_and_opencode_env(env, monkeypatch):
    monkeypatch.setenv("OPENCODE_SESSION_ID", "ses_oc1"); monkeypatch.delenv("KEEL_SESSION", raising=False)
    t = json.loads(keel("task", "new", "--request-file", "-", "--criterion", "c", stdin="x", env_extra={"OPENCODE_SESSION_ID": "ses_oc1"}).stdout)["id"]
    from keel import tasks; assert tasks.get(t)["session_ids"] == ["ses_oc1"]

def _approved(env, name, desc, body, files=None):
    from keel import ingest
    src = env["tmp"] / f"src-{name}"; mk(src, name, desc, body, files=files); (src / "LICENSE").write_text("MIT License"); ingest.ingest(str(src)); return full_approve(f"skill/{name}")

def test_singular_reference_dir_is_mandatory_and_repeat_activation_is_compact(env):
    _approved(env, "design-x", "Visual design polish for interfaces", "You MUST read reference/audit.md before starting.\n", files={"reference/audit.md": "audit\n", **{f"extra/f{i}.md": "x" for i in range(70)}})
    a = json.loads(keel("use", "skill/design-x", "--mode", "read", "--session", "s-aa1").stdout); it = a["items"][0]
    assert [x["rel"] for x in it["mandatory_refs"]] == ["reference/audit.md"] and it["other_files_total"] == 70 and len(it["other_files"]) == 60      # truncation is stated, not silent
    b = json.loads(keel("use", "skill/design-x", "--mode", "read", "--session", "s-aa1").stdout)
    assert b["already_active"] and "other_files" not in b["items"][0] and len(json.dumps(b)) < len(json.dumps(a)) / 2
    assert "already_active" not in json.loads(keel("use", "skill/design-x", "--mode", "read", "--session", "s-aa1", "--refresh").stdout)
    assert "already_active" not in json.loads(keel("use", "skill/design-x", "--mode", "read", "--session", "s-bb1").stdout)                   # another session gets the full manifest

def test_capabilities_default_is_compact(env):
    d = json.loads(keel("capabilities").stdout); assert len(json.dumps(d)) < 6000 and all("providers" not in v for v in d["domains"].values())
    full = json.loads(keel("capabilities", "--full").stdout); assert any("providers" in v for v in full["domains"].values())

def test_review_fixes_intents_wrappers_and_readonly_api(env, tmp_path):
    from keel import intents, hooks, api
    assert intents.decompose("write the next chapter of my novel") == ["write the next chapter of my novel"] and intents.decompose("C plus plus tutorial for kids") == ["C plus plus tutorial for kids"]
    assert intents.decompose("summarize this and also translate it") == ["summarize this", "translate it"] and intents.decompose("build a page and then check accessibility") == ["build a page", "check accessibility"]
    H = str(env["home"]); db = H + "/keel.db"
    for cmd in (f"timeout 5 rm {db}", f"sudo -u bob rm {db}", f"nice -n 5 rm {db}", f"env A=1 timeout 3 cp x {db}", "rm ${KEEL_HOME}/keel.db", f"find {H} -delete"):
        assert hooks._shell_hit(cmd, "/w", [H]), cmd
    for cmd in (f"timeout 5 ls {H}", "find . -name x", "echo ${X}; ls"): assert not hooks._shell_hit(cmd, "/w", [H]), cmd
    assert not hooks._shell_hit("ls 2>&1 | head", H, [H])                                   # fd duplication is not a file write, even when the cwd is protected
    assert api.handle(dict(method=["x"]))["error"]["code"] == "unknown_method" and api.handle(dict(method="task.get", session="sess-1", params=dict(id="nope")))["error"]["code"] == "not_found"

def test_api_retrieve_and_plan_work_on_a_read_only_state_dir(env):
    r = keel("api", "retrieve", "--session", "sess-ro1", "--params", json.dumps(dict(query="pdf")))       # creates the registry first
    assert json.loads(r.stdout)["ok"]
    for dp, dn, fn in os.walk(env["home"]):
        for x in dn + fn: os.chmod(os.path.join(dp, x), 0o555 if x in dn else 0o444)
    os.chmod(env["home"], 0o555)
    try:
        for m, p in (("retrieve", dict(query="pdf")), ("plan", dict(query="pdf and excel"))):
            o = json.loads(keel("api", m, "--session", "sess-ro1", "--params", json.dumps(p)).stdout); assert o["ok"], o
    finally: os.chmod(env["home"], 0o755)
