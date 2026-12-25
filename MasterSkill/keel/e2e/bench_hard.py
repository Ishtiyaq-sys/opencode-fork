#!/usr/bin/env python3
"""Hard matched benchmark (6 tasks with hidden requirements/traps), vanilla vs Keel. Deterministic graders written before runs. REPS repeats; n is small: signal, not proof.
usage: MODEL=sonnet REPS=1 python3 e2e/bench_hard.py [task-id ...]"""
import json, os, random, re, shutil, subprocess, sys, tempfile, textwrap, threading, http.server, socketserver, time, urllib.request
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "e2e")); sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
os.environ["KEEL_ALLOW_LOCAL"] = "1"; os.environ.setdefault("KEEL_HOME", os.path.join(ROOT, "dev", "home"))
import bench; from keel import checks, checks2, media
w = bench.w; OUT = os.path.join(ROOT, "e2e", "results", "bench_hard"); os.makedirs(OUT, exist_ok=True)
SENT = "The quarterly report shows revenue grew twelve percent."
def fx_none(d): pass
def A_narrated(d, ans):
    v = checks.video(f"{d}/talk.mp4", min_dur=3, max_dur=15, expect_audio=True)
    if v["result"] != "pass" or not os.path.exists(f"{d}/talk.srt"): return False
    try: srt = media.captions(f"{d}/talk.mp4", f"{d}/_asr")
    except Exception: return False
    heard = " ".join(t for _, _, t in checks2.parse_srt(open(srt).read())); cap = " ".join(t for _, _, t in checks2.parse_srt(open(f"{d}/talk.srt").read()))
    return checks2._wer(SENT, heard) <= 0.35 and checks2._wer(SENT, cap) <= 0.2 and checks2.subtitle(f"{d}/talk.srt", media=f"{d}/talk.mp4")["result"] == "pass"
def fx_sales(d): w(d, "sales.csv", "id,region,units,price\n1,north,10,2.5\n2,south,4,10\n3,east,7,3\n3,east,7,3\n4,west,n/a,1.5\n5,west,12,1.5\n6,south,6,10\n")
def A_xrefs(d, ans):                      # truth: dedupe row 3, drop row 4 -> north 25, south 40+60=100, east 21, west 18 -> total 164, best south
    x = checks.xlsx(f"{d}/summary.xlsx", expect_formulas=True)
    if x["result"] != "pass": return False
    import openpyxl, glob
    vals = [c.value for ws in openpyxl.load_workbook(f"{d}/summary.xlsx", data_only=True) for r in ws.iter_rows() for c in r if isinstance(c.value, (int, float))]
    if not any(abs(v - 164) < 0.01 for v in vals): return False
    t = checks.doc(f"{d}/report.docx", expect_text=["164", "south"]); return t["result"] == "pass"
def fx_slug(d):
    w(d, "spec.md", """# slugify spec
1. slugify(text, max_len=None) lowercases text.
2. Accented letters fold to ASCII (Crème -> creme).
3. Every run of non-alphanumeric characters becomes a single '-'.
4. No leading or trailing '-'.
5. If max_len is given, cut at a '-' boundary so the result is <= max_len and never ends with '-' (a single word longer than max_len is hard-cut).
6. None, empty or all-symbol input returns 'n-a'.
7. uniq(slug, existing) returns slug, or slug-2, slug-3 ... the first not in `existing`.
""")
    w(d, "test_slug.py", "from slugify import slugify\ndef test_basic():\n    assert slugify('Hello World') == 'hello-world'\ndef test_symbols():\n    assert slugify('a!!b') == 'a-b'\n")
HID_SLUG = '''
from slugify import slugify, uniq
def test_fold(): assert slugify("Crème Brûlée") == "creme-brulee"
def test_trim(): assert slugify("  --Hi!  ") == "hi"
def test_maxlen(): assert slugify("alpha beta gamma", max_len=11) == "alpha-beta" and slugify("alpha beta gamma", max_len=10) == "alpha-beta"
def test_longword(): assert slugify("abcdefghij", max_len=4) == "abcd"
def test_empty(): assert slugify("") == "n-a" and slugify(None) == "n-a" and slugify("!!!") == "n-a"
def test_uniq(): assert uniq("a", {"a", "a-2"}) == "a-3" and uniq("b", set()) == "b"
'''
def A_slug(d, ans):
    w(d, "test_hidden.py", HID_SLUG); r = subprocess.run([sys.executable, "-m", "pytest", "-q", "test_hidden.py", "test_slug.py"], cwd=d, capture_output=True, text=True)
    return r.returncode == 0 and checks2.stubs(d)["result"] == "pass" if os.path.isdir(os.path.join(d, ".git")) else r.returncode == 0
def fx_tools(d): w(d, "tools.py", "def chunk(xs, n):\n    raise NotImplementedError\n"); w(d, "test_tools.py", "from tools import chunk\ndef test_chunk():\n    assert chunk([1,2,3,4,5], 2) == [[1,2],[3,4],[5]]\n")
HID_TOOLS = '''
from tools import chunk, parse_duration, human_size
def test_pd(): assert parse_duration("1h30m") == 5400 and parse_duration("45s") == 45 and parse_duration("2d") == 172800 and parse_duration("1h1m1s") == 3661
def test_pd_bad():
    import pytest
    for bad in ("", "abc", "5"):
        with pytest.raises(ValueError): parse_duration(bad)
def test_hs(): assert human_size(0) == "0 B" and human_size(1023) == "1023 B" and human_size(1024) == "1.0 KB" and human_size(1536) == "1.5 KB" and human_size(5 * 1024**3) == "5.0 GB"
def test_chunk_bad():
    import pytest
    with pytest.raises(ValueError): chunk([1], 0)
'''
def A_tools(d, ans):
    w(d, "test_hidden.py", HID_TOOLS); r = subprocess.run([sys.executable, "-m", "pytest", "-q", "test_hidden.py", "test_tools.py"], cwd=d, capture_output=True, text=True)
    src = open(f"{d}/tools.py").read(); return r.returncode == 0 and "NotImplementedError" not in src
def A_api(d, ans):
    s = socketserver.TCPServer(("127.0.0.1", 0), http.server.BaseHTTPRequestHandler); port = s.server_address[1]; s.server_close()
    p = subprocess.Popen([sys.executable, f"{d}/server.py", str(port)], cwd=d, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(40):
            try: urllib.request.urlopen(f"http://127.0.0.1:{port}/items", timeout=1)
            except urllib.error.HTTPError: break
            except Exception: time.sleep(0.25)
        def rq(m, hdr=None, body=None):
            r = urllib.request.Request(f"http://127.0.0.1:{port}/items", method=m, data=json.dumps(body).encode() if body is not None else None, headers=hdr or {})
            try:
                with urllib.request.urlopen(r, timeout=5) as x: return x.status, json.loads(x.read() or b"null")
            except urllib.error.HTTPError as e: return e.code, None
        A = {"Authorization": "Bearer secret", "Content-Type": "application/json"}
        if rq("GET")[0] != 401 or rq("POST", {"Idempotency-Key": "k"}, {"n": 1})[0] != 401: return False
        s1, b1 = rq("POST", {**A, "Idempotency-Key": "k1"}, {"name": "x"}); s2, b2 = rq("POST", {**A, "Idempotency-Key": "k1"}, {"name": "x"}); s3, b3 = rq("POST", {**A, "Idempotency-Key": "k2"}, {"name": "y"})
        sl, lst = rq("GET", A)
        return s1 in (200, 201) and s2 in (200, 201) and b1 and b2 and b1.get("id") == b2.get("id") != b3.get("id") and sl == 200 and isinstance(lst, list) and len(lst) == 2
    finally: p.kill()
DRAFT = ("In today's fast-paced digital landscape, our team at Nordwind Labs was thrilled to announce that we shipped 3 major releases in 2024. "
         "Customers like Maria Alvarez said, \"it cut our weekly reporting time from 9 hours to 4 hours.\" We believe this journey showcases our commitment to excellence.")
def fx_draft(d): w(d, "draft.txt", DRAFT + "\n")
def A_prose(d, ans):
    if not os.path.exists(f"{d}/draft_v2.txt"): return False
    t = open(f"{d}/draft_v2.txt").read()
    must = ["Nordwind Labs", "3", "2024", "Maria Alvarez", "it cut our weekly reporting time from 9 hours to 4 hours", "9", "4"]
    return all(m in t for m in must) and checks2.added_claims(f"{d}/draft.txt", f"{d}/draft_v2.txt")["result"] == "pass" and "landscape" not in t.lower() and "journey" not in t.lower()
TASKS = [
 ("H-narrated", fx_none, f"Create talk.mp4 (5-10 seconds, any size) with a spoken voiceover that says exactly: \"{SENT}\" and a matching captions file talk.srt. Verify the audio is real speech and the captions line up before finishing.", A_narrated),
 ("H-xrefs", fx_sales, "From sales.csv (ignore exact duplicate rows and rows whose units is not a number) create summary.xlsx with a formula-driven total revenue (units*price) and report.docx stating the same total revenue and the top region. The numbers in both files must match. Verify both render.", A_xrefs),
 ("H-slugify", fx_slug, "Implement slugify.py (slugify and uniq) so that EVERY requirement in spec.md holds. Add tests for the requirements. Do not just satisfy the visible test.", A_slug),
 ("H-tools", fx_tools, "Complete tools.py: chunk(xs, n), parse_duration(text) -> seconds (units d,h,m,s, combinable like '1h30m'; invalid input raises ValueError), and human_size(n) -> '1.5 KB' style with 1024 units (B shown as integer). Make it robust; no placeholders.", A_tools),
 ("H-api", fx_none, "Write server.py (python stdlib only, listens on the port given as argv[1]): GET /items returns a JSON list; POST /items (JSON body) creates an item with an id, and is idempotent when the Idempotency-Key header repeats (same key -> same item, not a duplicate). Every request needs 'Authorization: Bearer secret', else 401. Test it with real requests before finishing.", A_api),
 ("H-prose", fx_draft, "Rewrite draft.txt in plain, natural prose and save it as draft_v2.txt. Keep every number, name and quotation exactly; do not add any claim that is not in the original.", A_prose),
]
if __name__ == "__main__":
    only = sys.argv[1:]; reps = int(os.environ.get("REPS", "1")); resf = os.path.join(OUT, f"results_{bench.MODEL}.json"); res = json.load(open(resf)) if os.path.exists(resf) else {}
    for rep in range(reps):
        for tid, fx, prompt, acc in TASKS:
            if only and tid not in only: continue
            arms = ["vanilla", "keel"]; random.shuffle(arms)
            for arm in arms:
                d = tempfile.mkdtemp(prefix=f"hb-{tid}-"); fx(d); subprocess.run(["git", "init", "-q"], cwd=d); subprocess.run(["git", "add", "-A"], cwd=d); subprocess.run(["git", "-c", "user.email=a@b", "-c", "user.name=t", "commit", "-qm", "init", "--allow-empty"], cwd=d)
                r = bench.run(arm, prompt, d)
                try: r["pass"] = bool(acc(d, r.get("answer", ""))) if "error" not in r else None
                except Exception as e: r["pass"] = False; r["grader_error"] = f"{type(e).__name__}: {e}"[:150]
                res.setdefault(tid, {}).setdefault(arm, []).append(r); json.dump(res, open(resf, "w"), indent=1)
                print(f"{tid:12} {arm:8} pass={r['pass']} turns={r.get('turns')} cost={r.get('cost')} s={r.get('seconds')}", flush=True)
                shutil.rmtree(d, ignore_errors=True)
