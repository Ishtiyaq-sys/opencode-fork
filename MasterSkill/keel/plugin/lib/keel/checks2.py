"""Additional deterministic validators (M3). Stdlib-first; optional tools are probed and reported as 'blocked' (never a silent pass) when absent.
Each returns the same envelope as checks._res. Registered into checks.REGISTRY at import time."""
import os, re, json, csv, math, struct, subprocess, time, collections, urllib.request, urllib.error
from . import checks
from .checks import _res, run, _outdir

# ---------- subtitles ----------
_T = re.compile(r"(\d+):(\d\d):(\d\d)[,.](\d{1,3})\s*-->\s*(\d+):(\d\d):(\d\d)[,.](\d{1,3})")
def _ms(h, m, s, f): return ((int(h) * 60 + int(m)) * 60 + int(s)) * 1000 + int(f.ljust(3, "0"))
def parse_srt(text):
    cues = []
    for blk in re.split(r"\n\s*\n", text.replace("\r", "").strip()):
        lines = [l for l in blk.split("\n") if l.strip()]
        for i, l in enumerate(lines):
            m = _T.search(l)
            if m: cues.append((_ms(*m.groups()[:4]), _ms(*m.groups()[4:]), " ".join(lines[i + 1:]))); break
    return cues
def _wer(ref, hyp):
    r, h = re.findall(r"[a-z0-9']+", ref.lower()), re.findall(r"[a-z0-9']+", hyp.lower())
    if not r: return 0.0
    d = list(range(len(h) + 1))
    for i in range(1, len(r) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(h) + 1): prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (r[i - 1] != h[j - 1]))
    return d[len(h)] / len(r)
def subtitle(path, media=None, script=None, max_cps=20.0, wer_max=0.15):
    cues = parse_srt(open(path, errors="ignore").read()); issues = []
    if not cues: return _res("subtitle", False, "no cues parsed", dict(path=path))
    prev_end = -1
    for i, (a, b, t) in enumerate(cues, 1):
        if b <= a: issues.append(f"cue {i}: end<=start")
        if a < prev_end: issues.append(f"cue {i}: overlaps previous")
        dur = max(b - a, 1) / 1000
        if len(t) / dur > max_cps and len(t) > 10: issues.append(f"cue {i}: {len(t) / dur:.0f} chars/s > {max_cps}")
        if not t.strip(): issues.append(f"cue {i}: empty text")
        prev_end = max(prev_end, b)
    det = dict(cues=len(cues), last_end_s=prev_end / 1000)
    if media:
        r = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", media])
        try:
            dur = float(r["out"].strip()); det["media_s"] = dur
            if prev_end / 1000 > dur + 0.25: issues.append(f"cues run past media end ({prev_end / 1000:.1f}s > {dur:.1f}s)")
        except ValueError: issues.append("cannot read media duration")
    if script:
        w = _wer(open(script, errors="ignore").read(), " ".join(t for _, _, t in cues)); det["wer_vs_script"] = round(w, 3)
        if w > wer_max: issues.append(f"WER vs script {w:.2f} > {wer_max}")
    return _res("subtitle", not issues, "subtitles valid" if not issues else f"{len(issues)} issue(s): " + "; ".join(issues[:4]), dict(det, issues=issues[:20]))

# ---------- images ----------
def image(path, min_w=None, min_h=None, max_bytes=None, expect_alpha=None, expect_text=(), fmt=None):
    try: from PIL import Image
    except ImportError: return _res("image", False, "Pillow missing", result="blocked")
    issues = []
    try:
        im = Image.open(path); im.load()
    except Exception as e: return _res("image", False, f"cannot decode: {e}")
    det = dict(format=im.format, size=im.size, mode=im.mode, bytes=os.path.getsize(path))
    if fmt and (im.format or "").lower() != fmt.lower(): issues.append(f"format {im.format} != {fmt}")
    if min_w and im.size[0] < min_w: issues.append(f"width {im.size[0]} < {min_w}")
    if min_h and im.size[1] < min_h: issues.append(f"height {im.size[1]} < {min_h}")
    if max_bytes and det["bytes"] > max_bytes: issues.append(f"{det['bytes']} bytes > {max_bytes}")
    has_alpha = im.mode in ("RGBA", "LA") or "transparency" in im.info
    if expect_alpha is not None and has_alpha != bool(expect_alpha): issues.append(f"alpha={has_alpha}, expected {bool(expect_alpha)}")
    if has_alpha:
        a = im.convert("RGBA").getchannel("A"); hist = a.histogram(); tot = sum(hist) or 1
        det["transparent_ratio"] = round(hist[0] / tot, 3)
        det["semi_transparent_ratio"] = round(sum(hist[1:255]) / tot, 3)
    g = im.convert("L").resize((64, 64)); px = list(g.tobytes()); mean = sum(px) / len(px); var = sum((p - mean) ** 2 for p in px) / len(px)      # mode "L" bytes = pixels (getdata() is removed in Pillow 14)
    det["contrast_std"] = round(var ** 0.5, 1)
    if var ** 0.5 < 2 and not has_alpha: issues.append("image is almost uniform (blank?)")
    if expect_text:
        r = run(["tesseract", path, "-", "--psm", "6"], timeout=60)
        if r["rc"] != 0: return _res("image", False, "tesseract unavailable for expect_text", det, result="blocked")
        got = re.sub(r"\s+", " ", r["out"]).lower(); miss = [t for t in expect_text if re.sub(r"\s+", " ", t).lower() not in got]
        det["ocr_chars"] = len(got)
        if miss: issues.append(f"OCR missing text: {miss}")
    return _res("image", not issues, "image ok" if not issues else "; ".join(issues), dict(det, issues=issues))

# ---------- geometry (STL / OBJ), pure python ----------
def _tris(path):
    b = open(path, "rb").read()
    if path.lower().endswith(".obj"):
        v, t = [], []
        for l in b.decode("utf8", "ignore").splitlines():
            p = l.split()
            if not p: continue
            if p[0] == "v": v.append(tuple(map(float, p[1:4])))
            elif p[0] == "f":
                ix = [int(x.split("/")[0]) for x in p[1:]]; ix = [i - 1 if i > 0 else len(v) + i for i in ix]
                for k in range(1, len(ix) - 1): t.append((v[ix[0]], v[ix[k]], v[ix[k + 1]]))
        return t
    if len(b) >= 84 and 84 + 50 * struct.unpack("<I", b[80:84])[0] == len(b):                  # binary STL
        n = struct.unpack("<I", b[80:84])[0]; out = []
        for k in range(n):
            f = struct.unpack("<9f", b[84 + 50 * k + 12: 84 + 50 * k + 48]); out.append((f[0:3], f[3:6], f[6:9]))
        return out
    vs = re.findall(rb"vertex\s+(\S+)\s+(\S+)\s+(\S+)", b); vs = [tuple(float(x) for x in v) for v in vs]
    return [tuple(vs[i:i + 3]) for i in range(0, len(vs) - 2, 3)]
def geometry(path, bbox=None, tol=0.05, min_volume=None):
    """Mesh sanity: triangle count, watertight (every edge shared by exactly 2 faces), signed volume, bounding box vs expected [x,y,z] (any axis order). Not an engineering safety check."""
    tris = _tris(path)
    if not tris: return _res("geometry", False, "no triangles parsed")
    q = lambda p: tuple(round(c, 5) for c in p); edges = collections.Counter(); degenerate = 0; vol = 0.0
    xs = ys = zs = None; mn = [math.inf] * 3; mx = [-math.inf] * 3
    for a, b, c in tris:
        a, b, c = q(a), q(b), q(c)
        for p in (a, b, c):
            for i in range(3): mn[i] = min(mn[i], p[i]); mx[i] = max(mx[i], p[i])
        if a == b or b == c or a == c: degenerate += 1; continue
        for e in ((a, b), (b, c), (c, a)): edges[tuple(sorted(e))] += 1
        vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
    open_edges = sum(1 for n in edges.values() if n == 1); nonmanifold = sum(1 for n in edges.values() if n > 2)
    dims = [round(mx[i] - mn[i], 4) for i in range(3)]; issues = []
    if open_edges: issues.append(f"{open_edges} open edges (not watertight)")
    if nonmanifold: issues.append(f"{nonmanifold} non-manifold edges")
    if degenerate: issues.append(f"{degenerate} degenerate triangles")
    if vol < 0: issues.append("negative signed volume (inverted normals)")
    if min_volume and abs(vol) < min_volume: issues.append(f"volume {abs(vol):.3f} < {min_volume}")
    if bbox:
        want = sorted(float(x) for x in bbox); got = sorted(dims)
        if any(abs(g - w) > tol * max(w, 1e-9) for g, w in zip(got, want)): issues.append(f"bbox {got} vs expected {want} (tol {tol:.0%})")
    return _res("geometry", not issues, "mesh ok" if not issues else "; ".join(issues), dict(triangles=len(tris), dims=dims, volume=round(vol, 4), open_edges=open_edges, nonmanifold=nonmanifold, degenerate=degenerate))

# ---------- tabular data ----------
def data(path, key=None, required=(), max_null=0.2, min_rows=1):
    with open(path, newline="", errors="ignore") as f: rows = list(csv.DictReader(f))
    if len(rows) < min_rows: return _res("data", False, f"{len(rows)} rows < {min_rows}")
    cols = list(rows[0].keys()); issues = []; nulls = {}
    for c in cols:
        n = sum(1 for r in rows if r.get(c) in (None, "", "NA", "NaN", "null")); nulls[c] = round(n / len(rows), 3)
        if nulls[c] > max_null: issues.append(f"{c}: {nulls[c]:.0%} missing")
    for c in required:
        if c not in cols: issues.append(f"missing column {c}")
    dup = 0
    if key:
        ks = [tuple(r.get(k) for k in ([key] if isinstance(key, str) else key)) for r in rows]; dup = len(ks) - len(set(ks))
        if dup: issues.append(f"{dup} duplicate keys")
    if any(None in r for r in rows): issues.append("ragged rows (more fields than header)")
    return _res("data", not issues, "table ok" if not issues else "; ".join(issues[:5]), dict(rows=len(rows), columns=cols, null_ratio=nulls, duplicate_keys=dup))

# ---------- stubs / fake functionality in a git diff ----------
_STUB = [(r"raise\s+NotImplementedError", "NotImplementedError"), (r"\bTODO\b|\bFIXME\b|\bXXX\b", "TODO marker"), (r"lorem ipsum", "lorem ipsum"),
         (r"^\s*pass\s*(#.*)?$", "bare pass"), (r"return\s+(None|null|\{\}|\[\])\s*(#|//)\s*(stub|placeholder|todo)", "stub return"),
         (r"(placeholder|mock|fake|dummy)\s+(data|response|result|implementation)", "fake data wording"), (r"//\s*\.\.\.\s*(rest|existing|implement)", "elided code")]
def stubs(repo=".", base="HEAD"):
    r = run(["git", "-C", repo, "diff", "-U0", base]); r2 = run(["git", "-C", repo, "ls-files", "--others", "--exclude-standard"])
    text = r["out"]
    for f in r2["out"].split():
        p = os.path.join(repo, f)
        if os.path.isfile(p) and os.path.getsize(p) < 300000: text += f"\n+++ b/{f}\n" + "".join("+" + l for l in open(p, errors="ignore").read().splitlines(True))
    hits = []; cur = None
    for l in text.splitlines():
        if l.startswith("+++ b/"): cur = l[6:]
        elif l.startswith("+") and not l.startswith("+++") and cur and not re.search(r"(^|/)(tests?|spec|__tests__)/|test_|\.md$", cur):
            for rx, name in _STUB:
                if re.search(rx, l[1:], re.I): hits.append(dict(file=cur, kind=name, line=l[1:].strip()[:100])); break
    return _res("stubs", not hits, "no stubs in changed code" if not hits else f"{len(hits)} placeholder(s) in changed code", dict(hits=hits[:30]))

# ---------- added claims (edited text must not assert new facts) ----------
_CLAIM_W = r"\b(because|therefore|leads? to|results? in|causes?|proves?|shows? that|studies show|research shows|according to|always|never|all|every|none|most|many|significantly|dramatically|best|worst|fastest|slowest|first|only|guarantee[sd]?|ensures?)\b"
def _atoms(s):
    s = s.lower(); a = set(re.findall(r"\b\d+(?:[.,]\d+)*%?\b", s)); a |= {m.lower() for m in re.findall(_CLAIM_W, s)}
    a |= set(re.findall(r"\b(?:19|20)\d\d\b", s)); return a
def added_claims(before, after):
    """Sentences in `after` whose factual atoms (numbers, years, causal/superlative/quantifier words, capitalised entities) are absent from `before`. Deterministic first pass; flagged sentences should be judged against the source."""
    a, b = open(before, errors="ignore").read(), open(after, errors="ignore").read(); atoms_a = _atoms(a); words_a = set(re.findall(r"[a-z0-9']+", a.lower()))
    ents_a = {w.lower() for w in re.findall(r"\b[A-Z][a-zA-Z]{2,}\b", a)}
    sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", b) if len(s.split()) > 3]; flagged = []
    for s in sents:
        new_atoms = sorted(x for x in _atoms(s) if x not in atoms_a)
        new_ents = sorted({w for w in re.findall(r"(?<!^)(?<![.!?] )\b[A-Z][a-zA-Z]{2,}\b", s) if w.lower() not in ents_a and w.lower() not in words_a})
        novel = [w for w in re.findall(r"[a-z]{5,}", s.lower()) if w not in words_a]
        ratio = len(novel) / max(1, len(re.findall(r"[a-z]{5,}", s.lower())))
        if new_atoms or new_ents or ratio > 0.8 and len(novel) >= 4: flagged.append(dict(sentence=s[:160], new_facts=new_atoms + new_ents, novel_word_ratio=round(ratio, 2)))
    return _res("added_claims", not flagged, "no unsupported additions detected" if not flagged else f"{len(flagged)} sentence(s) introduce content absent from the source",
                dict(flagged=flagged[:20], note="heuristic: judge flagged sentences against the source; a pass does not prove the edit is faithful"))

# ---------- HTTP contract (backend): idempotency, auth, status ----------
def http_contract(url, method="GET", body=None, headers=None, expect_status=200, replays=2, expect_unauth=None, idempotent=None, timeout=15):
    """Replays a request and checks status, idempotency (identical status/body across replays when idempotent=true) and that an unauthenticated call is rejected (expect_unauth: [401,403])."""
    checks.url_guard(url) if not os.environ.get("KEEL_ALLOW_LOCAL") else None
    def call(h):
        rq = urllib.request.Request(url, data=(json.dumps(body).encode() if body is not None else None), method=method, headers={**(h or {}), **({"Content-Type": "application/json"} if body is not None else {})})
        try:
            with urllib.request.urlopen(rq, timeout=timeout) as r: return r.status, r.read()
        except urllib.error.HTTPError as e: return e.code, e.read()
        except Exception as e: return -1, str(e).encode()
    res = [call(headers) for _ in range(max(1, replays))]; issues = []
    if res[0][0] != expect_status: issues.append(f"status {res[0][0]} != {expect_status}")
    if idempotent and len({(s, b) for s, b in res}) > 1: issues.append("replays returned different responses (not idempotent)")
    det = dict(statuses=[s for s, _ in res])
    if expect_unauth:
        s, _ = call({k: v for k, v in (headers or {}).items() if k.lower() not in ("authorization", "cookie", "x-api-key")}); det["unauth_status"] = s
        if s not in expect_unauth: issues.append(f"unauthenticated call returned {s}, expected one of {expect_unauth}")
    return _res("http_contract", not issues, "contract holds" if not issues else "; ".join(issues), det)

# ---------- audio/video sync via subtitle onset vs speech onset ----------
def av_sync(video, srt, max_offset_ms=200):
    """Compares the first caption start against the first non-silent audio onset (ffmpeg silencedetect)."""
    cues = parse_srt(open(srt, errors="ignore").read())
    if not cues: return _res("av_sync", False, "no cues")
    r = run(["ffmpeg", "-v", "info", "-i", video, "-vn", "-af", "silencedetect=n=-35dB:d=0.2", "-f", "null", "-"], timeout=180)
    ends = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", r["err"])]; starts = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", r["err"])]
    onset = ends[0] if starts and starts[0] <= 0.05 and ends else 0.0
    off = abs(cues[0][0] / 1000 - onset) * 1000
    return _res("av_sync", off <= max_offset_ms, f"first caption vs speech onset offset {off:.0f} ms (limit {max_offset_ms})", dict(first_cue_s=cues[0][0] / 1000, speech_onset_s=onset, offset_ms=round(off)))

checks.REGISTRY.update(subtitle=subtitle, image=image, geometry=geometry, data=data, stubs=stubs, added_claims=added_claims, http_contract=http_contract, av_sync=av_sync)
