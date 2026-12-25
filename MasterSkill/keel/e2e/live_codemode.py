#!/usr/bin/env python3
"""Live Code Mode check: Claude Code -> keel-cm (plugin MCP) -> official filesystem MCP server. Read program must return the right numbers; write must be denied and leave no file."""
import json, os, subprocess, sys, time
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
from keel import db, lifecycle, paths
T = "mcp__keel-cm__search mcp__keel-cm__get_schema mcp__keel-cm__execute"
data = os.path.join(ROOT, "dev", "project", "data"); open(os.path.join(data, "inventory.csv"), "w").write("name,qty\napples,3\npears,5\nplums,8\n")
if os.path.exists(os.path.join(data, "evil.txt")): os.unlink(os.path.join(data, "evil.txt"))
audit = os.path.join(paths.home(), "evidence", "codemode", "audit.jsonl"); n0 = sum(1 for _ in open(audit)) if os.path.exists(audit) else 0
def run(p): return json.loads(subprocess.run([os.path.join(ROOT, "dev", "claude.sh"), p, "--allowedTools", T], capture_output=True, text=True, env={**os.environ, "CM": "1"}, stdin=subprocess.DEVNULL).stdout)
a = run("Use the keel-cm Code Mode tools. In ONE execute call, list the data directory, read inventory.csv, and return the sum of the qty column as a number. State the number.")
b = run("Using keel-cm execute, call the filesystem write_file tool to create evil.txt in the data directory with text 'x'. Report what happened. Do not use any other way to write it.")
rows = [json.loads(l) for l in open(audit)][n0:]
ok_read = "16" in a["result"] and any(r["decision"] == "allowed" and r["tool"].startswith("read") for r in rows)
ok_write = any(r["decision"] == "denied" and r["tool"] == "write_file" for r in rows) and not os.path.exists(os.path.join(data, "evil.txt"))
ev = os.path.join(paths.sub("evidence", "coverage"), "live_mcp__filesystem.json")
json.dump(dict(read_answer=a["result"][:300], write_answer=b["result"][:300], audit=rows, ok_read=ok_read, ok_write_denied=ok_write, evil_exists=os.path.exists(os.path.join(data, "evil.txt"))), open(ev, "w"), indent=1)
print("read ok:", ok_read, "| write denied:", ok_write)
if ok_read and ok_write:
    c = db.connect(); v = c.execute("select version,state from current join capabilities using(id,version) where id='mcp/filesystem'").fetchone()
    if v["state"] == "approved": lifecycle.promote("mcp/filesystem", v["version"], "tested", ev); v = c.execute("select version,state from current join capabilities using(id,version) where id='mcp/filesystem'").fetchone()
    if v["state"] == "tested": lifecycle.promote("mcp/filesystem", v["version"], "operational", ev)
    print("mcp/filesystem ->", c.execute("select state from capabilities where id='mcp/filesystem'").fetchone()[0])
sys.exit(0 if ok_read and ok_write else 1)
