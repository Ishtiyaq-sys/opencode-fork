#!/usr/bin/env bash
# Installs the workspace's packages exactly as bun.lock has them. scripts/install-harness.sh runs it; it can also run alone.
# ghostty-web (the terminal of the web and desktop apps) is an archive from codeload.github.com. Where a network blocks that
# download but allows git, the same commit is fetched with git and installed from there, and the package.json files and bun.lock are
# put back afterwards, so the folder stays clean for ./update.sh.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
cd "$HERE"
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT

# A connection that dies (sleep, another network) leaves bun waiting for ever. What was downloaded is kept, so another try is short.
for try in 1 2 3; do
  if timeout 600 bun install --frozen-lockfile 2>&1 | tee "$LOG"; then exit 0; fi
  # A refused download does not change on a second try.
  grep -q 'ghostty-web' "$LOG" && break
  echo 'Trying again: the download stopped or failed' >&2
done

hint() {
  echo "The packages were not installed. See docs/troubleshooting.md, section \"bun install fails on ghostty-web behind a firewall\"," >&2
  echo "or https://github.com/Ishtiyaq-sys/opencode-fork/blob/main/docs/troubleshooting.md" >&2
  exit 1
}
grep -q 'ghostty-web' "$LOG" || hint

REF="$(sed -n 's#.*"ghostty-web": "https://codeload.github.com/anomalyco/ghostty-web/tar.gz/\([0-9a-f]\{40\}\)".*#\1#p' packages/app/package.json)"
[ -n "$REF" ] || hint
DIR="${OPENCODE_GHOSTTY_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/opencode-harness/ghostty-web-$REF}"
if [ -n "${OPENCODE_GHOSTTY_DIR:-}" ]; then
  # A copy brought over by hand, from a network that could reach GitHub.
  [ -f "$DIR/package.json" ] || { echo "OPENCODE_GHOSTTY_DIR=$DIR has no package.json" >&2; hint; }
  echo "ghostty-web could not be downloaded; using the copy in $DIR" >&2
elif [ "$(git -C "$DIR" rev-parse HEAD 2>/dev/null || true)" != "$REF" ]; then
  echo "ghostty-web could not be downloaded; fetching the same commit with git into $DIR" >&2
  rm -rf "$DIR.partial"
  mkdir -p "$DIR.partial"
  git -C "$DIR.partial" init -q
  git -C "$DIR.partial" fetch -q --depth 1 https://github.com/anomalyco/ghostty-web "$REF" || { rm -rf "$DIR.partial"; hint; }
  git -C "$DIR.partial" checkout -q FETCH_HEAD
  rm -rf "$DIR"
  mv "$DIR.partial" "$DIR"
fi

# The two packages that use it point at that copy for one install. package.json files and bun.lock are put back when this ends.
FILES=(bun.lock packages/app/package.json packages/gui-plugins/package.json)
SAVED="$(mktemp -d)"
tar -cf "$SAVED/files.tar" "${FILES[@]}"
restore() { tar -xf "$SAVED/files.tar" -C "$HERE"; rm -rf "$SAVED" "$LOG"; }
trap restore EXIT
sed -i "s#\"ghostty-web\": \"https://codeload.github.com/anomalyco/ghostty-web/tar.gz/$REF\"#\"ghostty-web\": \"file:$DIR\"#" packages/app/package.json packages/gui-plugins/package.json
# Not frozen: the changed address changes what bun.lock would say.
timeout 600 bun install || hint
echo "Installed, with ghostty-web from $DIR." >&2
