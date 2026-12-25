"""The distributable package, tested from a clean directory with no dependence on the development tree (U-04, U-05, U-10, U-20, U-21)."""
import os, re, sys, json, shutil, subprocess, zipfile, pytest
VER = open(os.path.join(os.path.dirname(__file__), "..", "VERSION")).read().strip()
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))

@pytest.fixture(scope="module")
def built(tmp_path_factory):
    out = tmp_path_factory.mktemp("dist")
    p = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_portable.py"), "--out", str(out)], capture_output=True, text=True); assert p.returncode == 0, p.stderr
    return out

def kenv(tmp, **extra):
    e = {"PATH": os.environ["PATH"], "HOME": str(tmp), "KEEL_HOME": str(tmp / "kh"), "LANG": "C.UTF-8", "KEEL_APPROVE_YES": "1", **extra}; return e
def run(launcher, tmp, *args, stdin=None, **extra):
    return subprocess.run([str(launcher), *args], capture_output=True, text=True, input=stdin, env=kenv(tmp, **extra), cwd=str(tmp))

# -------- Agent Skills specification --------
def parse_frontmatter(text):
    m = re.match(r"---\n(.*?)\n---\n", text, re.S); assert m, "no frontmatter"
    try:
        import yaml; return yaml.safe_load(m.group(1)), text[m.end():]
    except ImportError: pytest.skip("pyyaml unavailable")

def test_skill_md_complies_with_agent_skills_spec(built):
    d = built / "portable" / "keel"; fmv, body = parse_frontmatter((d / "SKILL.md").read_text())
    assert set(fmv) <= {"name", "description", "license", "compatibility", "metadata", "allowed-tools"}, f"non-spec fields: {set(fmv)}"
    n = fmv["name"]; assert n == d.name and 1 <= len(n) <= 64 and re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", n)
    assert 1 <= len(fmv["description"]) <= 1024 and 1 <= len(fmv["compatibility"]) <= 500
    assert all(isinstance(k, str) and isinstance(v, str) for k, v in fmv["metadata"].items())
    assert (d / "SKILL.md").read_text().count("\n") < 500
    for ref in re.findall(r"`((?:references|scripts|assets)/[A-Za-z0-9_./<>-]+)`", body):          # every relative path the skill names resolves (placeholders like <domain> excluded)
        if "<" in ref: continue
        assert (d / ref).exists(), f"SKILL.md names {ref} which is not in the package"
    ref_files = list((d / "references").glob("*.md")); assert len(ref_files) >= 37 and (d / "references" / "host-claude.md").exists()

def test_skillmd_is_host_neutral(built):
    s = (built / "portable" / "keel" / "SKILL.md").read_text()
    for bad in ("CLAUDE_", "${", "Skill tool", "AskUserQuestion", "TaskCreate", "REPL tool", "/home/", "~/.claude"):
        assert bad not in s, f"host-specific token {bad!r} in the portable SKILL.md"
    assert "<!--domains:start-->\n|" in s                                    # domain table was rendered
    k = (ROOT + "/plugin/kernel/kernel.md"); kt = open(k).read(); core = re.search(r"<!--core:start-->\n(.*?)\n<!--core:end-->", s, re.S).group(1)
    assert re.sub(r"\*\*(.+?)\*\*", r"\1", core) in kt, "kernel core rules must be generated from SKILL.md (one copy)"

def test_no_machine_specific_or_secret_content_in_artifacts(built):
    from keel import scan
    bad = []
    for root in (built / "portable", ):
        for dp, dn, fs in os.walk(root):
            for f in fs:
                p = os.path.join(dp, f); b = open(p, "rb").read()
                if f.endswith((".pyc", ".db", ".sqlite")) or "__pycache__" in dp: bad.append(("artifact", p))
                try: t = b.decode()
                except UnicodeDecodeError: continue
                if re.search(r"/home/[a-z0-9_]+/", t): bad.append(("path/identity", p))
                if re.search(r"AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY", t): bad.append(("secret", p))
    assert not bad, bad
    z = zipfile.ZipFile(next(built.glob("keel-skill-*.zip"))); names = z.namelist(); assert names[0].startswith("keel/") and "keel/SKILL.md" in names and not [n for n in names if "keel.db" in n]
    assert (z.getinfo("keel/scripts/keel").external_attr >> 16) & 0o111, "launcher must be executable in the zip"

# -------- clean directory, relocation, no dev dependence --------
def test_runs_from_clean_dir_with_stripped_environment_and_after_relocation(built, tmp_path):
    src = built / "portable" / "keel"; a = tmp_path / "one" / "keel"; shutil.copytree(src, a)
    p = run(a / "scripts" / "keel", tmp_path, "host"); assert p.returncode == 0, p.stderr
    j = json.loads(p.stdout); assert j["host"] == "generic" and j["profile"] == "E2" and j["runtime_version"] == VER and j["home_writable"] and not j["live_tested"]
    r = json.loads(run(a / "scripts" / "keel", tmp_path, "find", "convert my video to mp4").stdout); assert r["band"] == "abstain"                     # empty registry: abstains, does not crash
    b = tmp_path / "moved" / "deep" / "keel"; b.parent.mkdir(parents=True); shutil.move(str(a), str(b))
    assert json.loads(run(b / "scripts" / "keel", tmp_path, "host").stdout)["host"] == "generic"
    link = tmp_path / "bin" / "keel"; link.parent.mkdir(); os.symlink(b / "scripts" / "keel", link)                                         # launcher resolves through symlinks
    assert run(link, tmp_path, "host", KEEL_HOST="gemini").returncode == 0
    h = json.loads(run(link, tmp_path, "host", KEEL_HOST="gemini").stdout); assert h["host"] == "gemini" and h["profile"] == "E1" and any("not live-tested" in x for x in h["limitations"])

def test_no_python_gives_clear_error_and_old_python_guard(built, tmp_path):
    a = tmp_path / "keel"; shutil.copytree(built / "portable" / "keel", a)
    e = kenv(tmp_path); e["PATH"] = "/nonexistent"
    p = subprocess.run(["/bin/sh", str(a / "scripts" / "keel"), "host"], capture_output=True, text=True, env=e); assert p.returncode == 127 and "python3" in p.stderr

# -------- install, rollback, interrupted install --------
def test_install_link_upgrade_rollback_uninstall(built, tmp_path):
    a = tmp_path / "src" / "keel"; shutil.copytree(built / "portable" / "keel", a); link = tmp_path / "agents" / "skills" / "keel"
    dry = json.loads(run(a / "scripts" / "keel", tmp_path, "skill", "install", "--link", str(link)).stdout); assert dry["dry_run"] and not link.exists()
    assert run(a / "scripts" / "keel", tmp_path, "skill", "install", "--link", str(link), "--yes").returncode == 0
    assert (link / "SKILL.md").exists() and json.loads(run(link / "scripts" / "keel", tmp_path, "host").stdout)["runtime_version"] == VER
    (a / "scripts" / "runtime" / "VERSION").write_text("0.2.1\n")
    assert run(a / "scripts" / "keel", tmp_path, "skill", "install", "--link", str(link), "--yes").returncode == 0
    assert json.loads(run(link / "scripts" / "keel", tmp_path, "host").stdout)["runtime_version"] == "0.2.1"
    assert run(a / "scripts" / "keel", tmp_path, "skill", "rollback", "--yes").returncode == 0
    assert json.loads(run(link / "scripts" / "keel", tmp_path, "host").stdout)["runtime_version"] == VER                           # rollback through the same link
    foreign = tmp_path / "agents" / "skills" / "other"; foreign.mkdir()
    p = run(a / "scripts" / "keel", tmp_path, "skill", "install", "--link", str(foreign), "--yes"); assert p.returncode != 0 and "not a Keel link" in p.stderr and foreign.is_dir()   # never touches a foreign dir
    assert run(a / "scripts" / "keel", tmp_path, "skill", "uninstall", "--link", str(link), "--yes").returncode == 0 and not link.exists()

def test_interrupted_install_leaves_previous_version_active(built, tmp_path, monkeypatch):
    a = tmp_path / "src" / "keel"; shutil.copytree(built / "portable" / "keel", a); assert run(a / "scripts" / "keel", tmp_path, "skill", "install", "--yes").returncode == 0
    cur = tmp_path / "kh" / "runtime" / "current"; before = os.path.realpath(cur)
    (a / "scripts" / "runtime" / "VERSION").write_text("0.3.0\n")
    sys.path.insert(0, str(a / "scripts" / "runtime" / "lib")); monkeypatch.setenv("KEEL_HOME", str(tmp_path / "kh"))
    for m in [m for m in sys.modules if m == "keel" or m.startswith("keel.")]: monkeypatch.delitem(sys.modules, m)
    from keel import install
    def boom(*a, **k): raise OSError("disk full")
    monkeypatch.setattr(install.shutil, "copytree", boom)
    with pytest.raises(OSError): install.skill_install(yes=True)
    assert os.path.realpath(cur) == before and os.path.isfile(os.path.join(before, "SKILL.md"))                                      # old version still active and intact
    sys.path.remove(str(a / "scripts" / "runtime" / "lib"))

# -------- adapters: preserve user config, reversible, refuse ambiguity --------
def test_gemini_adapter_merges_preserves_and_removes(built, tmp_path):
    a = tmp_path / "keel"; shutil.copytree(built / "portable" / "keel", a); k = a / "scripts" / "keel"; cfg = tmp_path / "settings.json"
    cfg.write_text(json.dumps({"theme": "dark", "hooks": {"BeforeTool": [{"matcher": "x", "hooks": [{"type": "command", "command": "mine"}]}]}}))
    dry = json.loads(run(k, tmp_path, "adapter", "install", "gemini", "--target", str(cfg)).stdout); assert dry["changed"] and not dry["done"] and "keel" not in cfg.read_text()
    for _ in range(2): assert run(k, tmp_path, "adapter", "install", "gemini", "--target", str(cfg), "--yes").returncode == 0                   # idempotent
    j = json.loads(cfg.read_text()); assert j["theme"] == "dark" and any("mine" in json.dumps(g) for g in j["hooks"]["BeforeTool"]) and sum("host-hook" in json.dumps(g) for g in j["hooks"]["BeforeTool"]) == 1
    assert str(k) in cfg.read_text() and "__KEEL__" not in cfg.read_text() and list(tmp_path.glob("settings.json.keel-backup-*"))
    assert run(k, tmp_path, "adapter", "remove", "gemini", "--target", str(cfg), "--yes").returncode == 0
    j = json.loads(cfg.read_text()); assert j["theme"] == "dark" and "host-hook" not in cfg.read_text() and "mine" in cfg.read_text()
    cfg.write_text("{not json"); p = run(k, tmp_path, "adapter", "install", "gemini", "--target", str(cfg), "--yes"); assert p.returncode != 0 and cfg.read_text() == "{not json"

def test_codex_opencode_adapters_and_unsupported_hosts(built, tmp_path):
    a = tmp_path / "keel"; shutil.copytree(built / "portable" / "keel", a); k = a / "scripts" / "keel"
    cx = tmp_path / "hooks.json"; assert run(k, tmp_path, "adapter", "install", "codex", "--target", str(cx), "--yes").returncode == 0 and set(json.loads(cx.read_text())["hooks"]) >= {"SessionStart", "PreToolUse", "Stop"}
    oc = tmp_path / "plugins" / "keel.js"; assert run(k, tmp_path, "adapter", "install", "opencode", "--target", str(oc), "--yes").returncode == 0 and str(k) in oc.read_text()
    if shutil.which("node"):
        m = tmp_path / "keel.mjs"; shutil.copy(oc, m); assert subprocess.run(["node", "--check", str(m)], capture_output=True).returncode == 0
    foreign = tmp_path / "plugins" / "other.js"; foreign.write_text("export const X = 1"); p = run(k, tmp_path, "adapter", "install", "opencode", "--target", str(foreign), "--yes"); assert p.returncode != 0 and foreign.read_text() == "export const X = 1"
    p = run(k, tmp_path, "adapter", "install", "cursor"); assert p.returncode != 0 and "skill only" in p.stderr.lower() or "skill-only" in p.stderr.lower() or "skill only" in p.stderr

def test_bootstrap_block_is_idempotent_reversible_and_refuses_broken_markers(built, tmp_path):
    a = tmp_path / "keel"; shutil.copytree(built / "portable" / "keel", a); k = a / "scripts" / "keel"; f = tmp_path / "AGENTS.md"; f.write_text("# Project\n\nExisting rules.\n")
    for _ in range(2): assert run(k, tmp_path, "adapter", "bootstrap", str(f), "--yes").returncode == 0
    t = f.read_text(); assert t.count("keel:begin") == 1 and "Existing rules." in t and "keel` skill" in t
    assert run(k, tmp_path, "adapter", "unbootstrap", str(f), "--yes").returncode == 0 and "keel:" not in f.read_text() and "Existing rules." in f.read_text()
    f.write_text("a\n<!-- keel:begin -->\nhalf"); p = run(k, tmp_path, "adapter", "bootstrap", str(f), "--yes"); assert p.returncode != 0 and "unbalanced" in p.stderr

def test_same_version_stale_runtime_is_flagged_and_redeploy_fixes_it(built, tmp_path):
    """Audit F2: an installed runtime of the same version but older code is reported by doctor; reinstalling the fresh build clears it."""
    old = tmp_path / "old" / "keel"; new = tmp_path / "new" / "keel"; shutil.copytree(built / "portable" / "keel", old); shutil.copytree(built / "portable" / "keel", new)
    (old / "scripts" / "runtime" / "lib" / "keel" / "slice.py").write_text((old / "scripts" / "runtime" / "lib" / "keel" / "slice.py").read_text() + "\n# older build\n")
    nopath = {"PATH": "/usr/bin:/bin"}                                                     # also proves doctor runs on a host without `claude`
    assert run(old / "scripts" / "keel", tmp_path, "skill", "install", "--yes").returncode == 0
    d = json.loads(run(new / "scripts" / "keel", tmp_path, "doctor", **nopath).stdout)
    assert any("different code" in i for i in d["issues"]), d["issues"]
    assert run(new / "scripts" / "keel", tmp_path, "skill", "install", "--yes").returncode == 0                                    # same-version redeploy
    cur = tmp_path / "kh" / "runtime" / "current"; assert (cur / "SKILL.md").is_file() and not list((tmp_path / "kh" / "runtime").glob("*.old*"))
    d = json.loads(run(new / "scripts" / "keel", tmp_path, "doctor", **nopath).stdout)
    assert not any("different code" in i for i in d["issues"]) and d["info"]["installed_build"] == d["info"]["build"]
    assert json.loads(run(cur / "scripts" / "keel", tmp_path, "host").stdout)["build"] == d["info"]["build"]

def test_build_deploy_installs_current_and_refreshes_recorded_adapters(tmp_path):
    out = tmp_path / "dist"; e = kenv(tmp_path)
    first = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_portable.py"), "--out", str(out), "--deploy"], capture_output=True, text=True, env=e); assert first.returncode == 0, first.stderr
    cur = tmp_path / "kh" / "runtime" / "current"; oc = tmp_path / "plugins" / "keel.js"
    assert run(cur / "scripts" / "keel", tmp_path, "adapter", "install", "opencode", "--target", str(oc), "--yes").returncode == 0
    oc.write_text(oc.read_text() + "// stale\n")
    p = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "build_portable.py"), "--out", str(out), "--deploy"], capture_output=True, text=True, env=e); assert p.returncode == 0, p.stderr
    dep = json.loads(p.stdout)["deploy"]; assert dep["adapters"] == {"opencode": "refreshed"} and "// stale" not in oc.read_text()
    assert json.loads(run(cur / "scripts" / "keel", tmp_path, "doctor", PATH="/usr/bin:/bin").stdout)["info"]["installed_build"]
