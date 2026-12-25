#!/usr/bin/env python3
import json, os, sys, tempfile, subprocess
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "packs")); from exec_pack import ALL
res = []
for m in ALL:
    m = dict(m); m.setdefault("version", "1"); m.setdefault("first_party", True)
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f: json.dump(m, f); p = f.name
    r = subprocess.run([os.path.join(ROOT, "plugin", "bin", "keel"), "register", p], capture_output=True, text=True); os.unlink(p)
    res.append((m["id"], r.returncode, (r.stdout if r.returncode == 0 else r.stderr).strip().replace("\n", " ")[:100]))
for r in res: print(*r)
print("registered", sum(1 for r in res if r[1] == 0), "of", len(res))
