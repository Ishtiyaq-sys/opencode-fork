#!/usr/bin/env python3
"""Ingest every acquired research repo into the registry as 'discovered' (metadata, hashes, scan findings; nothing activated).
Repos marked blocked_runtime in SOURCE_DISPOSITION have their capabilities set to 'blocked' with the recorded reason."""
import json, os, sys, time
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
from keel import ingest, db
R = os.path.realpath(os.path.join(ROOT, "..", "research")); disp = {d["repo"].replace("/", "__"): d for d in json.load(open(os.path.join(R, "SOURCE_DISPOSITION.json")))}
tot = dict(seen=0, new=0, unchanged=0, parse_failed=0, duplicates=0, errors=0); t0 = time.time()
for repo in sorted(os.listdir(os.path.join(R, "repos"))):
    p = os.path.join(R, "repos", repo)
    if repo.endswith(".partial") or not os.path.isdir(p): continue
    d = disp.get(repo, {}); lic = d.get("license") if d.get("license_state") == "spdx" else None
    s = ingest.ingest(p, repo_hint=d.get("repo") and f"https://github.com/{d['repo']}.git", license_hint=lic)
    for k in ("seen", "new", "unchanged", "parse_failed", "duplicates"): tot[k] += s[k]
    tot["errors"] += len(s["errors"])
    if d.get("final_disposition") == "blocked_runtime":
        c = db.connect()
        with db.tx(c): c.execute("update capabilities set state='blocked', notes=notes||? where src_path like ? and state='discovered'", (f" blocked_source:{d.get('review_notes','')[:120]}", p + "%"))
    if s["new"]: print(f"{repo:55} seen={s['seen']:5} new={s['new']:5} dup={s['duplicates']:4} bad={s['parse_failed']}", flush=True)
print("TOTAL", tot, f"{time.time()-t0:.0f}s")
