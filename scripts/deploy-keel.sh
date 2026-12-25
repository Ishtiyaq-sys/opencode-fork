#!/usr/bin/env bash
# Deploys the OpenCode side of the Keel integration. Run it yourself, in your own terminal (it writes ~/.config/opencode).
# OpenCode runs from this checkout, so the code is deployed once the background service restarts onto it.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
CFG="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
stamp="$(date +%Y%m%d%H%M%S)"
mkdir -p "$CFG"
[ -f "$CFG/keel-orchestration.md" ] && cp "$CFG/keel-orchestration.md" "$CFG/keel-orchestration.md.$stamp.bak"
cp "$HERE/scripts/keel-orchestration.md" "$CFG/keel-orchestration.md"
# The old external adapter ran a second, weaker gate and set no session identity; the native plugin replaces it.
if [ -f "$CFG/plugins/keel.js" ]; then
  mv "$CFG/plugins/keel.js" "$CFG/plugins/keel.js.$stamp.disabled"
  echo "old adapter moved aside: plugins/keel.js.$stamp.disabled"
fi
echo "Restart OpenCode's background service so the running process loads this checkout:"
echo "  opencode service restart    (or stop, then start)"
echo "Verify from packages/core: bun test orchestration-keel   (KEEL_BIN=<launcher> also exercises the live launcher)"
echo "Keel 0.3.0 adds 'keel api'; the installed 0.2.0 runtime still works through 'keel find'."
