#!/usr/bin/env python3
"""Held-out routing evaluation: BM25 (current) vs dense (bge-small) vs hybrid RRF. Run with $KEEL_HOME/venv-tools/bin/python. Thresholds are tuned on odd-indexed items and reported on even-indexed (held out)."""
import json, os, sys, itertools
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
import numpy as np
from keel import db, rank
from fastembed import TextEmbedding
H = os.environ["KEEL_HOME"]; ev = json.load(open(os.path.join(ROOT, "e2e", "routing_eval.json")))
c = db.connect(); rows = c.execute("select c.id,c.name,c.description,c.provides,c.triggers from capabilities c join current u on u.id=c.id and u.version=c.version where c.state in ('approved','tested','operational')").fetchall()
stem = lambda i: i.split("~")[0]; ids = [stem(r["id"]) for r in rows]
card = lambda r: f"{r['name']}. {(r['description'] or '')[:350]} {' '.join(db.jd(r['provides'], []))}"
m = TextEmbedding("BAAI/bge-small-en-v1.5", cache_dir=os.path.join(H, "models"))
D = np.array(list(m.embed([card(r) for r in rows]))); prompts = [p for p, _ in ev["positives"]] + ev["negatives"]
Q = np.array(list(m.embed(prompts)))
def bm(q):
    r = rank.find(q, limit=10, thresholds={}); return [(stem(x["id"]), x["raw"], x["coverage"]) for x in r["results"]], r["abstain"]
def dense(qv): s = D @ qv; o = np.argsort(-s)[:10]; return [(ids[i], float(s[i])) for i in o]
def rrf(lists, k=60):
    sc = {}
    for L in lists:
        for rk, (i, *_ ) in enumerate(L): sc[i] = sc.get(i, 0) + 1 / (k + rk + 1)
    return sorted(sc.items(), key=lambda x: -x[1])
res = []
for n, p in enumerate(prompts):
    b, babs = bm(p); d = dense(Q[n]); h = rrf([b, d]); res.append(dict(p=p, pos=n < len(ev["positives"]), gold=set(ev["positives"][n][1]) if n < len(ev["positives"]) else set(), bm=b, babs=babs, d=d, h=h))
def metrics(items, key):
    pos = [r for r in items if r["pos"]]; h1 = h3 = mrr = 0
    for r in pos:
        L = [i for i, *_ in r[key]]; rk = next((k for k, i in enumerate(L) if i in r["gold"]), None)
        if rk is not None: h1 += rk == 0; h3 += rk < 3; mrr += 1 / (rk + 1)
    n = len(pos) or 1; return dict(hit1=round(h1 / n, 3), hit3=round(h3 / n, 3), mrr=round(mrr / n, 3), n=len(pos))
dev = [r for i, r in enumerate(res) if i % 2 == 1]; test = [r for i, r in enumerate(res) if i % 2 == 0]
print("ALL  ", {k: metrics(res, k) for k in ("bm", "d", "h")})
print("TEST ", {k: metrics(test, k) for k in ("bm", "d", "h")})
# abstention: score = top dense cosine (dense), top fused rrf, bm25 confident flag; tune on dev, report test
def abst_eval(items, th, mode):
    ok = 0
    for r in items:
        top = r["d"][0][1] if mode == "d" else None
        if mode == "d": ans = top >= th
        elif mode == "hy": ans = (top := r["d"][0][1]) >= th and (not r["babs"] or top >= th + 0.06)
        correct_top = r["pos"] and r["h"][0][0] in r["gold"] if mode == "hy" else r["pos"] and r["d"][0][0] in r["gold"]
        ok += (ans and r["pos"]) or ((not ans) and (not r["pos"]))
    return ok / len(items)
best = max(((abst_eval(dev, t / 100, "hy"), t) for t in range(40, 90)), key=lambda x: (x[0], -abs(x[1] - 65)))
print("abstain(hybrid) tuned on dev th=%.2f acc_dev=%.3f acc_test=%.3f" % (best[1] / 100, best[0], abst_eval(test, best[1] / 100, "hy")))
bacc = sum((not r["babs"]) == r["pos"] for r in test) / len(test); print("abstain(bm25 default) acc_test=%.3f" % bacc)
json.dump(dict(threshold=best[1] / 100), open(os.path.join(H, "dense_threshold.json"), "w"))
miss = [(r["p"], sorted(r["gold"])[:2], r["h"][0][0]) for r in res if r["pos"] and r["h"][0][0] not in r["gold"]]; print("hybrid misses:", len(miss)); [print(" ", m_) for m_ in miss[:12]]
