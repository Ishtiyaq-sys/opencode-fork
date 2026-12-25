#!/usr/bin/env bash
# Installs the Keel plugin into your normal Claude Code via a local marketplace. Backs up ~/.claude/settings.json and plugin metadata first. Reversible with uninstall.sh.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; BK="$HOME/.claude/keel-backups/$(date +%Y%m%d-%H%M%S)"; mkdir -p "$BK"
for f in settings.json settings.local.json plugins/installed_plugins.json plugins/known_marketplaces.json; do [ -f "$HOME/.claude/$f" ] && { mkdir -p "$BK/$(dirname $f)"; cp -p "$HOME/.claude/$f" "$BK/$f"; }; done
echo "backup: $BK"; echo "$BK" > "$HOME/.claude/keel-backups/LATEST"
MP="$HERE/dist/marketplace"; "$HERE/scripts/package.sh" >/dev/null
claude plugin marketplace add "$MP"
claude plugin install keel@keel-local
echo "Installed. Restart Claude Code. Kill switch: KEEL_DISABLE=1 claude ... ; full removal: $HERE/uninstall.sh"
echo "Note: set KEEL_HOME/KEEL_SKILLS_DIR in your shell profile if you used non-default locations."
