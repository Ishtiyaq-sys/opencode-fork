import sys, json, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "plugin", "lib"))
from keel import rank
th = json.load(open(os.path.join(os.environ["KEEL_HOME"], "thresholds.json"))) if os.path.exists(os.path.join(os.environ["KEEL_HOME"], "thresholds.json")) else {}
qs = json.load(open(sys.argv[1])); tp = fp = fn = tn = 0; wrong = []
for q in qs:
    r = rank.find(q["q"], limit=3, thresholds=th); top = r["results"][0] if r["results"] and not r["abstain"] else None; exp = set(q["expect"])
    if exp:
        if top and top["id"] in exp: tp += 1
        elif top: fp += 1; wrong.append(("WRONG", q["q"][:60], top["id"]))
        else: fn += 1; wrong.append(("MISS", q["q"][:60], r["results"][0]["id"] if r["results"] else None))
    else:
        if top: fp += 1; wrong.append(("FALSE-ACCEPT", q["q"][:60], top["id"]))
        else: tn += 1
prec = tp / (tp + fp) if tp + fp else 1.0
print(json.dumps(dict(n=len(qs), tp=tp, fp=fp, fn=fn, tn=tn, precision=round(prec, 3), recall=round(tp / max(1, tp + fn), 3), abstain_correct=f"{tn}/{tn + sum(1 for w in wrong if w[0] == 'FALSE-ACCEPT')}", thresholds=th)))
for w in wrong: print(" ", *w)
