#!/usr/bin/env python3
"""Assemble the distributable artifacts from the single source tree. Deterministic; contains no absolute paths, no user data, no caches.
  dist/portable/keel/            the standalone Agent Skills package (copy this directory into any host's skills directory)
  dist/keel-skill-<ver>.zip      the same, zipped
  dist/keel-<ver>.tar.gz         full source distribution (single copy of the runtime; install.sh builds the skill from it) + installers + tool setup + docs + tests
usage: python3 scripts/build_portable.py [--out DIR] [--deploy]
  --deploy  also install the fresh build as ~/.local/share/keel/runtime/current (atomic swap) and refresh the host adapters recorded there,
            so OpenCode/Codex/Gemini never keep running a stale copy of the same version (audit F2)."""
import os, sys, shutil, zipfile, tarfile, json, re, stat, hashlib
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), "..")); sys.path.insert(0, os.path.join(ROOT, "scripts"))
import build_master
OUT = os.path.realpath(sys.argv[sys.argv.index("--out") + 1]) if "--out" in sys.argv else os.path.join(ROOT, "dist")
VER = open(os.path.join(ROOT, "VERSION")).read().strip()
IGN = shutil.ignore_patterns("__pycache__", "*.pyc", ".pytest_cache", ".DS_Store", ".claude", ".cc-writes", ".venv")
LAUNCHER = '''#!/bin/sh
# Keel launcher. Resolves its own location (also through symlinks); needs python3 >= 3.10.
self=$0
[ -L "$self" ] && self=$(readlink -f "$self" 2>/dev/null || echo "$self")
d=$(cd "$(dirname "$self")" && pwd -P)
for py in python3 python; do
  command -v "$py" >/dev/null 2>&1 && exec "$py" "$d/runtime/bin/keel" "$@"
done
echo "keel: python3 (>= 3.10) not found" >&2; exit 127
'''

def build_skill(dst):
    shutil.rmtree(dst, ignore_errors=True); os.makedirs(dst)
    build_master.render(dst); rt = os.path.join(dst, "scripts", "runtime"); os.makedirs(rt)
    P = os.path.join(ROOT, "plugin")
    shutil.copytree(os.path.join(P, "lib"), os.path.join(rt, "lib"), ignore=IGN); shutil.copytree(os.path.join(P, "data"), os.path.join(rt, "data"))
    shutil.copytree(os.path.join(P, "kernel"), os.path.join(rt, "kernel")); os.makedirs(os.path.join(rt, "bin"))
    for b in ("keel", "keel-hook"): shutil.copy2(os.path.join(P, "bin", b), os.path.join(rt, "bin", b))
    shutil.copy2(os.path.join(ROOT, "VERSION"), os.path.join(rt, "VERSION"))
    open(os.path.join(dst, "scripts", "keel"), "w").write(LAUNCHER); os.chmod(os.path.join(dst, "scripts", "keel"), 0o755)
    shutil.copytree(os.path.join(ROOT, "skill", "adapters"), os.path.join(dst, "adapters"))
    for f in ("LICENSE", "NOTICE.md"): shutil.copy2(os.path.join(ROOT, f), os.path.join(dst, f))
    for b in ("keel", "keel-hook"): os.chmod(os.path.join(rt, "bin", b), 0o755)

def zip_dir(src, zpath, arc_root):
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for dp, dn, fs in sorted(os.walk(src)):
            dn.sort()
            for f in sorted(fs):
                p = os.path.join(dp, f); zi = zipfile.ZipInfo(os.path.join(arc_root, os.path.relpath(p, src)), date_time=(2026, 1, 1, 0, 0, 0)); zi.external_attr = (os.stat(p).st_mode & 0o7777) << 16; zi.compress_type = zipfile.ZIP_DEFLATED
                z.writestr(zi, open(p, "rb").read())

def main():
    sk = os.path.join(OUT, "portable", "keel"); build_skill(sk)
    z = os.path.join(OUT, f"keel-skill-{VER}.zip"); os.makedirs(OUT, exist_ok=True); zip_dir(sk, z, "keel")
    full = os.path.join(OUT, f"keel-{VER}.tar.gz"); base = f"keel-{VER}"
    stage = os.path.join(OUT, ".stage", base); shutil.rmtree(os.path.join(OUT, ".stage"), ignore_errors=True); os.makedirs(stage)
    for f in ("setup.sh", "uninstall.sh", "install_plugin.sh", "LICENSE", "NOTICE.md", "README.md", "VERSION"):
        if os.path.exists(os.path.join(ROOT, f)): shutil.copy2(os.path.join(ROOT, f), stage)
    shutil.copy2(os.path.join(ROOT, "scripts", "install.sh"), stage); os.chmod(os.path.join(stage, "install.sh"), 0o755)
    shutil.copytree(os.path.join(ROOT, "scripts"), os.path.join(stage, "scripts"), ignore=IGN)
    for d in ("packs", "bench", "docs", "skill"):
        if os.path.isdir(os.path.join(ROOT, d)): shutil.copytree(os.path.join(ROOT, d), os.path.join(stage, d), ignore=IGN, dirs_exist_ok=True)
    shutil.copytree(os.path.join(ROOT, "plugin"), os.path.join(stage, "plugin"), ignore=IGN); shutil.copytree(os.path.join(ROOT, "tests"), os.path.join(stage, "tests"), ignore=IGN)
    with tarfile.open(full, "w:gz") as t: t.add(stage, arcname=base, filter=lambda ti: (setattr(ti, "uid", 0), setattr(ti, "gid", 0), setattr(ti, "uname", ""), setattr(ti, "gname", ""), setattr(ti, "mtime", 1767225600), ti)[-1])
    shutil.rmtree(os.path.join(OUT, ".stage"), ignore_errors=True)
    for f in (z, full): open(f + ".sha256", "w").write(hashlib.sha256(open(f, "rb").read()).hexdigest() + "  " + os.path.basename(f) + "\n")
    res = dict(version=VER, skill_dir=sk, skill_zip=z, full_tar=full, skill_files=sum(len(f) for _, _, f in os.walk(sk)))
    if "--deploy" in sys.argv: res["deploy"] = deploy(sk)
    print(json.dumps(res))

def deploy(sk):
    import subprocess
    k = os.path.join(sk, "scripts", "keel"); run = lambda *a: subprocess.run([k, *a], capture_output=True, text=True)
    r = run("skill", "install", "--yes")
    if r.returncode: sys.exit(f"deploy failed: {r.stderr.strip() or r.stdout.strip()}")
    st = json.loads(run("skill", "status").stdout or "{}"); cur = os.path.join(os.path.dirname(st.get("current") or ""), "current", "scripts", "keel")
    out = dict(runtime=st.get("current"), adapters={})
    for name, rec in (st.get("adapters") or {}).items():         # adapters copied into host config (OpenCode's keel.js) only change when reinstalled
        a = subprocess.run([cur, "adapter", "install", name, "--target", rec["target"], "--yes"], capture_output=True, text=True)
        out["adapters"][name] = "refreshed" if a.returncode == 0 else f"failed: {(a.stderr or a.stdout).strip()[:200]}"
    return out

if __name__ == "__main__": main()
