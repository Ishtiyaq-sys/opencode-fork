#!/usr/bin/env bash
# Phase 3 acceptance with repeatable fixtures (M21): every W scenario of the contract mapped to the test files that
# exercise it with scripted models and real stores, each file run in full (no test-name filter), with exact counts.
# Live behaviour (real models, a real terminal, OAuth, a desktop) is checked by scripts/live-phase3-omniroute.sh and the
# manual checklist; server-level behaviour by scripts/acceptance-phase3.sh.
#   scripts/acceptance-fixtures.sh            # all scenarios
#   scripts/acceptance-fixtures.sh W38 W44    # some
# A report is written to scripts/acceptance-fixtures.report.txt.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPORT="$ROOT/scripts/acceptance-fixtures.report.txt"
export TMPDIR="${TMPDIR:-/tmp}"
mkdir -p "$TMPDIR/acceptance-fixtures/hh"
export OPENCODE_HARNESS_HOME="$TMPDIR/acceptance-fixtures/hh"

# Scenario | package | test files (without .test.ts), space separated
MATRIX='W01|core|orchestration-run session-runner
W02|core|orchestration-fanout orchestration-workspace
W03|core|knowledge-index project-intelligence context-intelligence
W04|core|npm environment-scan
W05|core|orchestration-recovery orchestration-failure
W06|core|session-background durable-tool-restart orchestration-resume
W07|core|research orchestration-citation orchestration-evidence
W09|core|artifact-visual
W10|core|artifact-generators
W12|core|sheet-check artifact-selective
W13|core|artifact-format artifact-registry
W14|core|mcp-plan mcp-presets tool-mcp-pin
W15|core|integration-apps integration
W16|core|browser-attach browser-idle
W17|core|laptop/input laptop/refs laptop/injection
W18|core|skill-discovery skill-runtime skill-pool
W19|core|orchestration-agent-manager orchestration-registry orchestration-capability-registry
W20|core|model-resolver session-model-request
W21|core|session-runner-retry
W22|core|session-compaction compaction-original-request
W23|core|session-runner-tool-events orchestration-recovery-intelligence
W24|core|orchestration-escalation
W25|core|session-store session-projector
W26|core|state-replay
W27|core|evolution-recover
W28|core|orchestration-phase3 session-run-coordinator
W29|core|runtime-scheduler job
W30|core|session-inbox-plan learning
W31|core|orchestration-contract orchestration-executive
W32|core|knowledge-index
W33|core|file-journal
W34|core|context-workspace
W35|core|context-intelligence session-compaction
W36|core|learning-procedures
W38|core|control
W39|core|harness-backup
W44|core|evolution-development evolution-mission
W45|core|evolution-runtime
W46|core|persistent-pty-session
W48|core|evolution-verification
W49|server|evolution
W50|core|evolution-release
W53|core|evolution-release
W54|core|evolution-recover'

wanted=" $* "
: > "$REPORT"
say() { printf '%s\n' "$1" | tee -a "$REPORT"; }
say "Phase 3 fixture acceptance — $(date -Is) — $(cd "$ROOT" && git rev-parse --short HEAD)"
declare -A seen
total_pass=0; total_fail=0; total_skip=0; failed_files=()
while IFS='|' read -r scenario package files; do
  [ "$#" -gt 0 ] && [[ "$wanted" != *" $scenario "* ]] && continue
  line="$scenario"
  for file in $files; do
    key="$package/$file"
    if [ -z "${seen[$key]:-}" ]; then
      out=$(cd "$ROOT/packages/$package" && OPENROUTER_API_KEY= timeout 900 bun test "test/$file.test.ts" --timeout 60000 2>&1)
      p=$(printf '%s' "$out" | grep -oE '^ *[0-9]+ pass' | grep -oE '[0-9]+' | tail -1); f=$(printf '%s' "$out" | grep -oE '^ *[0-9]+ fail' | grep -oE '[0-9]+' | tail -1); s=$(printf '%s' "$out" | grep -oE '^ *[0-9]+ skip' | grep -oE '[0-9]+' | tail -1)
      p=${p:-0}; f=${f:-0}; s=${s:-0}
      [ "$p" = 0 ] && [ "$f" = 0 ] && f=1
      seen[$key]="$p/$f/$s"
      total_pass=$((total_pass+p)); total_fail=$((total_fail+f)); total_skip=$((total_skip+s))
      if [ "$f" != 0 ]; then failed_files+=("$key"); printf '%s\n' "$out" | grep -E '^\(fail\)' | sed "s|^|      $key: |" >> "$REPORT"; fi
    fi
    line="$line  $key ${seen[$key]}"
  done
  say "$line"
done <<< "$MATRIX"
say ""
say "Totals (pass/fail/skip, each file counted once): $total_pass / $total_fail / $total_skip"
[ ${#failed_files[@]} -eq 0 ] && say "No failing file." || say "Files with failures: ${failed_files[*]}"
