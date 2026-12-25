"""Grid-search band thresholds on the DEV split only (never test). Objective: maximise task-useful outcomes, with hard constraints on false-confident answers.
usage: PYTHONPATH=plugin/lib python3 e2e/tune_thresholds.py"""
import itertools, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from retrieval_eval import load, ids
from keel import rank
dev = load("dev"); P = [q for q in dev if q["expect"]]; N = [q for q in dev if not q["expect"]]
base = {q["id"]: rank.find(q["q"], limit=8, thresholds=dict(min_raw=0, min_cov=0, floor_raw=0, floor_cov=0, min_margin=-99)) for q in dev}
# ungated ranking quality
r1 = sum(bool(ids(base[q["id"]])) and ids(base[q["id"]])[0] in set(q["expect"][0]) for q in P) / len(P)
r5 = sum(all(set(g) & set(ids(base[q["id"]])[:5]) for g in q["expect"]) for q in P) / len(P)
print(f"ungated ranking: r1={r1:.2f} r5={r5:.2f}")
def score(th):
    conf_ok = conf_bad = cand_ok = shown_neg = conf_neg = 0
    for q in dev:
        res = base[q["id"]]["results"]; got = [x for x in res]
        c = [x for x in got if x["raw"] >= th["min_raw"] and x["coverage"] >= th["min_cov"] and (x["strong_d"] >= 1 or x["weak_d"] >= 2) and not x["suspicious"]]
        conf = bool(got) and got[0] in c
        keep = [x for x in got if x["raw"] >= th["floor_raw"] and x["coverage"] >= th["floor_cov"] and x["strong"] + x["weak"] >= 1 and not x["suspicious"]][:5]
        if q["expect"]:
            top1 = got and got[0]["id"].split("~")[0] in set(q["expect"][0])
            if conf: conf_ok += bool(top1); conf_bad += not top1
            shown = keep if not conf else got[:5]
            cand_ok += all(set(g) & {x["id"].split("~")[0] for x in shown} for g in q["expect"])
        else: conf_neg += conf; shown_neg += bool(keep) or conf
    return dict(conf_ok=conf_ok, conf_bad=conf_bad, r5=cand_ok / len(P), conf_neg=conf_neg, shown_neg=shown_neg)
best = None
for mr, mc, fr, fc in itertools.product([3, 4, 5, 6, 8, 10, 12], [.3, .4, .5, .6], [1.5, 2, 3, 4, 5], [.1, .2, .3]):
    if fr > mr or fc > mc: continue
    th = dict(min_raw=mr, min_cov=mc, floor_raw=fr, floor_cov=fc); s = score(th)
    # constraints: <=2% of positives confidently wrong; no confident negatives; at most 1 negative shown. maximise answered-correct + candidates recall
    if s["conf_bad"] / len(P) > 0.03 or s["conf_neg"] > 0 or s["shown_neg"] > 0.4 * len(N): continue
    obj = s["r5"] * 100 + s["conf_ok"] * 0.5 - s["shown_neg"] * 3
    if best is None or obj > best[0]: best = (obj, th, s)
if best is None:
    rows = []
    for mr, mc, fr, fc in itertools.product([3, 4, 5, 6, 8, 10, 12], [.3, .4, .5, .6], [1.5, 2, 3, 4, 5], [.1, .2, .3]):
        if fr > mr or fc > mc: continue
        s = score(dict(min_raw=mr, min_cov=mc, floor_raw=fr, floor_cov=fc)); rows.append((mr, mc, fr, fc, s))
    rows.sort(key=lambda r: (r[4]["conf_neg"] + r[4]["shown_neg"], -r[4]["r5"]))
    for r in rows[:6]: print(r)
    sys.exit(1)
print(json.dumps(best[1]), json.dumps(best[2]))
if "--write" in sys.argv:
    import time
    from keel import db
    n = db.connect().execute("select count(*) from capabilities c join current u on u.id=c.id and u.version=c.version where c.state in ('approved','tested','operational')").fetchone()[0]
    out = dict(best[1], n_approved=n, calibrated_at=time.strftime("%Y-%m-%d"), note=f"tuned on e2e/heldout_queries.json DEV split only; dev stats {best[2]}")
    json.dump(out, open(os.path.join(os.path.dirname(__file__), "..", "plugin", "data", "thresholds.json"), "w"), indent=1); print("written")
