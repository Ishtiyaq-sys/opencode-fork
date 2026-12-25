#!/usr/bin/env bash
# The steps only the owner can run, in order, with one combined report. Run in your own terminal:  scripts/finish.sh
#  1 pin the enabled MCP servers (backup kept)  2 deploy the Keel files  3 restart the background service
#  4 doctor  5 live multi-repo check  6 Keel live smoke test.   The report is scripts/finish.report.txt.
set -u
cd "$(dirname "$0")/.." || exit 1
REPORT="$PWD/scripts/finish.report.txt"
: > "$REPORT"
step() { printf '\n==== %s\n' "$1" | tee -a "$REPORT"; }
run() { "$@" 2>&1 | tee -a "$REPORT"; return "${PIPESTATUS[0]}"; }

step "1 pin MCP servers"
run bun scripts/pin-mcp.ts

step "2 deploy Keel files"
run scripts/deploy-keel.sh

step "3 restart the background service"
run opencode service restart
for _ in $(seq 1 30); do opencode service status >/dev/null 2>&1 && break; sleep 2; done
run opencode service status

step "4 harness doctor"
run bun scripts/harness-doctor.ts

step "5 live multi-repository check"
run scripts/live-verify.sh

step "6 Keel live smoke test"
run scripts/keel-live-smoke.sh

step "summary"
grep -E '^(PASS|FAIL|WARN|----)' "$REPORT" | grep -vE '^PASS' | tee -a "$REPORT"
echo "full report: $REPORT"
