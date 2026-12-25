#!/usr/bin/env bash
# Keel one-command setup. Safe by default: touches only $KEEL_HOME (default ~/.local/share/keel) and $KEEL_SKILLS_DIR; never uses sudo; never edits ~/.claude unless --install-plugin.
# Usage: ./setup.sh [--home DIR] [--skills-dir DIR] [--verify] [--no-codemode] [--install-plugin] [--tools] [--yes]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; VERIFY=0; CM=1; INSTALL=0;  TOOLS=0
while [ $# -gt 0 ]; do case "$1" in
  --home) export KEEL_HOME="$2"; shift 2;; --skills-dir) export KEEL_SKILLS_DIR="$2"; shift 2;;
  --verify) VERIFY=1; shift;; --no-codemode) CM=0; shift;; --install-plugin) INSTALL=1; shift;; --tools) TOOLS=1; shift;; --yes) shift;;
  -h|--help) sed -n 2,3p "$0"; exit 0;; *) echo "unknown option $1" >&2; exit 2;; esac; done
export KEEL_HOME="${KEEL_HOME:-$HOME/.local/share/keel}"; export KEEL_SKILLS_DIR="${KEEL_SKILLS_DIR:-$HOME/.claude/skills}"; export KEEL_SOURCES="${KEEL_SOURCES:-$KEEL_HOME/sources}"
export PATH="$HERE/plugin/bin:$PATH"; KEEL="$HERE/plugin/bin/keel"
say(){ printf '\n== %s\n' "$*"; }; need(){ command -v "$1" >/dev/null 2>&1; }
say "1/7 Preflight"
MISSING=0
python3 - <<'PY' || { echo "python >= 3.11 required"; exit 1; }
import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)
PY
python3 -c "import yaml" 2>/dev/null || { echo "PyYAML missing: install it (pacman -S python-yaml | apt install python3-yaml | pip install --user pyyaml)"; exit 1; }
need git || { echo "REQUIRED tool missing: git"; MISSING=1; }
[ $INSTALL = 0 ] || need claude || { echo "REQUIRED for --install-plugin: claude"; MISSING=1; }
[ $MISSING = 0 ] || exit 1
if need claude; then echo "claude: $(claude --version 2>&1 | head -1)"; else echo "claude: not installed (fine: Keel then runs as a portable skill in other hosts; see scripts/install.sh)"; fi
HINT(){ echo "  - $1: not found ($2)"; }
for spec in "uv|Code Mode venv; https://docs.astral.sh/uv/" "node|npx-based MCP servers" "ffmpeg|video/audio recipes+validators" "ffprobe|media inspection" "pandoc|docx/epub conversion" "typst|PDF typesetting" "libreoffice|document/xlsx render checks" "pdftoppm|PDF page images (poppler)" "magick|image recipes (ImageMagick)" "google-chrome-stable|web validator/screenshots" "blender|3D validator" "tesseract|OCR" "bwrap|sandboxed third-party runs"; do
  t="${spec%%|*}"; need "$t" || HINT "$t" "${spec#*|}"; done
echo "(optional tools above only disable the matching executable capabilities; they stay 'approved' and are never reported as working)"
say "2/7 Directories"; mkdir -p "$KEEL_HOME"; need claude && mkdir -p "$KEEL_SKILLS_DIR"; echo "KEEL_HOME=$KEEL_HOME"; echo "KEEL_SKILLS_DIR=$KEEL_SKILLS_DIR"
say "3/7 Fetch pinned sources (shallow, license-checked)"; python3 "$HERE/scripts/fetch_sources.py"
say "4/7 Review and approve curated skills (quarantine -> scan -> adapt -> pin)"; python3 "$HERE/scripts/seed_vault.py"
python3 "$HERE/scripts/curate.py" apply | tail -2
if [ $TOOLS = 1 ]; then say "tools: venv, whisper model, Piper voice, Playwright CLI (sha256-verified)"; "$HERE/scripts/setup_tools.sh"; fi
say "5/7 Register executable capabilities"; python3 "$HERE/scripts/register_exec.py" | tail -1
if [ $CM = 1 ]; then say "6/7 Code Mode runtime"; if need uv; then "$KEEL" cm-setup; else echo "uv missing: Code Mode skipped (rest works)"; fi; else say "6/7 Code Mode skipped"; fi
[ -f "$HERE/bench/calibration.json" ] && "$KEEL" calibrate "$HERE/bench/calibration.json" >/dev/null && echo "retrieval thresholds calibrated"
if [ $VERIFY = 1 ]; then say "verify: executing every first-party capability against fixtures"; python3 "$HERE/scripts/verify_exec.py" | tail -45; fi
if [ $INSTALL = 1 ]; then say "plugin install (modifies ~/.claude via the claude CLI; backup first)"; "$HERE/install_plugin.sh"; fi
say "7/7 Doctor"; "$KEEL" doctor || true
cat <<TXT

Done. Next:
  * try it without touching your config:   claude --plugin-dir "$HERE/plugin"     (with KEEL_HOME=$KEEL_HOME)
  * install permanently (backs up first):  $HERE/install_plugin.sh
  * portable skill for Codex/OpenCode/Gemini/etc: $HERE/scripts/install.sh --agents --yes   (then: keel host)
  * remove everything:                     $HERE/uninstall.sh
TXT
