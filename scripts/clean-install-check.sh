#!/usr/bin/env bash
# Installs this commit as a new person would: a fresh clone and an empty home, on this Linux computer. Your own install, settings and service are not touched.
#   scripts/clean-install-check.sh [folder]     default: a new folder under /var/tmp (about 6 GB; it is left there for you to look at)
set -euo pipefail
cd "$(dirname "$0")/.."
T=${1:-$(mktemp -d /var/tmp/oc-clean-XXXX)}
mkdir -p "$T"/{home,config,data,state,cache,run,project}
chmod 700 "$T/run"
CACHE=$(bun pm cache)
git clone -q . "$T/src"
clean() {
  env -i PATH="$T/home/.opencode/bin:$PATH" HOME="$T/home" XDG_CONFIG_HOME="$T/config" XDG_DATA_HOME="$T/data" XDG_STATE_HOME="$T/state" XDG_CACHE_HOME="$T/cache" \
    XDG_RUNTIME_DIR="$T/run" OPENCODE_HARNESS_HOME="$T/home/.opencode-harness" BUN_INSTALL_CACHE_DIR="$CACHE" LANG=C.UTF-8 SHELL=/bin/bash TERM="${TERM:-xterm}" USER="$USER" "$@"
}
trap 'clean "$T/home/.opencode/bin/opencode" service stop >/dev/null 2>&1 || true' EXIT
# A service of your own may hold the usual port.
mkdir -p "$T/config/opencode"
echo "{\"port\": $((20000 + RANDOM % 20000))}" >"$T/config/opencode/service-local.json"
BEGAN=$SECONDS
clean "$T/src/scripts/install-harness.sh"
echo "installed in $((SECONDS - BEGAN)) s"
FAILED=0
check() { if "${@:2}" >"$T/last.txt" 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; tail -n 5 "$T/last.txt" | sed 's/^/      /'; FAILED=1; fi; }
OC=$T/home/.opencode/bin/opencode
check "the program starts" clean "$OC" --version
check "the service answers" clean "$OC" service status
check "the program is found by name" clean bash -c "command -v opencode"
check "its folders are the new ones" bash -c "[ -f '$T/data/opencode/opencode-local.db' ]"
check "a version to go back to is recorded" bash -c "ls '$T/home/.opencode-harness/versions' | grep -q hv_"
check "the database is whole" bun -e "import { Database } from 'bun:sqlite'; const r = new Database('$T/data/opencode/opencode-local.db', { readonly: true }).query('pragma integrity_check').get(); if (r.integrity_check !== 'ok') process.exit(1)"
echo "Left for you to look at: $T"
exit "$FAILED"
