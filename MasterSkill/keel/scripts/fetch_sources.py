#!/usr/bin/env python3
"""Fetch the pinned sources for the curated pack (shallow, blobless, sparse where the lock says so) into $KEEL_SOURCES (default $KEEL_HOME/sources).
Idempotent: an existing checkout at the pinned commit is left alone; a different commit is refused (never overwrites local changes)."""
import json, os, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
lock = json.load(open(os.path.join(ROOT, "packs", "sources.lock.json")))["sources"]
dest = os.path.realpath(os.environ.get("KEEL_SOURCES") or os.path.join(os.environ.get("KEEL_HOME") or os.path.expanduser("~/.local/share/keel"), "sources")); os.makedirs(dest, exist_ok=True)
env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_LFS_SKIP_SMUDGE": "1"}
def git(*a, cwd=None): return subprocess.run(["git", *a], capture_output=True, text=True, cwd=cwd, env=env, timeout=300)
def fetch(item):
    """One source: what to print, and whether it is as pinned."""
    name, s = item; d = os.path.join(dest, name)
    if os.path.isdir(os.path.join(d, ".git")):
        head = git("rev-parse", "HEAD", cwd=d).stdout.strip(); dirty = git("status", "--porcelain", cwd=d).stdout.strip()
        return f"{name}: present @{head[:8]}" + (" (LOCAL CHANGES, left untouched)" if dirty else "") + ("" if head == s["rev"] else f" != pinned {s['rev'][:8]}"), head == s["rev"]
    # Made beside its place and renamed when whole: a download that was cut off is no source.
    part = d + ".partial"; shutil.rmtree(part, ignore_errors=True); os.makedirs(part)
    steps = [("init", "-q"), ("remote", "add", "origin", s["url"])] + ([("sparse-checkout", "set", "--cone", *s["sparse"])] if s.get("sparse") else [])
    steps += [("fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", s["rev"]), ("checkout", "-q", "--detach", s["rev"])]
    for step in steps:
        try: r = git(*step, cwd=part)
        except subprocess.TimeoutExpired: return f"{name}: git {step[0]} took too long", False
        if r.returncode: return f"{name}: git {step[0]} FAILED: {r.stderr[-200:]}", False
    os.rename(part, d)
    return f"{name}: fetched @{s['rev'][:8]} ({s['license']})", True
bad = 0
with ThreadPoolExecutor(6) as pool:
    for line, ok in pool.map(fetch, lock.items()):
        print(line, flush=True); bad += not ok
sys.exit(1 if bad else 0)
