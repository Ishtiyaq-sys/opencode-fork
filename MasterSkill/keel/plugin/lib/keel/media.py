"""Executable media/research helpers used by `keel tts|captions|scholar`. Heavy dependencies live in $KEEL_HOME/venv-tools (never imported into hooks). argv-only subprocesses; sha256-pinned model downloads."""
import os, re, json, subprocess, hashlib, urllib.request, urllib.parse, shutil, tempfile
from . import paths, checks
def _h(): return paths.home()
def _tools_py(): p = os.path.join(_h(), "venv-tools", "bin", "python"); return p if os.path.exists(p) else None
class MediaError(Exception): pass

def tts(text, out, voice=None):
    """Piper (CPU) text-to-speech -> WAV. Verifies decode + duration; returns evidence including an ASR round-trip WER when whisper is available."""
    py = _tools_py(); voice = voice or os.path.join(_h(), "voices", "en_US-lessac-medium.onnx")
    if not py or not os.path.exists(voice): raise MediaError("Piper not set up: run `keel setup-tools` (installs piper-tts into venv-tools and downloads a voice)")
    out = os.path.realpath(out); os.makedirs(os.path.dirname(out), exist_ok=True)
    r = subprocess.run([py, "-m", "piper", "-m", voice, "-f", out], input=text, capture_output=True, text=True, timeout=300)
    if r.returncode or not os.path.exists(out): raise MediaError("piper failed: " + r.stderr[-300:])
    tmp = out + ".norm.wav"                      # Piper peaks at 0 dBFS; normalise to -16 LUFS / -1.5 dBTP so the audio validator's clipping check is meaningful
    r2 = subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", out, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "22050", tmp], capture_output=True, text=True)
    if r2.returncode == 0: os.replace(tmp, out)
    info = checks.audio(out); res = dict(output=out, audio=info["summary"], result=info["result"])
    if shutil.which("whisper-cli") and glob_model():
        try:
            srt = captions(out, os.path.splitext(out)[0] + ".check"); from . import checks2
            heard = " ".join(t for _, _, t in checks2.parse_srt(open(srt).read())); res["asr_wer"] = round(checks2._wer(text, heard), 3)
        except MediaError as e: res["asr_error"] = str(e)
    return res
def glob_model(name="ggml-base.en.bin"):
    p = os.path.join(_h(), "models", name); return p if os.path.exists(p) and os.path.getsize(p) > 10_000_000 else None
def captions(audio, out_base, model=None, ):
    """whisper.cpp -> <out_base>.srt (audio/video of any format; converted to 16 kHz mono first)."""
    model = model or glob_model()
    if not model or not shutil.which("whisper-cli"): raise MediaError("whisper.cpp model missing: run `keel setup-tools`")
    with tempfile.TemporaryDirectory(dir=_h()) as td:
        wav = os.path.join(td, "a.wav"); r = subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", audio, "-vn", "-ac", "1", "-ar", "16000", wav], capture_output=True, text=True)
        if r.returncode: raise MediaError("ffmpeg: " + r.stderr[-200:])
        r = subprocess.run(["whisper-cli", "-m", model, "-f", wav, "-osrt", "-of", os.path.realpath(out_base), "-np"], capture_output=True, text=True, timeout=1800)
        if r.returncode: raise MediaError("whisper-cli: " + r.stderr[-300:])
    return os.path.realpath(out_base) + ".srt"

UA = "keel-scholar/0.1 (+local)"
def _get(url, timeout=20):
    checks.url_guard(url)
    rq = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(rq, timeout=timeout) as r: return json.load(r)
def _work(w):
    return dict(title=w.get("title"), year=w.get("publication_year"), doi=(w.get("doi") or "").replace("https://doi.org/", "") or None, venue=((w.get("primary_location") or {}).get("source") or {}).get("display_name"),
                authors=[a["author"]["display_name"] for a in (w.get("authorships") or [])[:6]], cited_by=w.get("cited_by_count"), open_access=(w.get("open_access") or {}).get("oa_url"), id=w.get("id"))
def scholar(query=None, doi=None, limit=5):
    """OpenAlex lookup (free, no key). `doi` returns exactly one work (and confirms it resolves); `query` returns the top matches. Retrieval time recorded."""
    import time
    if doi:
        d = re.sub(r"^(doi:|https?://doi.org/)", "", doi.strip(), flags=re.I)
        try: w = _get("https://api.openalex.org/works/doi:" + urllib.parse.quote(d))
        except Exception as e: return dict(ok=False, doi=d, error=str(e)[:160], retrieved=time.strftime("%Y-%m-%dT%H:%M:%S%z"))
        return dict(ok=True, work=_work(w), retrieved=time.strftime("%Y-%m-%dT%H:%M:%S%z"))
    j = _get("https://api.openalex.org/works?" + urllib.parse.urlencode({"search": query, "per-page": limit}))
    return dict(ok=True, results=[_work(w) for w in j.get("results", [])], retrieved=time.strftime("%Y-%m-%dT%H:%M:%S%z"))
