#!/usr/bin/env bash
# A short set of live tasks on Claude Haiku. Run it before a merge: it ends with an error when one fails.
#   scripts/quality-gate.sh              the short set
#   scripts/quality-gate.sh <task ...>   chosen tasks of scripts/acceptance-workloads.ts
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${OMNIROUTE_API_KEY:-}" ] && [ -f .env ]; then
  OMNIROUTE_API_KEY=$(sed -n 's/^OPENCODE_MAX_OMNIROUTE_APIKEY=//p' .env | head -n 1 | tr -d "\"'")
fi
: "${OMNIROUTE_API_KEY:?is not set, and .env has no OPENCODE_MAX_OMNIROUTE_APIKEY}"
export OMNIROUTE_API_KEY
export ACCEPT_MODEL=${ACCEPT_MODEL:-omniroute/cc/claude-haiku-5-5}
export ACCEPT_MODEL_2=${ACCEPT_MODEL_2:-omniroute/cc/claude-haiku-4-5-20251001}
# Not below the home folder: an agent also reads the skills and rules of the folders above a project.
export ACCEPT_HOME=${ACCEPT_HOME:-/var/tmp/oc-quality-gate}
[ $# -gt 0 ] || set -- direct multi-file keeps-knowledge owner-scope owner-many-parts
exec systemd-run --user --scope --quiet -p MemoryMax=5G bun scripts/acceptance-workloads.ts "$@"
