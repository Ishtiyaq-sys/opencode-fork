#!/bin/sh
# Opt-in executable tools for Keel: isolated Python venv (piper-tts, duckdb, polars, sympy, trimesh, pint, python-docx, pymupdf, scenedetect, genanki, fastembed),
# whisper.cpp ggml model and a Piper voice (sha256-verified), and the Playwright CLI (user-level npm). No sudo, nothing outside $KEEL_HOME and the user npm prefix.
set -e
: "${KEEL_HOME:=$HOME/.local/share/keel}"; mkdir -p "$KEEL_HOME/models" "$KEEL_HOME/voices"
WHISPER_SHA=a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002
VOICE_SHA=5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f
VOICE_JSON_SHA=efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0
get(){ # url dest sha
  if [ -f "$2" ] && [ "$(sha256sum "$2" | cut -d' ' -f1)" = "$3" ]; then echo "ok (cached) $2"; return; fi
  curl -fsSL -o "$2.part" "$1" && [ "$(sha256sum "$2.part" | cut -d' ' -f1)" = "$3" ] && mv "$2.part" "$2" && echo "ok $2" || { rm -f "$2.part"; echo "CHECKSUM/DOWNLOAD FAILED for $1" >&2; return 1; }; }
if command -v uv >/dev/null; then
  [ -x "$KEEL_HOME/venv-tools/bin/python" ] || uv venv --python 3.13 "$KEEL_HOME/venv-tools"
  uv pip install --python "$KEEL_HOME/venv-tools/bin/python" piper-tts==1.8.0 duckdb polars sympy trimesh pint python-docx pymupdf scenedetect genanki fastembed pillow numpy pyyaml
else echo "uv missing: python tools skipped (https://docs.astral.sh/uv/)"; fi
get https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin "$KEEL_HOME/models/ggml-base.en.bin" $WHISPER_SHA
V=https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium
get $V/en_US-lessac-medium.onnx "$KEEL_HOME/voices/en_US-lessac-medium.onnx" $VOICE_SHA
get $V/en_US-lessac-medium.onnx.json "$KEEL_HOME/voices/en_US-lessac-medium.onnx.json" $VOICE_JSON_SHA
if command -v npm >/dev/null && ! command -v playwright-cli >/dev/null; then npm install -g @playwright/cli@0.1.25 || echo "playwright-cli install failed (needs a writable npm prefix)"; fi
echo "tools ready. Playwright needs a Chrome/Chromium: see skills/keel/references/browser.md"
