import json, sys, os
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "e2e")); sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
import quality_eval as Q
f = os.path.join(ROOT, "e2e", "results", "quality", "results.json"); r = json.load(open(f)); T = {t["id"]: t for t in Q.TASKS}
for tid, v in r.items():
    for a, o in v["arms"].items(): o["score"] = Q.score(T[tid], o["text"])
json.dump(r, open(f, "w"), indent=1); agg = {}
for tid, v in r.items():
    for a, o in v["arms"].items():
        sc = o["score"]; ok = (sc.get("preservation") == "pass") if "preservation" in sc else (sc.get("schema_ok") if "json_valid" in sc else sc.get("code_ok"))
        g = agg.setdefault(a, dict(ok=0, n=0, turns=0, out=0, sig=[], judge=[]))
        if ok is not None: g["n"] += 1; g["ok"] += bool(ok)
        g["turns"] += o["turns"]; g["out"] += o["out_tokens"]
        if "style_signals_per_1000w" in sc: g["sig"].append(sc["style_signals_per_1000w"])
        j = (v["judge_rank"] or {}).get(a)
        if j: g["judge"].append(j)
for a, g in agg.items(): print(f"{a:10} deterministic {g['ok']}/{g['n']} | turns {g['turns']}/8 tasks | output tokens {g['out']} | mean stock-phrasing signals/1k words {sum(g['sig'])/len(g['sig']):.1f} | mean judge rank {sum(g['judge'])/len(g['judge']):.2f} (lower is better, n={len(g['judge'])})")
for tid, v in r.items():
    for a, o in v["arms"].items():
        sc = o["score"]
        if sc.get("preservation") == "fail" or sc.get("schema_ok") is False or sc.get("code_ok") is False: print("  deterministic failure:", tid, a, sc.get("preservation_detail") or sc.get("facts_missing") or "schema/code")
