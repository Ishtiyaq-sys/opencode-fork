#!/usr/bin/env python3
"""Seed a Keel vault from the curated pack (research corpus -> ingest -> quarantine -> review -> approve). Reproducible; safe to re-run."""
import json, os, sys, glob
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
from keel import ingest, lifecycle, db, paths
REPOS = os.path.realpath(os.environ.get("KEEL_SOURCES") or os.path.join(ROOT, "..", "research", "repos"))
pack = json.load(open(os.path.join(ROOT, "packs", "core.json"))); done = []
LOCK = json.load(open(os.path.join(ROOT, "packs", "sources.lock.json")))["sources"]   # license per source repo comes from the pinned lock, not from the research corpus
disp = {k: dict(license=v["license"]) for k, v in LOCK.items()}
for s in pack["skills"]:
    src = os.path.join(REPOS, s["src"]); repo = s["src"].split("/")[0]
    lic = (disp.get(repo, {}).get("license") or "").replace("none", "") or None   # NOASSERTION/none -> unknown -> review refuses
    if lic in (None, "NOASSERTION"):
        lic = None
    ingest.ingest(src, license_hint=lic)
    c = db.connect(); rows = c.execute("select id,version,state from capabilities where src_path=?", (src,)).fetchall()
    if not rows: print("NOT FOUND", src); continue
    cid, ver, st = rows[0]["id"], rows[0]["version"], rows[0]["state"]
    if st in ("approved", "tested", "operational"): done.append((cid, "already")); continue
    try:
        lifecycle.quarantine(cid, ver); lifecycle.review(cid, ver, "seed-script")
        r = lifecycle.approve(cid, ver, native_name=s["name"], domains=s.get("domains"), provides=s.get("provides"), conflicts_with=s.get("conflicts"), triggers=s.get("triggers"), reviewer="seed-script", reason="curated pack core.json")
        done.append((cid, f"approved as {r['native_name']} flags={r['flags']} dropped={r['dropped_fields']} compaction_risk={r['compaction_risk']}"))
    except lifecycle.LifecycleError as e: done.append((cid, f"REFUSED: {e}"))
for ex in pack.get("excluded", []):
    c = db.connect()
    for r in c.execute("select id,version from capabilities where id like ?", (ex["id"] + "%",)): pass
for d in done: print(*d)
