"""Score keel.rank on the independent set (e2e/heldout_queries.json). Usage: PYTHONPATH=plugin/lib python3 e2e/retrieval_eval.py [dev|test|all] [--json]
Metrics (positives): r1 = first group hit at rank 1; r5 = every group hit in top 5; conf_prec = of confident answers, fraction correct; conf_rate = fraction answered confidently.
Negatives: false_conf = fraction where a confident answer was returned (should be 0); shown = fraction where any candidate was shown at all."""
import json, sys, os, time
from keel import rank
def load(split):
    Q = json.load(open(os.path.join(os.path.dirname(__file__), "heldout_queries.json")))
    return [q for q in Q if split == "all" or q["split"] == split]
def ids(r): return [x["id"].split("~")[0] for x in r["results"]]
def evaluate(split="all", find=None):
    find = find or (lambda q: rank.find(q, limit=5)); Q = load(split); P = [q for q in Q if q["expect"]]; N = [q for q in Q if not q["expect"]]
    r1 = r5 = cc = ca = 0; lat = []; miss = []; wrong_conf = []
    for q in P:
        t = time.time(); r = find(q["q"]); lat.append(time.time() - t); got = ids(r)
        top1 = bool(got) and got[0] in set(q["expect"][0]); allg = all(set(g) & set(got[:5]) for g in q["expect"])
        r1 += top1; r5 += allg
        conf = r.get("band") == "confident" if "band" in r else not r["abstain"]
        if conf:
            ca += 1; cc += top1
            if not top1: wrong_conf.append((q["q"][:60], got[:1]))
        if not allg: miss.append((q["q"][:70], got[:3]))
    fc = sh = 0
    for q in N:
        r = find(q["q"]); conf = r.get("band") == "confident" if "band" in r else not r["abstain"]
        fc += conf; sh += bool(r["results"]) and r.get("band", "x") != "abstain" and not r["abstain"]
    n, m = max(1, len(P)), max(1, len(N)); lat.sort()
    res = dict(split=split, n_pos=len(P), n_neg=len(N), r1=round(r1 / n, 2), r5=round(r5 / n, 2), conf_rate=round(ca / n, 2), conf_prec=round(cc / max(1, ca), 2),
               neg_false_conf=round(fc / m, 2), neg_shown=round(sh / m, 2), p95_ms=round(lat[int(len(lat) * .95)] * 1000, 1) if lat else 0)
    return res, miss, wrong_conf
if __name__ == "__main__":
    split = next((a for a in sys.argv[1:] if a in ("dev", "test", "all")), "all"); res, miss, wc = evaluate(split)
    print(json.dumps(res))
    if "--json" not in sys.argv:
        print("MISSED@5:"); [print("  ", m) for m in miss[:25]]
        print("CONFIDENT BUT WRONG:"); [print("  ", m) for m in wc[:15]]
