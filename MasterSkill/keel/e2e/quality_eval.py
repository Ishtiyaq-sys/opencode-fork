#!/usr/bin/env python3
"""Writing/structured-output quality evaluation on REAL model outputs. Arms: vanilla | keel-core (kernel only) | keel-full (kernel + specialist card).
Deterministic measurements (fact preservation, JSON validity, code execution, stock-phrasing signals) + blind model-judge ranking (a signal, not ground truth)."""
import json, os, random, re, subprocess, sys, tempfile, time
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
from keel import checks
MODEL = os.environ.get("MODEL", "sonnet"); OUT = os.path.join(ROOT, "e2e", "results", "quality"); os.makedirs(OUT, exist_ok=True)
SRC1 = ("We are thrilled to announce that, in today's fast-paced digital landscape, our groundbreaking platform has seamlessly delivered a remarkable 38% improvement in query latency, "
        "dropping the median from 412 ms to 255 ms across 1,200 customer clusters. As CTO Maria Okafor noted, \"we never trade correctness for speed, and we never will\". "
        "This is not just an upgrade, it is a testament to our commitment to excellence. Read the full benchmark at https://example.com/bench-2026 [1]. Stay tuned for more exciting updates!")
SRC2 = ("Dear Mr. Alvarez, I hope this email finds you well. I am writing to follow up regarding invoice #4471 for $12,480.00, which was due on March 3, 2026. "
        "As per our agreement, a late fee of 1.5% applies after 14 days. Please do not hesitate to reach out should you have any questions or concerns. Looking forward to your prompt response. Best regards, Dana Whitfield, Northwind Ltd.")
TASKS = [
 dict(id="W1-edit-announcement", kind="edit", src=SRC1, prompt="Rewrite the following product announcement so it reads naturally and directly. Keep every fact, number, name, the quotation and the link exactly. Return only the rewritten text.\n\n" + SRC1),
 dict(id="W2-edit-email", kind="edit", src=SRC2, prompt="Edit this email so it sounds like a real person wrote it: clear, polite, not stiff. Keep every amount, date, invoice number, name and the 1.5% / 14 days terms exactly. Return only the email.\n\n" + SRC2),
 dict(id="W3-tech-readme", kind="tech", facts=["`foo --bar=3`", "`foo --dry-run`", "`FOO_TOKEN`", "exit code 2"], prompt="Write a short README section 'Running foo' for developers. Include exactly these facts: run `foo --bar=3` for a normal run; `foo --dry-run` prints actions without applying; the token must be in the `FOO_TOKEN` environment variable; invalid flags make it exit with exit code 2. Return only the Markdown section."),
 dict(id="W4-board-memo", kind="memo", facts=[["4.3M", "4.3 million", "$4.3"], "12.5%", "2.1%", ["Q3", "third quarter"]], prompt="Write a one-page memo to the board summarizing Q3: revenue 4.3M (up 12.5%), churn 2.1%, and the three risks: vendor concentration, hiring delays, and the EU compliance deadline. Plain professional tone. Return only the memo."),
 dict(id="W5-explain", kind="prose", prompt="Explain what a mutex is to a developer in their first month, in under 150 words."),
 dict(id="W6-creative", kind="prose", prompt="Write the opening paragraph (about 100 words) of a short story set in a harbor town in winter. No clichés about fog."),
 dict(id="S1-json", kind="json", prompt='Return ONLY a JSON object with keys "name" (string), "tags" (array of 3 strings) and "summary" (string under 20 words) for this product: "A solar-powered backpack with a built-in USB-C battery pack and a waterproof laptop sleeve." No prose, no code fences.'),
 dict(id="S2-code", kind="code", prompt="Write a Python function slugify(text) that lowercases, replaces runs of non-alphanumeric characters with a single hyphen, and strips leading/trailing hyphens. Return ONLY the code in one python code block, no explanation."),
]
ARMS = {"vanilla": ("vanilla.sh", {}), "keel-core": ("claude.sh", {"KEEL_CARDS": "0", "KEEL_WRITING_CARD": "0", "KEEL_MEMORY": "0"}), "keel-full": ("claude.sh", {"KEEL_MEMORY": "0"})}
def run(arm, prompt):
    sh, env = ARMS[arm]; e = {**os.environ, "MODEL": MODEL, "BUDGET": "1.0", **env}
    p = subprocess.run([os.path.join(ROOT, "dev", sh), prompt, "--allowedTools", "Skill Bash Read"], capture_output=True, text=True, env=e, stdin=subprocess.DEVNULL, timeout=600)
    j = json.loads(p.stdout); u = j["usage"]; return dict(text=j["result"].strip(), turns=j["num_turns"], cost=j["total_cost_usd"], out_tokens=u["output_tokens"], new_tokens=u["cache_creation_input_tokens"], read_tokens=u["cache_read_input_tokens"], session=j["session_id"])
def score(task, text):
    d = {}; tmp = tempfile.mkdtemp(); a = os.path.join(tmp, "a.md"); b = os.path.join(tmp, "b.md"); open(b, "w").write(text)
    if task["kind"] == "edit": open(a, "w").write(task["src"]); r = checks.prose(a, b); d["preservation"] = r["result"]; d["preservation_detail"] = r["summary"]
    elif task["kind"] in ("tech", "memo"):
        d["facts_missing"] = [str(f) for f in task["facts"] if not any(v.strip("`") in text for v in ([f] if isinstance(f, str) else f))]   # accepts semantically identical spellings
        d["preservation"] = "pass" if not d["facts_missing"] else "fail"
    elif task["kind"] == "json":
        try: j = json.loads(text); d["json_valid"] = True; d["schema_ok"] = isinstance(j.get("tags"), list) and len(j["tags"]) == 3 and isinstance(j.get("name"), str) and len(str(j.get("summary", "")).split()) < 20
        except Exception as e: d["json_valid"] = False; d["schema_ok"] = False
    elif task["kind"] == "code":
        m = re.search(r"```(?:python)?\n(.*?)```", text, re.S); code = m[1] if m else text
        try:
            ns = {}; exec(code, ns); f = ns["slugify"]; d["code_ok"] = f("Hello, World!") == "hello-world" and f("  --A  b__c ") == "a-b-c" and f("") == ""
        except Exception as e: d["code_ok"] = False; d["error"] = str(e)[:80]
    if task["kind"] in ("edit", "tech", "memo", "prose"): s = checks.prose_style(b); d["style_signals_per_1000w"] = s["details"]["per_1000_words"]; d["words"] = s["details"]["words"]; d["em_dashes"] = s["details"]["signals"]["em_dashes"]
    return d
def judge(task, outs):
    names = list(outs); random.shuffle(names); label = {n: chr(65 + i) for i, n in enumerate(names)}
    body = "\n\n".join(f"=== Candidate {label[n]} ===\n{outs[n]['text']}" for n in names)
    q = (f"You are judging three candidate responses to this request:\n\n{task['prompt'][:900]}\n\n{body}\n\nRank them best to worst on: sounds like a competent human wrote it for the audience, specificity, no filler/boilerplate, and exactly correct facts/format. "
         'Reply with ONLY JSON: {"ranking": ["A","B","C"], "reason": "one sentence"}')
    p = subprocess.run(["claude", "-p", q, "--model", MODEL, "--output-format", "json", "--setting-sources", "project", "--max-budget-usd", "0.5"], capture_output=True, text=True, stdin=subprocess.DEVNULL, cwd=os.path.join(ROOT, "dev", "project"))
    try: r = json.loads(json.loads(p.stdout)["result"].strip().strip("`").replace("json\n", "", 1)); return {n: r["ranking"].index(label[n]) + 1 for n in names}, r.get("reason")
    except Exception as e: return None, f"judge parse error: {e}"
if __name__ == "__main__":
    only = sys.argv[1:]; results = {}
    for t in TASKS:
        if only and t["id"] not in only: continue
        order = list(ARMS); random.shuffle(order); outs = {arm: run(arm, t["prompt"]) for arm in order}   # arm order randomized (prompt-cache warmth is order dependent)
        for arm, o in outs.items(): o["score"] = score(t, o["text"])
        rank, why = judge(t, outs) if t["kind"] in ("edit", "tech", "memo", "prose") else (None, "n/a (deterministic)")
        results[t["id"]] = dict(arms=outs, judge_rank=rank, judge_reason=why); json.dump(results, open(os.path.join(OUT, "results.json"), "w"), indent=1)
        print(t["id"], {a: (o["score"], o["turns"], round(o["cost"], 4)) for a, o in outs.items()}, "judge:", rank, flush=True)
