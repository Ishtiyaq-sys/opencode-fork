#!/usr/bin/env bash
# Build dist/: a local Claude Code marketplace containing the plugin (no research corpus, no dev profile, no caches, no credentials) + a tarball.
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"; VER="$(cat "$HERE/VERSION")"; D="$HERE/dist"; python3 "$HERE/scripts/build_master.py" >/dev/null; rm -rf "$D/marketplace" "$D"/keel-plugin-*.tar.gz*; mkdir -p "$D/marketplace/.claude-plugin" "$D/marketplace/plugins"
rsync -a --exclude '.claude' --exclude '__pycache__' --exclude '*.pyc' --exclude '.venv' "$HERE/plugin/" "$D/marketplace/plugins/keel/"
cp "$HERE/VERSION" "$D/marketplace/plugins/keel/VERSION"; python3 - "$D/marketplace/plugins/keel/.claude-plugin/plugin.json" "$VER" <<'PY'
import json, sys
p, v = sys.argv[1:]; j = json.load(open(p)); j["version"] = v; json.dump(j, open(p, "w"), indent=2)
PY
cp "$HERE/LICENSE" "$HERE/NOTICE.md" "$D/marketplace/plugins/keel/" 2>/dev/null || true
cat > "$D/marketplace/.claude-plugin/marketplace.json" <<JSON
{"name": "keel-local", "description": "Local marketplace for the Keel plugin", "owner": {"name": "local"}, "plugins": [{"name": "keel", "source": "./plugins/keel", "description": "Keel: capability registry, skill gate, task contracts, validators and Code Mode on native Claude Code", "version": "$VER"}]}
JSON
( cd "$D" && tar czf keel-plugin-$VER.tar.gz marketplace && sha256sum keel-plugin-$VER.tar.gz > keel-plugin-$VER.tar.gz.sha256 )
echo "$D/keel-plugin-$VER.tar.gz"
