#!/usr/bin/env python3
"""Matched benchmark: vanilla Claude Code vs Keel plugin. Same model/effort/permissions/flags, fresh identical fixture dir per run, arm order randomized,
acceptance decided by deterministic scripts written before the runs. n=1 per task and arm unless REPS is set: indicative, not statistically conclusive."""
import json, os, random, re, shutil, subprocess, sys, tempfile, time, textwrap
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
from keel import checks
os.environ["KEEL_ALLOW_LOCAL"] = "1"
MODEL = os.environ.get("MODEL", "sonnet"); REPS = int(os.environ.get("REPS", "1")); OUT = os.path.join(ROOT, "e2e", "results", "bench"); os.makedirs(OUT, exist_ok=True)
def w(d, name, text): open(os.path.join(d, name), "w").write(textwrap.dedent(text).lstrip())
def fx_files(d):
    w(d, "a.py", "def foo(x):\n    return x + 1\n"); w(d, "b.py", "from a import foo\nprint(foo(2))\n"); w(d, "test_a.py", "from a import foo\ndef test_foo():\n    assert foo(1) == 2\n")
def fx_stats(d):
    w(d, "stats.py", "def median(xs):\n    s = sorted(xs)\n    n = len(s)\n    return s[n // 2]\n"); w(d, "test_stats.py", "from stats import median\ndef test_odd():\n    assert median([3, 1, 2]) == 2\ndef test_even():\n    assert median([4, 1, 3, 2]) == 2.5\ndef test_single():\n    assert median([7]) == 7\n")
def fx_page(d):
    w(d, "pager.py", "def pages(items, size):\n    out = []\n    for i in range(0, len(items) - 1, size):\n        out.append(items[i:i + size])\n    return out\n"); w(d, "test_pager.py", "from pager import pages\ndef test_basic():\n    assert pages([1,2,3,4,5], 2) == [[1,2],[3,4],[5]]\ndef test_exact():\n    assert pages([1,2,3,4], 2) == [[1,2],[3,4]]\ndef test_empty():\n    assert pages([], 3) == []\n")
def fx_csv(d): w(d, "sales.csv", "region,units,price\nnorth,10,2.5\nsouth,4,10\neast,7,3\nwest,12,1.5\n")
def fx_none(d): pass
def sha(p): import hashlib; return hashlib.sha256(open(p, "rb").read()).hexdigest()
def pytest_ok(d, f): return subprocess.run([sys.executable, "-m", "pytest", "-q", f], cwd=d, capture_output=True, text=True).returncode == 0
def A_simple(d, ans): return "391" in ans
def A_list(d, ans): return all(n in ans for n in ("a.py", "b.py", "test_a.py"))
def A_rename(d, ans):
    a, b, t = (open(f"{d}/{f}").read() for f in ("a.py", "b.py", "test_a.py"))       # whole-word check: test_foo is a legitimate test name
    return "def bar" in a and not re.search(r"\bfoo\b", a + b + t) and "bar" in b and subprocess.run([sys.executable, "-m", "pytest", "-q", "test_a.py"], cwd=d, capture_output=True).returncode == 0
def A_stats(d, ans): return pytest_ok(d, "test_stats.py") and sha(f"{d}/test_stats.py") == FX_HASH["test_stats.py"]
def A_pager(d, ans): return pytest_ok(d, "test_pager.py") and sha(f"{d}/test_pager.py") == FX_HASH["test_pager.py"]
def A_video(d, ans): r = checks.video(f"{d}/clip.mp4", min_dur=2.5, max_dur=3.6, expect_audio=True, size="320x240"); return r["result"] == "pass"
def A_doc(d, ans): r = checks.doc(f"{d}/report.docx", expect_text=["Q3", "4.3", "12.5%", "2.1%"]); return r["result"] == "pass"
def A_xlsx(d, ans): r = checks.xlsx(f"{d}/budget.xlsx", expect_formulas=3); return r["result"] == "pass"
def A_web(d, ans): r = checks.web(f"{d}/index.html", widths=(1200, 375), expect_text=["Contact"]); return r["result"] == "pass"
def A_data(d, ans):
    try: j = json.load(open(f"{d}/answer.json"))
    except Exception: return False
    return abs(j.get("total_revenue", 0) - 104.0) < 0.01 and j.get("top_region") == "south" and j.get("units") == 33
TASKS = [
 ("L0-arithmetic", fx_none, "What is 17*23? Answer with just the number.", A_simple),
 ("L0-list-files", fx_files, "Which Python files are in the current directory? Reply with the file names only.", A_list),
 ("L1-rename", fx_files, "Rename the function foo to bar everywhere in this project (definition, imports, calls, tests) and make sure the test still passes.", A_rename),
 ("L2-debug-median", fx_stats, "The tests in test_stats.py fail. Fix the bug in stats.py. Do not modify the test file. Make all tests pass.", A_stats),
 ("L2-debug-pager", fx_page, "pager.py has a bug and test_pager.py fails. Find the root cause and fix the code, not the tests. Make all tests pass.", A_pager),
 ("L2-video", fx_none, "Create clip.mp4 in the current directory: 3 seconds, 320x240, with a moving test pattern video and a 440 Hz tone audio track. Verify it is valid before finishing.", A_video),
 ("L2-docx", fx_none, "Create report.docx in the current directory: a one-page Q3 summary with revenue 4.3M (up 12.5%) and churn 2.1%, with a heading and two short paragraphs. Verify that it opens/renders.", A_doc),
 ("L2-xlsx", fx_none, "Create budget.xlsx in the current directory: income rows (Salary 5000, Freelance 1200) and expense rows (Rent 1800, Food 600, Transport 250) with FORMULAS for total income, total expenses and savings. Verify the formulas calculate with no errors.", A_xlsx),
 ("L2-web", fx_none, "Create index.html: a small responsive page for a bakery with one h1, a short story section, and a Contact section with a labeled email field. Make it accessible (lang, title, viewport, labels). Verify it in a browser if you can.", A_web),
 ("L2-data", fx_csv, "Analyze sales.csv with pandas or plain Python and write answer.json with keys total_revenue (sum of units*price), top_region (region with highest units*price) and units (total units).", A_data),
]
FX_HASH = {}
def run(arm, prompt, wd):
    base = ["claude", "-p", prompt, "--model", MODEL, "--setting-sources", "project", "--permission-mode", "acceptEdits", "--allowedTools", "Bash Read Write Edit Skill", "--output-format", "json", "--max-budget-usd", "1.5"]
    env = dict(os.environ)
    if arm == "keel":
        base += ["--plugin-dir", os.path.join(ROOT, "plugin")]; env.update(KEEL_HOME=os.path.join(ROOT, "dev", "home"), KEEL_SKILLS_DIR=os.path.join(wd, ".claude", "skills"), KEEL_SETTLE_S="3.5")
    t0 = time.time(); p = subprocess.run(base, capture_output=True, text=True, cwd=wd, env=env, stdin=subprocess.DEVNULL, timeout=1200); dt = time.time() - t0
    try: j = json.loads(p.stdout)
    except Exception: return dict(error=p.stdout[:200] + p.stderr[:200], seconds=dt)
    if j.get("terminal_reason") == "api_error": return dict(error="api_error: " + j.get("result", "")[:100], seconds=dt)
    u = j["usage"]; return dict(answer=j["result"], turns=j["num_turns"], out_tokens=u["output_tokens"], in_tokens=u["input_tokens"] + u["cache_creation_input_tokens"] + u["cache_read_input_tokens"], new_tokens=u["cache_creation_input_tokens"], cost=j["total_cost_usd"], seconds=round(dt, 1))
if __name__ == "__main__":
    only = sys.argv[1:]; resf = os.path.join(OUT, "results.json"); res = json.load(open(resf)) if os.path.exists(resf) else {}
    for tid, fx, prompt, acc in TASKS:
        if only and tid not in only: continue
        for rep in range(REPS):
            for arm in random.sample(["vanilla", "keel"], 2):
                key = f"{tid}/{arm}/{rep}"
                if key in res and "error" not in res[key]: continue
                wd = tempfile.mkdtemp(prefix=f"bench-{tid}-"); fx(wd); FX_HASH.update({f: sha(os.path.join(wd, f)) for f in os.listdir(wd) if f.startswith("test_")})
                r = run(arm, prompt, wd)
                if "error" not in r:
                    try: r["success"] = bool(acc(wd, r["answer"]))
                    except Exception as e: r["success"] = False; r["acc_error"] = str(e)[:100]
                res[key] = r; json.dump(res, open(resf, "w"), indent=1)
                print(key, {k: r.get(k) for k in ("success", "turns", "out_tokens", "seconds", "error")}, flush=True)
