#!/usr/bin/env python3
"""Generate docs/COVERAGE.md from registry state + curated gap list. Counts and states are read from the registry, not asserted."""
import json, os, sys, collections, datetime
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
from keel import db, rank
c = db.connect(); doms = json.load(open(os.path.join(ROOT, "packs", "coverage_domains.json")))
state = {r["id"]: r["state"] for r in c.execute("select id,state from capabilities join current using(id,version)")}
by_state = collections.Counter(r[0] for r in c.execute("select state from capabilities join current using(id,version)"))
rank_ = {"operational": 5, "tested": 4, "approved": 3}
def status(provs):
    st = [state.get(p, "missing") for p in provs]
    if any(s == "operational" for s in st): return "operational"
    if any(s == "tested" for s in st): return "tested"
    if any(s == "approved" for s in st): return "approved (untested)"
    return "none"
rows = []; counts = collections.Counter()
for d in doms:
    s = status(d["providers"]); disc = c.execute("select count(*) from cap_fts f join current u on u.id=f.id join capabilities cc on cc.id=u.id and cc.version=u.version where cap_fts match ? and cc.state='discovered' and cc.kind='skill'", (" OR ".join(f'"{w}"' for w in d["query"].split()),)).fetchone()[0]
    counts[s] += 1; rows.append((d, s, disc))
L = ["# Capability coverage matrix", "", f"Generated {datetime.datetime.now():%Y-%m-%d %H:%M} by `keel/scripts/coverage_report.py` from the registry. States are read from the database, never asserted by hand.", "",
     "**Definitions.** *operational*: executed end to end on this machine against fixtures, with its output checked by an independent validator (evidence file recorded); *tested*: executed with checked output (or, for skills, delivered completely in a real Claude Code session); *approved (untested)*: reviewed and installable, no execution evidence; *discovered*: indexed instruction-only candidate, **not reviewed, not installable**; *blocked*: refused by review. Fixture success is not production reliability, and instruction-only skills are not integrations.", "",
     f"Registry: {sum(by_state.values()):,} capability versions. By state: " + ", ".join(f"{k} {v:,}" for k, v in sorted(by_state.items(), key=lambda x: -x[1])) + ".", "",
     "Domain status: " + ", ".join(f"{k}: {v}" for k, v in counts.most_common()) + f" (of {len(rows)} domains).", "",
     "| Domain | Status | Providers (state) | Discovered candidates* | Gaps / limits |", "|---|---|---|---|---|"]
for d, s, disc in rows:
    prov = ", ".join(f"`{p}` ({state.get(p, 'unregistered')})" for p in d["providers"]) or "—"
    gaps = "; ".join(f"**{g['kind']}**: {g['text']}" for g in d["gaps"]) or "—"
    L.append(f"| {d['domain']} | {s} | {prov} | {disc:,} | {gaps} |")
L += ["", "\\* keyword-matched instruction skills in the registry that are `discovered` only (noisy upper bound).", "",
      "## Executable capabilities (first-party)", "", "| id | kind | state |", "|---|---|---|"]
for r in c.execute("select id,kind,state from capabilities join current using(id,version) where kind!='skill' order by kind,id"): L.append(f"| `{r['id']}` | {r['kind']} | {r['state']} |")
L += ["", "## Skills in the registry (by state)", "", "| id | state | license |", "|---|---|---|"]
for r in c.execute("select id,state,license from capabilities join current using(id,version) where kind='skill' and state in ('approved','tested','operational') order by id"): L.append(f"| `{r['id']}` | {r['state']} | {r['license']} |")
open(os.path.join(ROOT, "..", "docs", "COVERAGE.md"), "w").write("\n".join(L) + "\n"); print("\n".join(L[:12]))
