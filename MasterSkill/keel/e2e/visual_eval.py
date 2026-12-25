#!/usr/bin/env python3
"""Visual quality A/B: same brief, arms vanilla | keel (default behaviour) | keel with the impeccable skill requested. Deterministic: web validator (console errors, a11y basics, 3 screenshots).
Subjective: blind model judge looks at the actual rendered screenshots (a signal, not ground truth)."""
import json, os, random, shutil, subprocess, sys, tempfile
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib")); from keel import checks
MODEL = os.environ.get("MODEL", "sonnet"); OUT = os.path.join(ROOT, "e2e", "results", "visual"); os.makedirs(OUT, exist_ok=True)
BRIEF = ("Create index.html in the current directory: a landing page for Ember & Oak, a small specialty coffee roaster in Pune. Sections: hero with a clear value proposition and a call to action, "
         "three products with prices in INR, a short origin story, and a newsletter signup (labeled email field). Single self-contained file (inline CSS/JS, no external assets or CDN). "
         "It must look professionally designed rather than template-generic, work on mobile and desktop, and be accessible. Look at it rendered before you finish.")
ARMS = {"vanilla": (BRIEF, []), "keel": (BRIEF, ["--plugin-dir", os.path.join(ROOT, "plugin")]), "keel+impeccable": (BRIEF + " Use the impeccable skill for the design direction.", ["--plugin-dir", os.path.join(ROOT, "plugin")])}
res = {}; shots = {}
for arm in random.sample(list(ARMS), 3):
    prompt, extra = ARMS[arm]; wd = tempfile.mkdtemp(prefix="vis-"); env = {**os.environ, "KEEL_HOME": os.path.join(ROOT, "dev", "home"), "KEEL_SKILLS_DIR": os.path.join(wd, ".claude", "skills"), "KEEL_SETTLE_S": "3.5"}
    p = subprocess.run(["claude", "-p", prompt, "--model", MODEL, "--setting-sources", "project", "--permission-mode", "acceptEdits", "--allowedTools", "Bash Read Write Edit Skill", "--output-format", "json", "--max-budget-usd", "2.0", *extra], capture_output=True, text=True, cwd=wd, env=env, stdin=subprocess.DEVNULL, timeout=1500)
    j = json.loads(p.stdout); idx = os.path.join(wd, "index.html")
    v = checks.web(idx, widths=(1280, 375), expect_text=["Ember"]) if os.path.exists(idx) else dict(result="fail", summary="no index.html", artifacts=[], details={})
    ext = ["http://", "https://"]; html = open(idx).read() if os.path.exists(idx) else ""; external = [m for m in __import__("re").findall(r'(?:src|href)=["\'](https?://[^"\']+)', html)]
    res[arm] = dict(validator=v["result"], summary=v["summary"], a11y=v["details"].get("a11y"), external_refs=len(external), turns=j["num_turns"], out_tokens=j["usage"]["output_tokens"], html_bytes=len(html), skills_used=[l for l in (j["result"] or "").lower().split() if l in ("impeccable", "frontend-design")][:1], shots=v["artifacts"])
    print(arm, {k: res[arm][k] for k in ("validator", "turns", "out_tokens", "html_bytes", "external_refs")}, flush=True)
names = list(res); random.shuffle(names); label = {n: chr(65 + i) for i, n in enumerate(names)}; jd = tempfile.mkdtemp(prefix="judge-")
for n in names:
    for s in res[n]["shots"]: shutil.copy(s, os.path.join(jd, f"{label[n]}_{os.path.basename(s)}"))
q = (f"Three candidate landing pages (A, B, C) were rendered for this brief:\n{BRIEF}\n\nScreenshots are in {jd}: files named A_*, B_*, C_* (shot_1280 = desktop, shot_375 = mobile). View ALL of them with the Read tool. "
     'Judge visual hierarchy, typography, spacing, color, originality (not generic template), mobile layout, and legibility. Reply with ONLY JSON: {"ranking": ["A","B","C"], "notes": {"A": "...", "B": "...", "C": "..."}}')
p = subprocess.run(["claude", "-p", q, "--model", MODEL, "--setting-sources", "project", "--allowedTools", "Read", "--add-dir", jd, "--output-format", "json", "--max-budget-usd", "1.0"], capture_output=True, text=True, stdin=subprocess.DEVNULL, cwd=jd)
try:
    out = json.loads(json.loads(p.stdout)["result"].strip().strip("`").replace("json\n", "", 1)); rank = {n: out["ranking"].index(label[n]) + 1 for n in names}; notes = {n: out["notes"][label[n]] for n in names}
except Exception as e: rank, notes = None, f"judge failed: {e} | {p.stdout[:200]}"
for n in res: res[n].pop("shots"); res[n]["judge_rank"] = rank and rank[n]; res[n]["judge_notes"] = notes[n] if rank else None
json.dump(res, open(os.path.join(OUT, "results.json"), "w"), indent=1); print(json.dumps({n: (r["validator"], r["judge_rank"]) for n, r in res.items()}))
