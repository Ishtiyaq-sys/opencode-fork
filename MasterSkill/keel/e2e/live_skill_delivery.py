#!/usr/bin/env python3
"""For each approved skill: install, invoke in a REAL Claude Code session (isolated dev profile), then require ledger delivered_complete=true
(approved body found in the session transcript). Promotes approved skills to 'tested' with that evidence. Costs ~US$0.003/skill (haiku)."""
import json, os, subprocess, sys, time
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
from keel import db, lifecycle, paths, materialize
c = db.connect(); res = []
skills = c.execute("select c.id,c.name,c.version from capabilities c join current u using(id,version) where kind='skill' and state in ('approved','tested') order by id").fetchall()
skills = [s for s in skills if not sys.argv[1:] or s["id"] in sys.argv[1:]]
for s in skills:
    materialize.gc(); materialize.use(s["id"], "pre")
    t0 = time.time()
    p = subprocess.run([os.path.join(ROOT, "dev", "claude.sh"), f"Invoke the skill named '{s['name']}' with the Skill tool and then reply with exactly one line: the title or first heading of the instructions you received.", "--allowedTools", "Skill"], capture_output=True, text=True)
    try: j = json.loads(p.stdout); sid = j["session_id"]; answer = j["result"].strip()[:120]
    except Exception: res.append((s["id"], False, "no result")); continue
    time.sleep(1)
    row = c.execute("select detail from ledger where session=? and event='skill_delivery' and cap_id=? order by id desc limit 1", (sid, s["id"])).fetchone()
    inv = c.execute("select count(*) from ledger where session=? and event='skill_invoke' and cap_id=?", (sid, s["id"])).fetchone()[0]
    ok = bool(row) and json.loads(row[0]).get("delivered_complete") is True and inv >= 1
    ev = os.path.join(paths.sub("evidence", "coverage"), "live_" + s["id"].replace("/", "__") + ".json")
    json.dump(dict(id=s["id"], session=sid, invoked=inv, delivery=row and json.loads(row[0]), model_answer=answer, seconds=round(time.time() - t0, 1)), open(ev, "w"), indent=1)
    if ok and c.execute("select state from capabilities where id=? and version=?", (s["id"], s["version"])).fetchone()[0] == "approved":
        lifecycle.promote(s["id"], s["version"], "tested", ev)
    res.append((s["id"], ok, answer))
for r in res: print(("OK  " if r[1] else "FAIL"), r[0], "|", r[2])
materialize.gc()
