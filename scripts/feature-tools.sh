#!/usr/bin/env bash
# Installs the programs that single features use. OpenCode works without them; a feature whose program is missing says so.
#   scripts/feature-tools.sh              shows what is missing and asks
#   scripts/feature-tools.sh --yes        asks nothing
#   scripts/feature-tools.sh --dry-run    changes nothing
set -euo pipefail
YES=0 DRY=0
for arg in "$@"; do
  case "$arg" in
    --yes | -y) YES=1 ;;
    --dry-run) DRY=1 ;;
    -h | --help) sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $arg (see --help)" >&2; exit 2 ;;
  esac
done
have() { command -v "$1" >/dev/null 2>&1; }
NODE_MIN=22.22.2
export PATH="$HOME/.local/bin:$PATH"

# command | what needs it | apt | dnf | pacman | zypper ("-": not in its own packages)
TOOLS="
xz|unpacking|xz-utils|xz|xz|xz
ffmpeg|video and audio|ffmpeg|ffmpeg-free|ffmpeg|ffmpeg
pdftotext|PDF|poppler-utils|poppler-utils|poppler|poppler-tools
gs|checking for text off a PDF page|ghostscript|ghostscript|ghostscript|ghostscript
soffice|Word, Excel and slides|libreoffice|libreoffice|libreoffice-fresh|libreoffice
pandoc|documents from text|pandoc|pandoc|pandoc-cli|pandoc
typst|typeset PDF|-|-|typst|-
magick|pictures|imagemagick|ImageMagick|imagemagick|ImageMagick
tesseract|text on the screen|tesseract-ocr|tesseract|tesseract tesseract-data-eng|tesseract-ocr
openscad|CAD models|openscad|openscad|openscad|openscad
espeak-ng|speaking aloud|espeak-ng|espeak-ng|espeak-ng|espeak-ng
notify-send|notices on the desktop|libnotify-bin|libnotify|libnotify|libnotify-tools
wl-copy|clipboard (Wayland)|wl-clipboard|wl-clipboard|wl-clipboard|wl-clipboard
grim|screen pictures (Wayland)|grim|grim|grim|grim
xclip|clipboard (X11)|xclip|xclip|xclip|xclip
xdotool|mouse and keys (X11)|xdotool|xdotool|xdotool|xdotool
wmctrl|windows (X11)|wmctrl|wmctrl|wmctrl|wmctrl
adb|Android phones|adb|android-tools|android-tools|android-tools
"
if have apt-get; then MANAGER="apt-get install -y --no-install-recommends"; COLUMN=3
elif have dnf; then MANAGER="dnf install -y"; COLUMN=4
elif have pacman; then MANAGER="pacman -S --needed --noconfirm"; COLUMN=5
elif have zypper; then MANAGER="zypper --non-interactive install"; COLUMN=6
else MANAGER="" COLUMN=1
fi
AS=""
[ "$(id -u)" = 0 ] || AS="sudo "

present() { have "$1" || { [ "$1" = magick ] && have convert; }; }
node_ok() { have node && [ "$(printf '%s\n%s\n' "$NODE_MIN" "$(node --version | tr -d v)" | sort -V | head -n 1)" = "$NODE_MIN" ]; }

PACKAGES=() MANUAL=() TYPST=0
while IFS='|' read -r tool what rest; do
  [ -n "$tool" ] || continue
  if present "$tool"; then continue; fi
  name="$(printf '%s|%s|%s\n' "$tool" "$what" "$rest" | cut -d'|' -f"$COLUMN")"
  echo "missing: $tool ($what)"
  if [ -z "$MANAGER" ] || [ "$name" = - ]; then [ "$tool" = typst ] || MANUAL+=("$tool ($what)"); continue; fi
  read -r -a names <<<"$name"
  PACKAGES+=("${names[@]}")
done <<<"$TOOLS"
have typst || [ "$COLUMN" = 5 ] || TYPST=1
have uv || echo "missing: uv (CAD geometry and spreadsheets)"
node_ok || echo "missing: Node.js $NODE_MIN or later (/omniroute)"
if [ ${#PACKAGES[@]} -eq 0 ] && [ "$TYPST" = 0 ] && have uv && node_ok; then echo "All there."; exit 0; fi
[ "$DRY" = 0 ] || { [ ${#PACKAGES[@]} -eq 0 ] || echo "    $AS$MANAGER ${PACKAGES[*]}"; exit 0; }
if [ "$YES" = 0 ]; then
  answer=""
  read -r -p "Install them (up to 2 GB)? [y/N] " answer || true
  case "$answer" in y | Y | yes) ;; *) echo "Left out. Later: scripts/feature-tools.sh"; exit 0 ;; esac
fi

FAILED=()
if [ ${#PACKAGES[@]} -gt 0 ]; then
  [ "$COLUMN" != 3 ] || ${AS}apt-get update -q
  # shellcheck disable=SC2086
  if ! $AS$MANAGER "${PACKAGES[@]}"; then
    # One name a distribution does not have must not keep the others out.
    for name in "${PACKAGES[@]}"; do $AS$MANAGER "$name" || FAILED+=("$name"); done
  fi
fi
if [ "$TYPST" = 1 ]; then
  BOX="$(mktemp -d)"
  mkdir -p "$HOME/.local/bin"
  { curl -fsSL "https://github.com/typst/typst/releases/latest/download/typst-$(uname -m)-unknown-linux-musl.tar.xz" -o "$BOX/typst.tar.xz" &&
    tar -xJf "$BOX/typst.tar.xz" -C "$BOX" --strip-components=1 && install -m 755 "$BOX/typst" "$HOME/.local/bin/typst"; } || FAILED+=(typst)
  rm -rf "$BOX"
fi
if ! have uv; then curl -LsSf https://astral.sh/uv/install.sh | env UV_NO_MODIFY_PATH=1 sh || FAILED+=(uv); fi
if ! node_ok; then
  case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) ARCH="" ;; esac
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
  FROM=https://nodejs.org/dist/latest-v22.x
  if [ -n "$ARCH" ] && curl -fsSL "$FROM/SHASUMS256.txt" -o "$WORK/sums" && LINE="$(grep "linux-$ARCH.tar.gz\$" "$WORK/sums")" &&
    FILE="${LINE##* }" && curl -fsSL "$FROM/$FILE" -o "$WORK/$FILE" && (cd "$WORK" && printf '%s\n' "$LINE" | sha256sum -c --quiet); then
    mkdir -p "$HOME/.local/share/node22" "$HOME/.local/bin"
    tar -xzf "$WORK/$FILE" -C "$HOME/.local/share/node22" --strip-components=1
    for name in node npm npx; do ln -sf "$HOME/.local/share/node22/bin/$name" "$HOME/.local/bin/$name"; done
    echo "Node.js $(node --version) is in ~/.local/share/node22"
  else
    FAILED+=("Node.js $NODE_MIN")
  fi
fi
[ ${#MANUAL[@]} -eq 0 ] || printf 'not in the packages of this distribution: %s\n' "${MANUAL[@]}"
[ ${#FAILED[@]} -eq 0 ] || { printf 'not installed: %s\n' "${FAILED[@]}" >&2; exit 1; }
