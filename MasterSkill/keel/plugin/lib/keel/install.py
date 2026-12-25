"""Environment-aware installer pieces: skill/runtime install with atomic swap and rollback, host adapter install/remove, instruction bootstrap.
Every mutation is dry-run unless `yes=True`; edits to files we do not own are marker-based, backed up, parse-checked before replace, and reversible."""
import os, json, shutil, time, re, sys, hashlib, stat
from . import paths, host

BEGIN, END = "<!-- keel:begin -->", "<!-- keel:end -->"
class InstallError(Exception): pass

def skill_root():
    """Root of the portable skill this runtime lives in (SKILL.md two levels above scripts/runtime), or None when running from a plugin/source tree."""
    r = os.path.realpath(os.path.join(host._root(), "..", ".."))
    return r if os.path.isfile(os.path.join(r, "SKILL.md")) and os.path.isfile(os.path.join(r, "scripts", "keel")) else None
def rt_dir(): return os.path.join(paths.home(), "runtime")
def launcher_for(root): return os.path.join(root, "scripts", "keel")
def stable_launcher():
    """The path hooks and timers should call: the `current` link survives upgrades and rollbacks; a realpath into a version directory or a plugin cache does not. None when the runtime is not installed."""
    l = os.path.join(rt_dir(), "current", "scripts", "keel"); return l if os.path.exists(l) else None
def _jload(p, d):
    try: return json.load(open(p))
    except (OSError, ValueError): return d
def _history(): return _jload(os.path.join(rt_dir(), "history.json"), [])
def _adapters_path(): return os.path.join(paths.home(), "adapters.json")
def _record_adapter(name, target, cmd, remove=False):
    d = _jload(_adapters_path(), {})
    if remove: d.pop(name, None)
    else: d[name] = dict(target=target, command=cmd, at=int(time.time()))
    try: _atomic_write(_adapters_path(), json.dumps(d, indent=1) + "\n")
    except OSError: pass
def adapters(): return _jload(_adapters_path(), {})

def _swap_link(link, target):
    tmp = f"{link}.tmp{os.getpid()}"
    try: os.unlink(tmp)
    except FileNotFoundError: pass
    os.symlink(target, tmp); os.replace(tmp, link)                       # atomic on POSIX

def skill_install(link=None, yes=False):
    src = skill_root()
    if not src: raise InstallError("not running from a built portable skill (use dist/portable/keel/scripts/keel skill install)")
    ver = host.runtime_version(); dest = os.path.join(rt_dir(), ver); cur = os.path.join(rt_dir(), "current")
    plan = dict(version=ver, copy_to=dest, current_symlink=cur, link=link, previous=os.path.realpath(cur) if os.path.islink(cur) else None)
    if link:
        if os.path.lexists(link) and not (os.path.islink(link) and os.path.realpath(link) in (os.path.realpath(cur), os.path.realpath(dest))):
            raise InstallError(f"{link} exists and is not a Keel link; refusing to touch it")
    if not yes: return dict(dry_run=True, **plan)
    os.makedirs(rt_dir(), exist_ok=True); tmp = dest + f".tmp{os.getpid()}"
    shutil.rmtree(tmp, ignore_errors=True)
    shutil.copytree(src, tmp, ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".pytest_cache"))
    old = None
    if os.path.exists(dest): old = dest + f".old{os.getpid()}"; os.rename(dest, old)   # same-version redeploy: `current` dangles only between two renames, not for a whole rmtree
    os.rename(tmp, dest)                                                 # staged then renamed: a crash leaves the old `current` untouched (U-21)
    if old: shutil.rmtree(old, ignore_errors=True)
    _atomic_write(os.path.join(rt_dir(), "history.json"), json.dumps([v for v in _history() if v != ver] + [ver]) + "\n")
    _swap_link(cur, dest)
    if link:
        os.makedirs(os.path.dirname(link), exist_ok=True); _swap_link(link, cur)
    return dict(done=True, **plan)

def skill_rollback(yes=False):
    """Step back through the install history (repeatable); versions that were removed are skipped."""
    cur = os.path.join(rt_dir(), "current"); here = os.path.basename(os.path.realpath(cur)) if os.path.islink(cur) else None
    hist = [v for v in _history() if os.path.isdir(os.path.join(rt_dir(), v))]
    if here not in hist or hist.index(here) == 0: raise InstallError("no previous version to roll back to")
    target = os.path.join(rt_dir(), hist[hist.index(here) - 1])
    if yes: _swap_link(cur, target)
    return dict(rollback_to=target, from_version=here, done=bool(yes))

def skill_uninstall(link=None, purge=False, yes=False):
    acts = []; reg = adapters()
    if link and os.path.islink(link): acts.append(f"remove link {link}")
    if purge and os.path.isdir(rt_dir()):
        acts.append(f"remove {rt_dir()} (keeps keel.db, memory, vault)")
        acts += [f"remove the {n} adapter entries from {v['target']} (they would call a runtime that no longer exists)" for n, v in reg.items()]
    elif reg: acts.append(f"NOTE adapters remain installed ({', '.join(reg)}); remove them with `keel adapter remove NAME --yes`")
    if yes:
        if link and os.path.islink(link): os.unlink(link)
        if purge:
            for n, v in reg.items():
                try: adapter_remove(n, v["target"], yes=True)
                except (InstallError, OSError, ValueError): pass
            shutil.rmtree(rt_dir(), ignore_errors=True)
    return dict(actions=acts, done=bool(yes))

# ---------------- host adapters ----------------
def _asset(*p): return os.path.join(skill_root() or os.path.join(host._root(), "..", "..", "..", "skill"), "adapters", *p)
DEFAULT_TARGETS = {"gemini": "~/.gemini/settings.json", "codex": "~/.codex/hooks.json", "opencode": "~/.config/opencode/plugins/keel.js"}
def _keel_cmd(launcher):
    """Hooks call the stable `current` launcher when installed; otherwise the given/this copy, which breaks if that copy moves (the result says so)."""
    return launcher or stable_launcher() or (launcher_for(skill_root()) if skill_root() else os.path.realpath(os.path.join(host._root(), "bin", "keel")))

def _is_keel_entry(e): return "host-hook" in json.dumps(e)
def adapter_install(name, target=None, launcher=None, yes=False):
    if name not in DEFAULT_TARGETS: raise InstallError(f"no adapter for '{name}' (shipped: {', '.join(DEFAULT_TARGETS)}). Cursor and generic hosts use the skill only; see references/host-{name}.md")
    target = os.path.expanduser(target or DEFAULT_TARGETS[name]); kcmd = _keel_cmd(launcher)
    if name == "opencode":
        new = open(_asset("opencode", "keel.js")).read().replace("__KEEL__", kcmd); old = open(target).read() if os.path.exists(target) else None
        if old is not None and "KeelPlugin" not in old: raise InstallError(f"{target} exists and is not the Keel plugin; refusing to overwrite")
        res = dict(target=target, action="write plugin file", changed=old != new, live_tested=False, command=kcmd, stable=kcmd == stable_launcher())
        if yes and old != new:
            os.makedirs(os.path.dirname(target), exist_ok=True)
            if old is not None: shutil.copy2(target, target + f".keel-backup-{int(time.time())}")
            _atomic_write(target, new, default_mode=0o644)
        if yes: _record_adapter(name, target, kcmd)
        return dict(res, done=bool(yes), **({} if res["stable"] else dict(warning="not using the installed `current` launcher: run `keel skill install --yes` first, or this hook breaks when this copy moves")))
    frag = json.loads(open(_asset(name, "hooks.json")).read().replace("__KEEL__", kcmd.replace("\\", "\\\\")))
    cur = {}
    if os.path.exists(target):
        try: cur = json.load(open(target))
        except ValueError: raise InstallError(f"{target} is not valid JSON; fix or move it first (refusing to rewrite)")
    merged = json.loads(json.dumps(cur)); hooks = merged.setdefault("hooks", {})
    for ev, groups in frag["hooks"].items():
        keep = [g for g in hooks.get(ev, []) if not _is_keel_entry(g)]; hooks[ev] = keep + groups
    changed = merged != cur; res = dict(target=target, action="merge hooks (keel entries replaced, others untouched)", events=list(frag["hooks"]), changed=changed, live_tested=False, command=kcmd, stable=kcmd == stable_launcher())
    if yes and changed:
        json.loads(json.dumps(merged))                                    # serialisable
        if os.path.exists(target): shutil.copy2(target, target + f".keel-backup-{int(time.time())}")
        os.makedirs(os.path.dirname(target), exist_ok=True); _atomic_write(target, json.dumps(merged, indent=2) + "\n", default_mode=0o600)
        json.load(open(target))                                           # re-parse what we wrote
    if yes: _record_adapter(name, target, kcmd)
    return dict(res, done=bool(yes), **({} if res["stable"] else dict(warning="not using the installed `current` launcher: run `keel skill install --yes` first, or this hook breaks when this copy moves")))

def adapter_remove(name, target=None, yes=False):
    target = os.path.expanduser(target or DEFAULT_TARGETS[name])
    if not os.path.exists(target):
        if yes: _record_adapter(name, target, "", remove=True)
        return dict(target=target, changed=False, done=bool(yes))
    if name == "opencode":
        if "KeelPlugin" not in open(target).read(): raise InstallError(f"{target} is not the Keel plugin")
        if yes: os.unlink(target); _record_adapter(name, target, "", remove=True)
        return dict(target=target, changed=True, done=bool(yes))
    cur = json.load(open(target)); merged = json.loads(json.dumps(cur)); hooks = merged.get("hooks", {})
    for ev in list(hooks):
        hooks[ev] = [g for g in hooks[ev] if not _is_keel_entry(g)]
        if not hooks[ev]: del hooks[ev]
    if not hooks: merged.pop("hooks", None)
    changed = merged != cur
    if yes and changed: shutil.copy2(target, target + f".keel-backup-{int(time.time())}"); _atomic_write(target, json.dumps(merged, indent=2) + "\n")
    if yes: _record_adapter(name, target, "", remove=True)
    return dict(target=target, changed=changed, done=bool(yes))

def bootstrap(file, remove=False, yes=False):
    """Add/remove a short instruction block (between markers) to AGENTS.md / GEMINI.md / CLAUDE.md so default behaviour applies in hosts with no hook."""
    file = os.path.expanduser(file); block = BEGIN + "\n" + open(_asset("bootstrap.md")).read().strip() + "\n" + END
    old = open(file).read() if os.path.exists(file) else ""
    if (BEGIN in old) != (END in old): raise InstallError(f"{file} has unbalanced keel markers; fix by hand")
    if BEGIN in old: new = re.sub(re.escape(BEGIN) + ".*?" + re.escape(END), "" if remove else block, old, flags=re.S)
    else: new = old if remove else (old.rstrip("\n") + ("\n\n" if old.strip() else "") + block + "\n")
    new = re.sub(r"\n{3,}", "\n\n", new)
    if yes and new != old:
        if os.path.exists(file): shutil.copy2(file, file + f".keel-backup-{int(time.time())}")
        _atomic_write(file, new, default_mode=0o644)
    return dict(file=file, changed=new != old, removed=remove, done=bool(yes))

def _atomic_write(path, text, default_mode=0o644):
    """Write via a temp file in the same directory and replace. An existing file keeps its permission bits (a 0600 settings file stays 0600); new files get `default_mode`."""
    try: mode = os.stat(path).st_mode & 0o7777
    except FileNotFoundError: mode = default_mode
    tmp = f"{path}.keel-tmp{os.getpid()}"; fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    try:
        with os.fdopen(fd, "w") as f: f.write(text)
        os.chmod(tmp, mode); os.replace(tmp, path)
    except BaseException:
        try: os.unlink(tmp)
        except OSError: pass
        raise
