#!/usr/bin/env python3
"""Run real-execution verification for registered first-party capabilities and promote them with evidence. Idempotent."""
import json, os, sys, tempfile, time
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "e2e")); sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
import verify
from keel import db, lifecycle, paths
res = verify.run_all(tempfile.mkdtemp(prefix="keel-verify-"))
ed = paths.sub("evidence", "coverage"); c = db.connect(); summary = []
for cid, r in sorted(res.items()):
    ref = os.path.join(ed, cid.replace("/", "__") + ".json"); json.dump(dict(id=cid, at=time.strftime("%Y-%m-%dT%H:%M:%S%z"), **r), open(ref, "w"), indent=1, default=str)
    row = c.execute("select version,state from current cu join capabilities c using(id,version) where id=?", (cid,)).fetchone()
    if not row: summary.append((cid, "NOT REGISTERED")); continue
    if not r["ok"]: summary.append((cid, f"FAILED verification; stays {row['state']}")); continue
    try:
        if row["state"] == "approved": lifecycle.promote(cid, row["version"], "tested", ref); row = c.execute("select state from capabilities where id=? and version=?", (cid, row["version"])).fetchone()
        if r["stage"] == "operational" and row["state"] == "tested": lifecycle.promote(cid, None if False else c.execute("select version from current where id=?", (cid,)).fetchone()[0], "operational", ref)
        summary.append((cid, c.execute("select state from capabilities c join current u using(id,version) where id=?", (cid,)).fetchone()[0]))
    except lifecycle.LifecycleError as e: summary.append((cid, f"promotion refused: {e}"))
for s in summary: print(*s)
bad = [s for s in summary if "FAILED" in s[1] or "refused" in s[1] or "NOT" in s[1]]; sys.exit(1 if bad else 0)
