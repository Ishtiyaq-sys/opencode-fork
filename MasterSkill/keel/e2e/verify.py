"""Real-execution verification of first-party executable capabilities. Returns {capability_id: dict(ok, stage, evidence)}.
'stage' is 'tested' (capability executed on a fixture and its output independently checked) or 'operational' (used inside a multi-step workflow E2E)."""
import os, sys, json, subprocess, tempfile, shutil, time, threading, http.server, functools, socketserver
ROOT = os.path.realpath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(ROOT, "plugin", "lib"))
from keel import runner, checks, paths

def rr(rid, inputs, roots, timeout=None):
    r = runner.run_recipe(rid, inputs, roots=roots, timeout=timeout); return r
def ffgen(path, dur=2, audio=True, size="320x240"):
    a = ["-f", "lavfi", "-i", f"sine=frequency=440:duration={dur}"] if audio else []
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", f"testsrc=duration={dur}:size={size}:rate=15", *a, "-c:v", "libx264", "-pix_fmt", "yuv420p", *(["-c:a", "aac", "-shortest"] if audio else []), path], check=True)

def run_all(work, only=None):
    os.environ["KEEL_ALLOW_LOCAL"] = "1"      # fixtures use a loopback HTTP server
    out = {}; roots = [work]; os.makedirs(work, exist_ok=True)
    def rec(cid, ok, stage, **ev): out[cid] = dict(ok=bool(ok), stage=stage, evidence=ev)
    def guard(cid, stage, fn):
        if only and cid not in only: return
        try: ok, ev = fn(); rec(cid, ok, stage, **ev)
        except Exception as e: rec(cid, False, stage, error=f"{type(e).__name__}: {e}"[:300])
    W = lambda n: os.path.join(work, n)
    # ---- media
    src = W("src.mp4"); ffgen(src)
    def t_probe():
        r = rr("recipe/ffprobe-info", {"input": src}, roots); j = json.loads(open(r["stdout_ref"]).read()); d = float(j["format"]["duration"]); return r["status"] == "ok" and 1.8 < d < 2.3, dict(duration=d, run=r["run_id"])
    guard("recipe/ffprobe-info", "tested", t_probe)
    def t_mp4():
        o = W("out.mp4"); r = rr("recipe/video-to-mp4", {"input": src, "output": o}, roots, 120); v = checks.video(o, min_dur=1.8, expect_audio=True, size="320x240"); return r["status"] == "ok" and v["result"] == "pass", dict(check=v["summary"], run=r["run_id"])
    guard("recipe/video-to-mp4", "tested", t_mp4)
    def t_wav():
        o = W("a.wav"); r = rr("recipe/audio-extract-wav", {"input": src, "output": o}, roots); p = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-of", "json", o], capture_output=True, text=True).stdout)["streams"][0]
        a = checks.audio(o, min_dur=1.8); return r["status"] == "ok" and p["sample_rate"] == "16000" and p["channels"] == 1 and a["result"] == "pass", dict(rate=p["sample_rate"], ch=p["channels"], audio_check=a["summary"])
    guard("recipe/audio-extract-wav", "tested", t_wav)
    def t_gif():
        o = W("o.gif"); r = rr("recipe/video-to-gif", {"input": src, "output": o}, roots); from PIL import Image; im = Image.open(o); n = getattr(im, "n_frames", 1); return r["status"] == "ok" and im.format == "GIF" and n > 5, dict(frames=n)
    guard("recipe/video-to-gif", "tested", t_gif)
    # ---- documents
    md = W("r.md"); open(md, "w").write("# Quarterly Report\n\nRevenue reached 4,300 units in 2024.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n")
    def t_pandoc():
        o = W("r.docx"); r = rr("recipe/pandoc-convert", {"input": md, "output": o}, roots); d = checks.doc(o, expect_text=["Quarterly Report", "4,300"]); return r["status"] == "ok" and d["result"] == "pass", dict(pages=d["details"].get("pages"), check=d["summary"])
    guard("recipe/pandoc-convert", "tested", t_pandoc)
    typ = W("r.typ"); open(typ, "w").write('#set page(width: 12cm, height: 8cm)\n= Typst Report\nTotal: *4300* units.\n')
    def t_typst():
        o = W("r.pdf"); r = rr("recipe/typst-compile", {"input": typ, "output": o}, roots); d = checks.doc(o, expect_text=["Typst Report", "4300"]); return r["status"] == "ok" and d["result"] == "pass", dict(check=d["summary"])
    guard("recipe/typst-compile", "tested", t_typst)
    def t_pdf_png():
        if not os.path.exists(W("r.pdf")): rr("recipe/typst-compile", {"input": typ, "output": W("r.pdf")}, roots)
        r = rr("recipe/pdf-to-png", {"input": W("r.pdf"), "prefix": W("pg"), "dpi": 72}, roots); from PIL import Image; import glob; f = glob.glob(W("pg*.png")); im = Image.open(f[0]); return r["status"] == "ok" and len(f) >= 1 and im.size[0] > 100, dict(pages=len(f), size=im.size)
    guard("recipe/pdf-to-png", "tested", t_pdf_png)
    def t_pdf_text():
        r = rr("recipe/pdf-text", {"input": W("r.pdf"), "output": W("r.txt")}, roots); t = open(W("r.txt")).read(); return r["status"] == "ok" and "Typst Report" in t, dict(chars=len(t))
    guard("recipe/pdf-text", "tested", t_pdf_text)
    # ---- images
    png = W("i.png"); subprocess.run(["magick", "-size", "400x300", "gradient:blue-red", png], check=True)
    def t_resize():
        o = W("i2.png"); r = rr("recipe/image-resize", {"input": png, "output": o, "geometry": "200x150"}, roots); from PIL import Image; return r["status"] == "ok" and Image.open(o).size == (200, 150), dict(size=Image.open(o).size)
    guard("recipe/image-resize", "tested", t_resize)
    def t_conv():
        o = W("i.jpg"); r = rr("recipe/image-convert", {"input": png, "output": o}, roots); from PIL import Image; im = Image.open(o); return r["status"] == "ok" and im.format == "JPEG", dict(format=im.format)
    guard("recipe/image-convert", "tested", t_conv)
    def t_ocr():
        t = W("t.png"); subprocess.run(["magick", "-background", "white", "-fill", "black", "-pointsize", "64", "label:HELLO KEEL 2024", t], check=True)
        r = rr("recipe/ocr-image", {"input": t, "output_base": W("ocr")}, roots); txt = open(W("ocr.txt")).read(); return r["status"] == "ok" and "HELLO" in txt.upper() and "2024" in txt, dict(text=txt.strip()[:40])
    guard("recipe/ocr-image", "tested", t_ocr)
    # ---- web
    html = W("p.html"); open(html, "w").write('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Crumb</title><style>body{background:#fde;font:20px sans-serif}h1{color:#a03}</style></head><body><h1>Crumb &amp; Co</h1><p>Fresh bread daily.</p><label for="e">Email</label><input id="e"></body></html>')
    def t_shot():
        o = W("shot.png"); r = rr("recipe/chrome-screenshot", {"url": "file://" + html, "output": o, "size": "800,600"}, roots, 90); from PIL import Image; im = Image.open(o).convert("RGB"); colors = len(set(im.resize((80, 60)).getdata())); return r["status"] == "ok" and im.size[0] >= 700 and colors > 3, dict(size=im.size, distinct_colors=colors)
    guard("recipe/chrome-screenshot", "tested", t_shot)
    def w_web():
        v = checks.web(html, widths=(1000, 375), expect_text=["Crumb & Co"]); return v["result"] == "pass" and len(v["artifacts"]) == 2, dict(summary=v["summary"], shots=v["artifacts"])
    guard("workflow/webpage-make-and-verify", "operational", w_web)
    bad = W("bad.html"); open(bad, "w").write("<html><body><img src=x><script>console.error('boom')</script></body></html>")
    guard("validator/web", "tested", lambda: (checks.web(html, widths=(600,))["result"] == "pass" and checks.web(bad, widths=(600,))["result"] == "fail", dict(good="pass", bad="fail detected")))
    # ---- 3d
    def t_blender():
        s = W("cube.py"); open(s, "w").write(f'import bpy\nbpy.ops.wm.read_factory_settings(use_empty=True)\nbpy.ops.mesh.primitive_cube_add(size=2)\nbpy.ops.wm.obj_export(filepath=r"{W("cube.obj")}")\n')
        r = rr("recipe/blender-python", {"script": s}, roots, 120); v = checks.three_d(W("cube.obj")); return r["status"] == "ok" and v["result"] == "pass" and v["details"]["faces"] >= 6, dict(geometry=v["details"], render=v["artifacts"])
    guard("recipe/blender-python", "tested", t_blender)
    guard("validator/three-d", "tested", lambda: (checks.three_d(W("cube.obj"), render=False)["result"] == "pass" and checks.three_d(W("none.obj"), render=False)["result"] in ("fail", "error"), dict(good="pass", missing="fail")))
    # ---- data
    def t_py():
        s = W("an.py"); open(s, "w").write('import numpy as np, pandas as pd, json\nfrom scipy import stats\nrng=np.random.default_rng(1); x=np.arange(100.0); y=3.0*x+7+rng.normal(0,0.01,100)\ndf=pd.DataFrame({"x":x,"y":y}); r=stats.linregress(df.x,df.y)\nprint(json.dumps({"slope":r.slope,"intercept":r.intercept,"n":len(df)}))\n')
        r = rr("recipe/python-script", {"script": s}, roots); j = json.loads(open(r["stdout_ref"]).read()); return r["status"] == "ok" and abs(j["slope"] - 3.0) < 1e-3 and abs(j["intercept"] - 7) < 0.01, dict(result=j)
    guard("recipe/python-script", "tested", t_py)
    guard("workflow/data-analysis", "operational", lambda: (out.get("recipe/python-script", {}).get("ok", False), dict(via="recipe/python-script numeric check against known slope/intercept")))
    # ---- spreadsheet / validators
    def t_xlsx():
        import openpyxl; g = W("g.xlsx"); wb = openpyxl.Workbook(); ws = wb.active; ws.append(["item", "amt"]); [ws.append([f"r{i}", i * 10]) for i in range(1, 6)]; ws["D1"] = "=SUM(B2:B6)"; wb.save(g)
        b = W("b.xlsx"); wb = openpyxl.Workbook(); wb.active["A1"] = "=1/0"; wb.save(b); gv, bv = checks.xlsx(g, expect_formulas=1), checks.xlsx(b); return gv["result"] == "pass" and bv["result"] == "fail", dict(good=gv["summary"], bad=bv["summary"])
    guard("validator/xlsx", "tested", t_xlsx)
    guard("workflow/spreadsheet-make-and-verify", "operational", lambda: (out.get("validator/xlsx", {}).get("ok", False), dict(via="openpyxl build + LibreOffice recalc check, good/bad fixtures")))
    def t_vid():
        g = checks.video(src, min_dur=1.8, expect_audio=True); na = W("na.mp4"); ffgen(na, audio=False); b = checks.video(na, expect_audio=True); tr = W("tr.mp4"); open(tr, "wb").write(open(src, "rb").read()[:8000]); t = checks.video(tr)
        return g["result"] == "pass" and b["result"] == "fail" and t["result"] == "fail", dict(good="pass", no_audio="fail", truncated="fail", sheet=g["artifacts"])
    guard("validator/video", "tested", t_vid)
    guard("workflow/video-make-and-verify", "operational", lambda: (out.get("recipe/video-to-mp4", {}).get("ok", False) and out.get("validator/video", {}).get("ok", False), dict(via="ffmpeg generate -> video-to-mp4 recipe -> validator/video")))
    def t_aud():
        a = W("a.wav"); s = W("sil.wav"); subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "2", s], check=True); return checks.audio(a)["result"] == "pass" and checks.audio(s)["result"] == "fail", dict(good="pass", silent="fail")
    guard("validator/audio", "tested", t_aud)
    def t_doc():
        j = W("junk.docx"); open(j, "w").write("not a docx"); return checks.doc(W("r.docx"))["result"] == "pass" and checks.doc(j)["result"] == "fail", dict(good="pass", junk="fail")
    guard("validator/doc", "tested", t_doc)
    guard("workflow/document-make-and-render", "operational", lambda: (all(out.get(k, {}).get("ok") for k in ("recipe/pandoc-convert", "recipe/typst-compile", "validator/doc")), dict(via="markdown->docx and typst->pdf, both rendered and text-checked")))
    guard("workflow/image-pipeline", "operational", lambda: (all(out.get(k, {}).get("ok") for k in ("recipe/image-resize", "recipe/image-convert")), dict(via="gradient -> resize -> jpeg, dimensions and format verified with PIL")))
    def t_prose():
        a, b, c = W("a.md"), W("b.md"), W("c.md"); open(a, "w").write('Revenue grew 12.5% to $4,300 (https://example.com/x) [1]. Dr. Jane Smith said "we hold the line". Use `foo`.\n'); open(b, "w").write('Sales rose 12.5% to $4,300 (https://example.com/x) [1]. Dr. Jane Smith said "we hold the line". Use `foo`.\n'); open(c, "w").write('Revenue grew 15% to $4,300 [1]. Dr. Jane Smith said "we hold course". Use `foo`.\n')
        return checks.prose(a, b)["result"] == "pass" and checks.prose(a, c)["result"] == "fail", dict(faithful="pass", altered="fail")
    guard("validator/prose", "tested", t_prose)
    guard("workflow/prose-edit-preservation", "operational", lambda: (out.get("validator/prose", {}).get("ok", False), dict(via="faithful rewrite passes, altered number/quote/url detected")))
    def t_json():
        g, b = W("g.json"), W("b.json"); open(g, "w").write('{"a": 1}'); open(b, "w").write('{"a": '); return checks.json_valid(g)["result"] == "pass" and checks.json_valid(b)["result"] == "fail", dict(valid="pass", invalid="fail")
    guard("validator/json", "tested", t_json)
    def t_tw():
        r = W("repo"); os.makedirs(r, exist_ok=True); g = lambda *a: subprocess.run(["git", "-C", r, "-c", "user.email=a@b", "-c", "user.name=t", *a], check=True, capture_output=True)
        g("init", "-q"); open(os.path.join(r, "test_a.py"), "w").write("def test_x():\n    assert 1\n    assert 2\n"); g("add", "."); g("commit", "-qm", "i"); p0 = checks.tests_weakened(r)["result"]; open(os.path.join(r, "test_a.py"), "w").write("import pytest\n@pytest.mark.skip\ndef test_x():\n    assert 1\n"); p1 = checks.tests_weakened(r)["result"]; return p0 == "pass" and p1 == "fail", dict(clean="pass", weakened="fail")
    guard("validator/tests-weakened", "tested", t_tw)
    def t_research():
        d = W("site"); os.makedirs(d, exist_ok=True); open(os.path.join(d, "p.html"), "w").write("<html><body><p>The quick brown fox jumps over the lazy dog.</p></body></html>")
        h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=d); h.log_message = lambda *a, **k: None
        srv = socketserver.TCPServer(("127.0.0.1", 0), h); port = srv.server_address[1]; threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            cl = W("claims.json"); json.dump([{"claim": "fox", "url": f"http://127.0.0.1:{port}/p.html", "quote": "quick brown fox jumps"}], open(cl, "w")); good = checks.research(cl)
            json.dump([{"claim": "bad", "url": f"http://127.0.0.1:{port}/p.html", "quote": "purple elephant"}], open(cl, "w")); bad = checks.research(cl)
        finally: srv.shutdown()
        return good["result"] == "pass" and bad["result"] == "fail", dict(good=good["summary"], bad=bad["summary"], note="local HTTP server; real fetch path, not an external site")
    guard("validator/research", "tested", t_research)
    guard("workflow/research-quote-verification", "operational", lambda: (out.get("validator/research", {}).get("ok", False), dict(via="local HTTP server; quote present passes, absent fails")))
    guard("workflow/3d-make-and-render", "operational", lambda: (out.get("recipe/blender-python", {}).get("ok", False) and out.get("validator/three-d", {}).get("ok", False), dict(via="blender script -> obj -> geometry + render")))
    def t_spectacle():
        o = W("desk.png"); r = rr("recipe/spectacle-screenshot", {"output": o}, roots, 40)
        from PIL import Image
        im = Image.open(o).convert("RGB"); size = im.size; colors = len(set(im.resize((64, 36)).getdata())); im.close(); os.unlink(o)   # privacy: keep only statistics
        return r["status"] == "ok" and size[0] >= 640 and colors > 2, dict(size=size, distinct_colors=colors, note="image deleted after statistics")
    guard("recipe/spectacle-screenshot", "tested", t_spectacle)
    def t_pptx():
        from pptx import Presentation; from pptx.util import Inches
        p = Presentation(); s = p.slides.add_slide(p.slide_layouts[1]); s.shapes.title.text = "Keel Deck Title"; s.placeholders[1].text = "Slide body: 4,300 units"; f = W("deck.pptx"); p.save(f)
        v = checks.doc(f, expect_text=["Keel Deck Title", "4,300 units"]); b = W("badtext.pptx"); open(b, "w").write("x"); bad = checks.doc(b)
        return v["result"] == "pass" and bad["result"] == "fail", dict(pages=v["details"]["pages"], check=v["summary"], junk=bad["summary"])
    guard("workflow/presentation-make-and-render", "operational", t_pptx)
    # ---- second-generation validators and executables
    from keel import checks2, media
    def t_sub():
        good = W("g.srt"); open(good, "w").write("1\n00:00:00,000 --> 00:00:01,800\nHello there\n\n2\n00:00:01,900 --> 00:00:03,000\nSecond line\n")
        bad = W("b.srt"); open(bad, "w").write("1\n00:00:00,000 --> 00:00:02,000\nHello there\n\n2\n00:00:01,000 --> 00:00:03,000\nOverlap\n")
        a = checks2.subtitle(good); b = checks2.subtitle(bad); return a["result"] == "pass" and b["result"] == "fail", dict(good=a["summary"], bad=b["summary"])
    guard("validator/subtitle", "tested", t_sub)
    def t_img():
        a = checks2.image(png, min_w=300, min_h=200); b = checks2.image(png, min_w=900); return a["result"] == "pass" and b["result"] == "fail", dict(good=a["summary"], small=b["summary"])
    guard("validator/image", "tested", t_img)
    def t_geo():
        cube = W("c.obj"); v = [(0,0,0),(1,0,0),(1,1,0),(0,1,0),(0,0,1),(1,0,1),(1,1,1),(0,1,1)]; f = [(1,3,2),(1,4,3),(5,6,7),(5,7,8),(1,2,6),(1,6,5),(2,3,7),(2,7,6),(3,4,8),(3,8,7),(4,1,5),(4,5,8)]
        open(cube, "w").write("\n".join(f"v {a} {b} {c}" for a, b, c in v) + "\n" + "\n".join(f"f {a} {b} {c}" for a, b, c in f) + "\n")
        open_ = W("o.obj"); open(open_, "w").write("\n".join(f"v {a} {b} {c}" for a, b, c in v) + "\n" + "\n".join(f"f {a} {b} {c}" for a, b, c in f[:-2]) + "\n")
        a = checks2.geometry(cube, bbox=[1, 1, 1]); b = checks2.geometry(open_); return a["result"] == "pass" and b["result"] == "fail", dict(cube=a["summary"], open=b["summary"])
    guard("validator/geometry", "tested", t_geo)
    def t_data():
        c = W("d.csv"); open(c, "w").write("id,v\n1,a\n2,b\n2,c\n"); a = checks2.data(c, key="id"); b = checks2.data(c, key="id", required=["zzz"]); return a["result"] == "fail" and b["result"] == "fail" and checks2.data(c, required=["id", "v"])["result"] == "pass", dict(dup=a["summary"])
    guard("validator/data", "tested", t_data)
    def t_stubs():
        r = W("repo"); os.makedirs(r, exist_ok=True); g = lambda *a: subprocess.run(["git", "-C", r, *a], check=True, capture_output=True)
        g("init", "-q"); open(os.path.join(r, "a.py"), "w").write("def f():\n    return 1\n"); g("add", "."); g("-c", "user.email=a@b", "-c", "user.name=t", "commit", "-qm", "i")
        open(os.path.join(r, "a.py"), "w").write("def f():\n    return 1\ndef g():\n    raise NotImplementedError\n"); bad = checks2.stubs(r); open(os.path.join(r, "a.py"), "w").write("def f():\n    return 1\ndef g():\n    return 2\n"); good = checks2.stubs(r)
        return bad["result"] == "fail" and good["result"] == "pass", dict(bad=bad["summary"])
    guard("validator/stubs", "tested", t_stubs)
    def t_claims():
        wr = lambda n, t: (open(W(n), "w").write(t), W(n))[1]; b = wr("ac_b.txt", "The tool reads files and writes a report."); ok = checks2.added_claims(b, wr("ac_ok.txt", "The tool reads files, then writes a report.")); inj = checks2.added_claims(b, wr("ac_inj.txt", "The tool reads files and writes a report. It cut costs by 40% in 2023 and is the fastest available."))
        return ok["result"] == "pass" and inj["result"] == "fail", dict(good=ok["summary"], inj=inj["summary"])
    guard("validator/added-claims", "tested", t_claims)
    def t_http():
        d = W("www"); os.makedirs(d, exist_ok=True); open(os.path.join(d, "x.json"), "w").write("{}")
        h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=d); srv = socketserver.TCPServer(("127.0.0.1", 0), h); threading.Thread(target=srv.serve_forever, daemon=True).start(); port = srv.server_address[1]
        try: a = checks2.http_contract(f"http://127.0.0.1:{port}/x.json", expect_status=200); b = checks2.http_contract(f"http://127.0.0.1:{port}/nope", expect_status=200)
        finally: srv.shutdown()
        return a["result"] == "pass" and b["result"] == "fail", dict(good=a["summary"], missing=b["summary"])
    guard("validator/http-contract", "tested", t_http)
    wav = W("tts.wav"); script = "Keel checks that finished work is real."
    def t_tts():
        r = media.tts(script, wav); return r["result"] == "pass" and r.get("asr_wer", 1) < 0.35, dict(res=r)
    guard("cli/keel-tts", "tested", t_tts)
    def t_cap():
        srt = media.captions(wav, W("tts")); sp = W("script.txt"); open(sp, "w").write(script); a = checks2.subtitle(srt, media=wav, script=sp, wer_max=0.35); return a["result"] == "pass", dict(check=a["summary"])
    guard("cli/keel-captions", "tested", t_cap)
    def t_avsync():
        vid = W("sync.mp4"); subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=320x240:d=5", "-i", wav, "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", vid], check=True)
        srt = W("tts.srt"); a = checks2.av_sync(vid, srt, max_offset_ms=1500); late = W("late.srt"); txt = open(srt).read().replace("00:00:00,000", "00:00:03,500"); open(late, "w").write(txt); b = checks2.av_sync(vid, late, max_offset_ms=500)
        return a["result"] == "pass" and b["result"] == "fail", dict(good=a["summary"], late=b["summary"])
    guard("validator/av-sync", "tested", t_avsync)
    def t_scholar():
        a = media.scholar(doi="10.1038/nature14539"); b = media.scholar(doi="10.9999/not-a-real-doi-xyz")
        return a["ok"] and a["work"]["year"] == 2015 and not b["ok"], dict(title=a.get("work", {}).get("title"), bogus_ok=b["ok"])
    guard("cli/keel-scholar", "tested", t_scholar)
    def t_pw():
        import shutil as sh; port = 0; d = W("pw"); os.makedirs(d + "/.playwright", exist_ok=True)
        open(d + "/f.html", "w").write("<!doctype html><title>T</title><label>Name <input id=n></label><button onclick=\"document.getElementById('r').textContent='Hello '+document.getElementById('n').value\">Go</button><p id=r></p>")
        ch = os.path.realpath(sh.which("google-chrome") or sh.which("chromium") or ""); open(d + "/.playwright/cli.config.json", "w").write(json.dumps({"browser": {"browserName": "chromium", "launchOptions": {"executablePath": ch, "headless": True, "args": ["--no-sandbox"]}}}))
        srv = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=d)); threading.Thread(target=srv.serve_forever, daemon=True).start(); port = srv.server_address[1]
        run = lambda *a: subprocess.run(["playwright-cli", "-s=keelverify", *a], cwd=d, capture_output=True, text=True, timeout=90)
        try:
            run("open", f"http://127.0.0.1:{port}/f.html"); snap = run("snapshot").stdout; import re as _re
            ref_in = _re.search(r'textbox[^\n]*\[ref=(e\d+)\]', snap)[1]; ref_bt = _re.search(r'button "Go" \[ref=(e\d+)\]', snap)[1]
            run("fill", ref_in, "Ada"); run("click", ref_bt); after = run("snapshot").stdout
        finally: run("close"); srv.shutdown()
        return "Hello Ada" in after, dict(ref_in=ref_in, flow="open-snapshot-fill-click-snapshot")
    guard("cli/playwright-cli", "tested", t_pw)
    # ---- cli
    guard("cli/ffmpeg", "tested", lambda: (os.path.exists(src) and out.get("recipe/video-to-mp4", {}).get("ok", False), dict(via="used by multiple verified recipes")))
    guard("cli/git", "tested", lambda: (out.get("validator/tests-weakened", {}).get("ok", False), dict(via="git init/commit/diff in tests-weakened validator")))
    guard("cli/python-science", "tested", lambda: (out.get("recipe/python-script", {}).get("ok", False), dict(via="pandas+scipy regression recovered known slope")))
    return out

if __name__ == "__main__":
    w = tempfile.mkdtemp(prefix="keel-verify-"); res = run_all(w)
    for k, v in sorted(res.items()): print(("OK  " if v["ok"] else "FAIL"), v["stage"], k, json.dumps(v["evidence"])[:140])
