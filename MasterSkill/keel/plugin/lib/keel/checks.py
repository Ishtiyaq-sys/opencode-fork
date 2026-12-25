"""Domain validators. Each returns {kind, result: pass|fail|stale|error, summary, details, artifacts[]}. They inspect content, not just existence.
External tools are invoked with argv lists (no shell), timeouts, and process-group cleanup."""
import os, re, json, subprocess, shutil, tempfile, zipfile, time, signal, hashlib, glob, itertools, html.parser, urllib.request, urllib.error
from . import paths

import ipaddress, socket, urllib.parse
def url_guard(url, roots=None):
    """Allow http(s) to public hosts (or loopback when KEEL_ALLOW_LOCAL=1, for fixtures); file:// only inside roots. Returns None if allowed, else the refusal reason."""
    u = urllib.parse.urlparse(url)
    if u.scheme == "file":
        if roots and any(paths.within(r, urllib.parse.unquote(u.path)) for r in roots): return None
        return "refused: file:// outside allowed roots"
    if u.scheme not in ("http", "https") or not u.hostname: return f"refused: scheme '{u.scheme}' not allowed"
    try: infos = socket.getaddrinfo(u.hostname, u.port or 80)
    except OSError: return None if os.environ.get("KEEL_ALLOW_LOCAL") == "1" and u.hostname in ("127.0.0.1", "localhost") else "refused: host does not resolve (offline or DNS unavailable; cannot prove it is public)"
    for i in infos:
        ip = ipaddress.ip_address(i[4][0])
        if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast) and not (os.environ.get("KEEL_ALLOW_LOCAL") == "1" and ip.is_loopback): return f"refused: {ip} is a private/local address"
    return None

class _GuardRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        why = url_guard(newurl)
        if why: raise urllib.error.URLError("redirect " + why)
        return super().redirect_request(req, fp, code, msg, headers, newurl)

def run(argv, timeout=120, cwd=None, env=None):
    p = subprocess.Popen(argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, cwd=cwd, env=env, start_new_session=True)
    try: out, err = p.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGTERM)
        try: p.communicate(timeout=3)
        except subprocess.TimeoutExpired: os.killpg(p.pid, signal.SIGKILL); p.communicate()
        return dict(rc=-1, out="", err="timeout", timeout=True)
    return dict(rc=p.returncode, out=out, err=err, timeout=False)

# A converter that is not installed cannot check anything: that is "blocked", never a failed check.
ENV_ERR = re.compile(r"libreoffice not installed|Read-only file system|O_TMPFILE|EROFS|Operation not permitted|EPERM|Permission denied|socket\(\) failed|dumped core|No such file or directory: .*(display|DISPLAY)|cannot open display|does not resolve|Name or service not known|Temporary failure in name resolution", re.I)
def env_blocked(text): return bool(ENV_ERR.search(text or ""))

def _res(kind, ok, summary, details=None, artifacts=None, result=None):
    return dict(kind=kind, result=result or ("pass" if ok else "fail"), summary=summary, details=details or {}, artifacts=artifacts or [])

def _outdir(kind):
    d = os.path.join(paths.sub("evidence", "checks"), f"{kind}-{int(time.time()*1000)}"); os.makedirs(d, exist_ok=True); return d

def stale(artifact, newer_than):
    """Artifact must be at least as new as every file in newer_than (inputs/sources)."""
    a = os.path.getmtime(artifact); bad = [p for p in newer_than if os.path.getmtime(p) > a]
    return _res("fresh", not bad, "artifact newer than all inputs" if not bad else f"stale: older than {bad}", dict(artifact_mtime=a), result="pass" if not bad else "stale")

# ---------- video / audio ----------
def video(path, min_dur=None, max_dur=None, expect_audio=None, size=None, sample=6, blacks_max=0.5):
    if not os.path.isfile(path): return _res("video", False, "file missing", result="fail")
    pr = run(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", path])
    if pr["rc"]: return _res("video", False, "ffprobe cannot read file: " + pr["err"][:200], result="fail")
    j = json.loads(pr["out"]); vs = [s for s in j["streams"] if s["codec_type"] == "video"]; au = [s for s in j["streams"] if s["codec_type"] == "audio"]
    dur = float(j["format"].get("duration") or 0); problems = []
    if not vs: problems.append("no video stream")
    if min_dur is not None and dur < min_dur: problems.append(f"duration {dur:.2f}s < {min_dur}")
    if max_dur is not None and dur > max_dur: problems.append(f"duration {dur:.2f}s > {max_dur}")
    if expect_audio is True and not au: problems.append("no audio stream")
    if expect_audio is False and au: problems.append("unexpected audio stream")
    if size and vs and f"{vs[0]['width']}x{vs[0]['height']}" != size: problems.append(f"size {vs[0]['width']}x{vs[0]['height']} != {size}")
    dec = run(["ffmpeg", "-v", "error", "-xerror", "-i", path, "-f", "null", "-"], timeout=300)
    if dec["rc"] or dec["err"].strip(): problems.append("decode errors: " + dec["err"].strip()[:200])
    out = _outdir("video"); arts = []
    bl = run(["ffmpeg", "-i", path, "-vf", "blackdetect=d=0.1:pix_th=0.05", "-an", "-f", "null", "-"], timeout=300)
    black = sum(float(x) for x in re.findall(r"black_duration:([\d.]+)", bl["err"]))
    if dur and black / dur > blacks_max: problems.append(f"{black/dur:.0%} of video is black")
    if au:
        sl = run(["ffmpeg", "-i", path, "-af", "silencedetect=n=-50dB:d=0.5", "-vn", "-f", "null", "-"], timeout=300)
        sil = sum(float(x) for x in re.findall(r"silence_duration: ([\d.]+)", sl["err"]))
        if dur and sil / dur > 0.95: problems.append("audio track is silent")
    if vs and dur > 0 and sample:
        sheet = os.path.join(out, "contact_sheet.png"); fps = max(sample / dur, 0.01)
        r = run(["ffmpeg", "-v", "error", "-i", path, "-vf", f"fps={fps},scale=320:-1,tile={min(sample,3)}x{(sample+2)//3}", "-frames:v", "1", "-y", sheet], timeout=120)
        if os.path.isfile(sheet): arts.append(sheet)
    d = dict(duration=round(dur, 3), video=[dict(codec=s.get("codec_name"), w=s.get("width"), h=s.get("height"), fps=s.get("avg_frame_rate")) for s in vs],
             audio=[dict(codec=s.get("codec_name"), ch=s.get("channels"), rate=s.get("sample_rate")) for s in au], black_seconds=round(black, 2))
    return _res("video", not problems, "ok" if not problems else "; ".join(problems), d, arts)

def audio(path, min_dur=None, max_dur=None):
    pr = run(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", path])
    if pr["rc"]: return _res("audio", False, "unreadable: " + pr["err"][:200])
    j = json.loads(pr["out"]); au = [s for s in j["streams"] if s["codec_type"] == "audio"]; dur = float(j["format"].get("duration") or 0); problems = []
    if not au: problems.append("no audio stream")
    if min_dur and dur < min_dur: problems.append(f"too short {dur:.2f}s")
    if max_dur and dur > max_dur: problems.append(f"too long {dur:.2f}s")
    vd = run(["ffmpeg", "-i", path, "-af", "volumedetect", "-vn", "-f", "null", "-"], timeout=300)
    mx = re.search(r"max_volume: (-?[\d.]+) dB", vd["err"]); mean = re.search(r"mean_volume: (-?[\d.]+) dB", vd["err"])
    if mx and float(mx[1]) >= -0.1: problems.append("possible clipping (max volume ~0 dB)")
    if mean and float(mean[1]) < -60: problems.append("nearly silent")
    return _res("audio", not problems, "ok" if not problems else "; ".join(problems), dict(duration=dur, max_db=mx and float(mx[1]), mean_db=mean and float(mean[1])))

# ---------- documents / spreadsheets ----------
def lo_convert(path, fmt, out_dir):
    """Convert with LibreOffice. The installed LibreOffice may be a Flatpak that cannot see /tmp, so inputs/outputs/profile are staged under ~/.cache/keel-lo."""
    soffice = shutil.which("libreoffice") or shutil.which("soffice")
    if not soffice: return None, "libreoffice not installed"
    import uuid
    base = os.path.join(os.path.expanduser("~/.cache/keel-lo"), uuid.uuid4().hex[:10]); os.makedirs(os.path.join(base, "in")); os.makedirs(os.path.join(base, "out"))
    try:
        src = os.path.join(base, "in", os.path.basename(path)); shutil.copy2(path, src)
        r = run([soffice, f"-env:UserInstallation=file://{base}/profile", "--headless", "--convert-to", fmt, "--outdir", os.path.join(base, "out"), src], timeout=240)
        outs = os.listdir(os.path.join(base, "out"))
        if not outs: return None, (r["err"] or r["out"])[:200]
        os.makedirs(out_dir, exist_ok=True); dst = os.path.join(out_dir, outs[0]); shutil.copy2(os.path.join(base, "out", outs[0]), dst); return dst, ""
    finally: shutil.rmtree(base, ignore_errors=True)

def _to_pdf(path, out): return lo_convert(path, "pdf", out)

def _container_ok(path):
    """Claimed format must match actual bytes (LibreOffice will happily render a text file named .docx)."""
    ext = os.path.splitext(path)[1].lower()
    need = {".docx": "word/document.xml", ".xlsx": "xl/workbook.xml", ".pptx": "ppt/presentation.xml", ".odt": "content.xml", ".ods": "content.xml", ".odp": "content.xml"}
    if ext == ".pdf": return open(path, "rb").read(5) == b"%PDF-", "not a PDF (missing %PDF- header)"
    if ext in need:
        try: return need[ext] in zipfile.ZipFile(path).namelist(), f"not a valid {ext} package (missing {need[ext]})"
        except zipfile.BadZipFile: return False, f"not a valid {ext} package (not a zip)"
    return True, ""

def doc(path, min_pages=1, dpi=60, expect_text=()):
    if not os.path.isfile(path): return _res("doc", False, "file missing")
    ok, why = _container_ok(path)
    if not ok: return _res("doc", False, why)
    out = _outdir("doc"); ext = os.path.splitext(path)[1].lower(); pdf = path
    if ext != ".pdf":
        pdf, err = _to_pdf(path, out)
        if not pdf: return _res("doc", False, f"render failed: {err}", dict(reason="environment" if env_blocked(err) else "render"), result="blocked" if env_blocked(err) else "fail")
    pg = run(["pdftoppm", "-r", str(dpi), "-png", pdf, os.path.join(out, "page")], timeout=180)
    pages = sorted(glob.glob(os.path.join(out, "page*.png")))
    txt = run(["pdftotext", "-layout", pdf, "-"], timeout=60)["out"] if shutil.which("pdftotext") else ""
    problems = []
    if pg["rc"] or not pages: problems.append("no pages rendered")
    if len(pages) < min_pages: problems.append(f"{len(pages)} pages < {min_pages}")
    missing = [t for t in expect_text if t not in txt]
    if missing: problems.append(f"expected text missing: {missing}")
    if shutil.which("pdftotext") and len(txt.strip()) < 5: problems.append("rendered document has no text")
    return _res("doc", not problems, "ok" if not problems else "; ".join(problems), dict(pages=len(pages), text_chars=len(txt)), pages[:12])

ERRS = ("#REF!", "#DIV/0!", "#NAME?", "#VALUE!", "#N/A", "#NUM!", "#NULL!")
def xlsx(path, expect_formulas=None, recalc=True, sheet_min_rows=None):
    import openpyxl
    ok, why = _container_ok(path)
    if not ok: return _res("xlsx", False, why)
    try: wf = openpyxl.load_workbook(path, data_only=False)
    except Exception as e: return _res("xlsx", False, f"cannot open: {e}")
    nform = sum(1 for ws in wf for row in ws.iter_rows() for c in row if isinstance(c.value, str) and c.value.startswith("="))
    problems = []; vals_path = path; tmp = None
    wv = openpyxl.load_workbook(path, data_only=True)
    cached = any(c.value is not None for ws in wv for row in ws.iter_rows() for c in row if isinstance(wf[ws.title][c.coordinate].value, str) and str(wf[ws.title][c.coordinate].value).startswith("="))
    if nform and not cached and recalc:
        tmp = tempfile.mkdtemp(prefix="keel-x-"); conv, why = lo_convert(path, "xlsx", tmp)
        if conv: wv = openpyxl.load_workbook(conv, data_only=True)
        else:
            if env_blocked(why): return _res("xlsx", False, f"recalculation blocked by environment: {why}", dict(formulas=nform, reason="environment"), result="blocked")
            problems.append(f"recalculation failed: {why}")
    errs = [(ws.title, c.coordinate, c.value) for ws in wv for row in ws.iter_rows() for c in row if isinstance(c.value, str) and c.value in ERRS]
    if errs: problems.append(f"{len(errs)} error cells, e.g. {errs[:3]}")
    if expect_formulas is not None and nform < expect_formulas: problems.append(f"{nform} formulas < expected {expect_formulas} (formulas lost or hardcoded)")
    if tmp: shutil.rmtree(tmp, ignore_errors=True)
    return _res("xlsx", not problems, "ok" if not problems else "; ".join(problems), dict(formulas=nform, sheets=wf.sheetnames, error_cells=len(errs)))

# ---------- web ----------
class _DOM(html.parser.HTMLParser):
    def __init__(s): super().__init__(); s.imgs = []; s.h1 = 0; s.lang = None; s.title = ""; s.viewport = False; s.inputs = []; s.labels_for = set(); s.in_title = False; s.buttons_empty = 0; s.links = 0
    def handle_starttag(s, t, a):
        a = dict(a)
        if t == "html": s.lang = a.get("lang")
        if t == "img": s.imgs.append(a)
        if t == "h1": s.h1 += 1
        if t == "title": s.in_title = True
        if t == "meta" and a.get("name") == "viewport": s.viewport = True
        if t in ("input", "select", "textarea") and a.get("type") not in ("hidden", "submit", "button"): s.inputs.append(a)
        if t == "label" and a.get("for"): s.labels_for.add(a["for"])
        if t == "a": s.links += 1
    def handle_endtag(s, t):
        if t == "title": s.in_title = False
    def handle_data(s, d):
        if s.in_title: s.title += d

def web(target, widths=(1280, 768, 375), timeout=60, expect_text=()):
    chrome = shutil.which("google-chrome-stable") or shutil.which("chromium") or shutil.which("google-chrome")
    if not chrome: return _res("web", False, "no headless Chrome/Chromium installed", result="error")
    url = target if "://" in target else "file://" + os.path.realpath(target); out = _outdir("web"); problems = []; shots = []; console = []
    base = [chrome, "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--virtual-time-budget=4000", "--enable-logging=stderr", "--v=0", f"--user-data-dir={tempfile.mkdtemp(prefix='keel-ch-')}"]
    env_err = []
    for w in widths:
        h = 900 if w > 500 else 800; sp = os.path.join(out, f"shot_{w}.png")
        r = run(base + [f"--window-size={w},{h}", f"--screenshot={sp}", url], timeout=timeout)
        if env_blocked(r["err"]) or r["rc"] in (-6, -11, 134, 139): env_err.append(r["err"][-200:])
        for l in r["err"].splitlines():
            if "CONSOLE" in l: console.append(l[:240])
        if os.path.isfile(sp) and os.path.getsize(sp) > 2000: shots.append(sp)
        else: problems.append(f"no screenshot at {w}px")
    dom = run(base + ["--dump-dom", url], timeout=timeout)["out"]
    if not shots and not dom.strip() and env_err:
        return _res("web", False, "browser could not run in this environment: " + env_err[0].strip().splitlines()[-1][:160], dict(reason="environment"), result="blocked")
    if not dom.strip(): problems.append("empty DOM")
    p = _DOM(); p.feed(dom)
    a11y = []
    if not p.lang: a11y.append("html lang missing")
    if not p.title.strip(): a11y.append("title missing")
    if not p.viewport: a11y.append("viewport meta missing (not responsive)")
    if p.h1 != 1: a11y.append(f"{p.h1} h1 elements (want 1)")
    noalt = [i.get("src", "")[:40] for i in p.imgs if "alt" not in i]
    if noalt: a11y.append(f"{len(noalt)} images without alt")
    unl = [i for i in p.inputs if not (i.get("id") in p.labels_for or i.get("aria-label") or i.get("aria-labelledby") or i.get("placeholder"))]
    if unl: a11y.append(f"{len(unl)} form controls without label")
    errs = [c for c in console if re.search(r"error|uncaught|failed", c, re.I)]
    if errs: problems.append(f"{len(errs)} console errors, e.g. {errs[0]}")
    udom = html.unescape(dom); missing = [t for t in expect_text if t not in dom and t not in udom]

    if missing: problems.append(f"expected text missing: {missing}")
    if a11y: problems.append("a11y: " + "; ".join(a11y))
    return _res("web", not problems, "ok" if not problems else "; ".join(problems), dict(console_errors=len(errs), a11y=a11y, links=p.links, note="static DOM + screenshots; interaction not exercised"), shots)

# ---------- prose preservation ----------
def _facts(t):
    f = {}
    f["numbers"] = sorted(set(re.findall(r"(?<![\w.])\d+(?:,\d{3})*(?:\.\d+)?%?", t)))
    f["urls"] = sorted(set(re.findall(r"https?://[^\s)>\]\"']+", t)))
    f["quotes"] = sorted(set(q for q in re.findall(r"[\"“]([^\"”]{8,})[\"”]", t)))
    f["code_spans"] = sorted(set(re.findall(r"`([^`\n]+)`", t)))
    f["code_blocks"] = sorted(set(m.strip() for m in re.findall(r"```.*?\n(.*?)```", t, re.S)))
    f["citations"] = sorted(set(re.findall(r"\[\d+\]|\([A-Z][A-Za-z]+(?: et al\.)?,? \d{4}\)", t)))
    f["names"] = sorted(set(re.findall(r"\b[A-Z][a-z]+(?: [A-Z][a-z]+)+\b", t)))
    f["headings"] = [re.sub(r"^#+\s*", "", l).strip() for l in t.splitlines() if l.startswith("#")]
    return f

def _num_tokens(t): return [x.replace(",", "") for x in re.findall(r"(?<![\w.])\d+(?:,\d{3})*(?:\.\d+)?%?", t)]
def prose(before, after):
    """Facts that must survive a rewrite. Numbers are compared as standalone tokens (a 3 elsewhere in the text cannot hide a lost 3); code spans are also checked for order, which is reported as a warning because reordering can be legitimate."""
    a, b = open(before, errors="ignore").read(), open(after, errors="ignore").read(); fa, fb = _facts(a), _facts(b); problems = {}; warnings = {}
    na, nb = set(_num_tokens(a)), set(_num_tokens(b))
    if na - nb: problems["numbers_lost"] = sorted(na - nb)[:10]
    if nb - na: problems["numbers_added"] = sorted(nb - na)[:10]
    for k in ("urls", "quotes", "code_spans", "code_blocks", "citations"):
        miss = [x for x in fa[k] if x not in fb[k] and x not in b]; add = [x for x in fb[k] if x not in fa[k] and x not in a]
        if miss: problems[k + "_lost"] = miss[:10]
        if add and k in ("urls", "quotes", "citations"): problems[k + "_added"] = add[:10]
    ca = re.findall(r"`([^`\n]+)`", re.sub(r"```.*?```", " ", a, flags=re.S)); cb = re.findall(r"`([^`\n]+)`", re.sub(r"```.*?```", " ", b, flags=re.S))
    if ca != cb and sorted(ca) == sorted(cb): warnings["code_spans_reordered"] = [ca[:6], cb[:6]]
    SKIP = {"dear", "hi", "hello", "best", "kind", "many", "thanks", "thank", "regards", "sincerely", "mr", "ms", "mrs", "dr", "the", "this", "that", "please", "looking", "stay", "read", "as"}
    def core(n): return [w for w in n.split() if w.lower() not in SKIP]
    namelost = [x for x in fa["names"] if core(x) and not all(w in b for w in core(x))]      # greeting/closing words and honorifics are not facts; every remaining name token must survive
    if namelost: problems["names_lost"] = namelost[:10]
    if len(fa["headings"]) != len(fb["headings"]): problems["heading_count"] = [len(fa["headings"]), len(fb["headings"])]
    ok = "facts preserved" + (" (warning: " + ", ".join(warnings) + ": check the meaning of the order)" if warnings else "")
    return _res("prose", not problems, ok if not problems else "preservation failures: " + ", ".join(problems), dict(problems=problems, warnings=warnings))

# ---------- research ----------
def _norm(s): return re.sub(r"\s+", " ", re.sub(r"[‘’]", "'", re.sub(r"[“”]", '"', html.unescape(s)))).strip().lower()
def research(claims_path, timeout=20):
    claims = json.load(open(claims_path)); rows = []; bad = 0
    for cl in claims:
        row = dict(claim=cl["claim"][:100], url=cl["url"], ok=False, retrieved_at=time.strftime("%Y-%m-%dT%H:%M:%S%z"))
        why = url_guard(cl["url"])
        if why: row["error"] = why; bad += 1; rows.append(row); continue
        try:
            req = urllib.request.Request(cl["url"], headers={"User-Agent": "keel-verifier/0.1"}); data = urllib.request.build_opener(_GuardRedirect).open(req, timeout=timeout).read(3_000_000).decode("utf-8", "replace")
            text = _norm(re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", data, flags=re.S | re.I)); text = _norm(re.sub(r"<[^>]+>", " ", text))
            row["ok"] = _norm(cl["quote"]) in text; row["fetched_chars"] = len(text)
        except (urllib.error.URLError, OSError, ValueError) as e: row["error"] = str(e)[:100]
        bad += not row["ok"]; rows.append(row)
    return _res("research", not bad, f"{len(rows)-bad}/{len(rows)} quotes found at their sources" if rows else "no claims", dict(rows=rows))

# ---------- structured / code ----------
def json_valid(path, schema=None):
    try: obj = json.load(open(path))
    except Exception as e: return _res("json", False, f"invalid JSON: {e}")
    if schema:
        try:
            import jsonschema; jsonschema.validate(obj, json.load(open(schema)))
        except ImportError: return _res("json", False, "jsonschema not installed", result="error")
        except Exception as e: return _res("json", False, f"schema violation: {str(e)[:200]}")
    return _res("json", True, "valid")

SKIPS = re.compile(r"@(pytest\.mark\.)?skip|pytest\.skip|\bxit\(|\bxdescribe\(|\.skip\(|it\.todo|#\[ignore\]|@unittest\.skip|t\.Skip\(")
def tests_weakened(repo, base="HEAD"):
    d = run(["git", "-C", repo, "diff", "-U0", base], timeout=30)
    if d["rc"]: return _res("tests_weakened", False, "git diff failed: " + d["err"][:150], result="error")
    cur = None; added_skip = []; removed_asserts = added_asserts = removed_tests = 0
    for l in d["out"].splitlines():
        if l.startswith("+++ "): cur = l[6:]
        is_test = cur and re.search(r"(test|spec)", cur, re.I)
        if not is_test: continue
        if l.startswith("+") and not l.startswith("+++") and SKIPS.search(l): added_skip.append(f"{cur}: {l[1:60]}")
        if l.startswith("-") and not l.startswith("---"):
            removed_asserts += bool(re.search(r"\bassert|expect\(|\.should|assert_", l)); removed_tests += bool(re.search(r"def test_|\bit\(|\btest\(", l))
        if l.startswith("+") and not l.startswith("+++"): added_asserts += bool(re.search(r"\bassert|expect\(|\.should|assert_", l))
    problems = []
    if added_skip: problems.append(f"{len(added_skip)} skip markers added")
    if removed_tests: problems.append(f"{removed_tests} test definitions removed/changed")
    if removed_asserts > added_asserts: problems.append(f"assertions decreased ({removed_asserts} removed vs {added_asserts} added)")
    return _res("tests_weakened", not problems, "no weakening detected" if not problems else "; ".join(problems), dict(skips=added_skip[:5], removed_tests=removed_tests, removed_asserts=removed_asserts, added_asserts=added_asserts))

def three_d(path, render=True):
    if not shutil.which("blender"): return _res("3d", False, "blender not installed", result="error")
    out = _outdir("3d"); png = os.path.join(out, "render.png")
    script = f'''
import bpy, json, sys, mathutils
ext = "{os.path.splitext(path)[1].lower()}"; p = r"{path}"
bpy.ops.wm.read_factory_settings(use_empty=True)
if ext == ".obj": bpy.ops.wm.obj_import(filepath=p)
elif ext == ".stl": bpy.ops.wm.stl_import(filepath=p)
elif ext in (".glb", ".gltf"): bpy.ops.import_scene.gltf(filepath=p)
elif ext == ".blend": bpy.ops.wm.open_mainfile(filepath=p)
objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
verts = sum(len(o.data.vertices) for o in objs); faces = sum(len(o.data.polygons) for o in objs)
pts = [o.matrix_world @ mathutils.Vector(c) for o in objs for c in o.bound_box]
info = dict(meshes=len(objs), verts=verts, faces=faces)
if pts:
    mn = mathutils.Vector((min(q.x for q in pts), min(q.y for q in pts), min(q.z for q in pts))); mx = mathutils.Vector((max(q.x for q in pts), max(q.y for q in pts), max(q.z for q in pts)))
    info["bbox"] = [list(mn), list(mx)]; c = (mn + mx) / 2; r = max((mx - mn).length, 0.01)
    if {str(render)}:
        cam = bpy.data.objects.new("c", bpy.data.cameras.new("c")); bpy.context.scene.collection.objects.link(cam); bpy.context.scene.camera = cam
        cam.location = c + mathutils.Vector((r, -r, r * 0.8)); cam.rotation_euler = (c - cam.location).to_track_quat("-Z", "Y").to_euler()
        ld = bpy.data.objects.new("l", bpy.data.lights.new("l", "SUN")); bpy.context.scene.collection.objects.link(ld); ld.rotation_euler = (0.8, 0.2, 0.5)
        sc = bpy.context.scene; sc.render.engine = "BLENDER_WORKBENCH"; sc.render.resolution_x = 480; sc.render.resolution_y = 360; sc.render.filepath = r"{png}"; bpy.ops.render.render(write_still=True)
print("KEEL_JSON" + json.dumps(info))
'''
    sp = os.path.join(out, "probe.py"); open(sp, "w").write(script)
    r = run(["blender", "-b", "--factory-startup", "-P", sp], timeout=180)
    m = re.search(r"KEEL_JSON(\{.*\})", r["out"])
    if not m: return _res("3d", False, "blender could not import/inspect: " + (r["err"] or r["out"])[-200:])
    info = json.loads(m[1]); problems = []
    if info["meshes"] == 0 or info["faces"] == 0: problems.append("no mesh geometry")
    if render and not os.path.isfile(png): problems.append("render failed")
    return _res("3d", not problems, "ok" if not problems else "; ".join(problems), info, [png] if os.path.isfile(png) else [])

TELLS = {
 "stock_words": re.compile(r"\b(delve|tapestry|testament|pivotal|seamless(ly)?|leverag(e|ing)|robust|holistic|multifaceted|navigat(e|ing) the (landscape|complexit)|in today'?s (fast-paced|digital)|unlock(ing)? the (power|potential)|game-?changer|cutting-edge|elevate|let'?s dive in|dive (in|into|deep)|it'?s (important|worth) (to note|noting)|at the end of the day)\b", re.I),
 "filler_open": re.compile(r"(?m)^\s*(certainly|absolutely|great question|of course|sure thing|i'?d be happy to|i hope this (email|message|finds))", re.I),
 "filler_close": re.compile(r"(?i)(i hope this helps|let me know if (you|there)|feel free to reach out|in conclusion,|in summary,|overall, )"),
 "not_x_but_y": re.compile(r"(?i)\b(it'?s|this is|that'?s) not (just |merely |only )?[^.;\n]{3,40}?(,| ?—|;) (it'?s|but|it is) "),
 "rhetorical_q": re.compile(r"(?m)^[A-Z][^.!?\n]{8,80}\?\s+[A-Z]"),
 "sycophancy": re.compile(r"(?i)\b(great|excellent|fantastic|wonderful) (question|idea|point|choice)\b"),
}
def prose_style(path):
    """EDITING SIGNALS ONLY: counts of common stock phrasing plus rhythm statistics. These are heuristics, not quality or authorship evidence; result is always 'info'."""
    t = open(path, errors="ignore").read(); t2 = re.sub(r"```.*?```", " ", t, flags=re.S); t2 = re.sub(r"`[^`\n]+`", " ", t2)
    words = len(re.findall(r"\w+", t2)) or 1; counts = {k: len(rx.findall(t2)) for k, rx in TELLS.items()}
    counts["em_dashes"] = t2.count("\u2014"); sents = [x for x in re.split(r"(?<=[.!?])\s+", t2) if len(x.split()) > 2]; lens = [len(x.split()) for x in sents] or [0]
    import statistics
    cv = (statistics.pstdev(lens) / statistics.mean(lens)) if len(lens) > 2 and statistics.mean(lens) else 0
    triads = len(re.findall(r"\b\w+, \w+,? and \w+\b", t2))
    total = sum(counts.values()) + triads
    return dict(kind="prose_style", result="info", summary=f"{total} stock-phrasing signals in {words} words ({1000*total/words:.1f}/1000w); sentence-length CV {cv:.2f}", details=dict(words=words, signals=counts, triads=triads, sentence_cv=round(cv, 2), per_1000_words=round(1000 * total / words, 1), note="heuristic editing signal, not a quality or authorship measure"), artifacts=[])

REGISTRY = dict(prose_style=prose_style, video=video, audio=audio, doc=doc, xlsx=xlsx, web=web, prose=prose, research=research, json=json_valid, fresh=stale, tests_weakened=tests_weakened, three_d=three_d)
