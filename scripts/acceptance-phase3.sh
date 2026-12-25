#!/usr/bin/env bash
# Phase 3 whole-system acceptance at the server level (M21). It makes no model calls and spends no money.
#
# Run it in your own terminal against the running opencode service:
#   ! scripts/acceptance-phase3.sh
# Against an explicit server (for example a scratch one):
#   OPENCODE_ACCEPT_SERVER=http://127.0.0.1:4096 OPENCODE_SERVER_PASSWORD=... scripts/acceptance-phase3.sh
# OPENCODE_BIN overrides the command (default: opencode), e.g. "bun run packages/cli/src/index.ts".
#
# What it changes, and how it puts things back:
#   - creates one manual backup (kept; retention trims old ones), verifies and rehearses it in isolation;
#   - writes one export archive under the harness home and stages it for import (nothing is applied by default);
#   - turns offline mode on and back to what it was;
#   - opens one evolution mission (no authority) and cancels it.
# Opt-in steps that touch real work, off by default:
#   --with-stop    Stop-All on the whole harness (stops running sessions and background work), then resume.
#   --with-import  applies the staged import with "skip" (re-inserts nothing that already exists).
# A report is written to scripts/acceptance-phase3.report.txt; no secrets are printed.
set -u
WITH_STOP=0
WITH_IMPORT=0
for arg in "$@"; do
  case "$arg" in
    --with-stop) WITH_STOP=1 ;;
    --with-import) WITH_IMPORT=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done
BIN="${OPENCODE_BIN:-opencode}"
SERVER=()
if [ -n "${OPENCODE_ACCEPT_SERVER:-}" ]; then SERVER=(--server "$OPENCODE_ACCEPT_SERVER"); fi
HERE="$(cd "$(dirname "$0")" && pwd)"
REPORT="$HERE/acceptance-phase3.report.txt"
WORK="$(mktemp -d)"
pass=0; fail=0; skip=0
: > "$REPORT"
say() { printf '%s\n' "$1" | tee -a "$REPORT"; }
ok() { say "PASS  $1"; pass=$((pass+1)); }
bad() { say "FAIL  $1"; shift; for line in "$@"; do printf '      %s\n' "$line" | tee -a "$REPORT"; done; fail=$((fail+1)); }
skipped() { say "SKIP  $1"; skip=$((skip+1)); }
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

# A scratch git project, so the checks run in a location of their own.
PROJ="$WORK/project"
mkdir -p "$PROJ/src" && printf 'export const value = 1\n' > "$PROJ/src/value.ts"
(cd "$PROJ" && git init -q && git config user.email t@example.com && git config user.name t && git add . && git commit -q -m base)

# call <trust: tui|codemode|none> <METHOD> <path> [json body]; prints the body, exit status 0 only for a 2xx answer.
call() {
  local trust="$1" method="$2" path="$3" body="${4:-}"
  # The request runs in the scratch project, whatever the server's own directory is.
  local headers=(-H "x-opencode-directory: $(printf '%s' "$PROJ" | jq -sRr @uri)")
  case "$trust" in
    tui) headers+=(-H "x-opencode-client: tui") ;;
    codemode) headers+=(-H "x-opencode-origin: codemode") ;;
  esac
  local args=(api "${SERVER[@]}" "${headers[@]}" "$method" "$path")
  if [ -n "$body" ]; then args+=(-d "$body"); fi
  (cd "$PROJ" && timeout 120 $BIN "${args[@]}" 2>"$WORK/stderr")
}
status() { grep -oE 'HTTP [0-9]+' "$WORK/stderr" | head -1; }
field() { jq -r "$1" 2>/dev/null; }

say "Phase 3 acceptance (server level) — $(date -Is)"
say "command: $BIN ${SERVER[*]:-(background service)}"

# A01 / W55: the server answers, the database is sound and the protocol serves the control group.
out=$(call none GET /api/experimental/control/health)
if [ $? -eq 0 ] && printf '%s' "$out" | field '.data.items | length' | grep -qE '^[1-9]'; then
  problems=$(printf '%s' "$out" | field '[.data.items[] | select(.status=="problem") | .area] | join(", ")')
  if [ -z "$problems" ]; then ok "A01 health answers with no problem areas"; else bad "A01 health reports problems" "$problems"; fi
else bad "A01 health did not answer" "$(status)" "$(printf '%s' "$out" | head -c 300)"; fi

# A02 / M19: the security state endpoint answers, and Code Mode is refused.
out=$(call none GET /api/experimental/control/system)
if [ $? -eq 0 ] && printf '%s' "$out" | field '.data.sandbox.detail' | grep -q .; then
  ok "A02 security state: sandbox $(printf '%s' "$out" | field '.data.sandbox.available'), $(printf '%s' "$out" | field '.data.roots | length') protected roots"
else bad "A02 security state did not answer" "$(status)"; fi
call codemode GET /api/experimental/control/system >/dev/null
if [ $? -ne 0 ]; then ok "A03 Code Mode cannot read the security state ($(status))"; else bad "A03 Code Mode read the security state"; fi

# A04: the audit chain verifies.
out=$(call none GET /api/experimental/control/audit/verify)
if [ "$(printf '%s' "$out" | field '.data.ok')" = "true" ]; then ok "A04 audit chain verifies"; else bad "A04 audit chain did not verify" "$(printf '%s' "$out" | head -c 300)"; fi

# W38: offline mode turns on from the person's interface only, is reported, and goes back.
before=$(call none GET /api/experimental/control/connectivity | field '.data.offlineMode')
call none POST /api/experimental/control/connectivity/offline '{"offline":true}' >/dev/null
if [ $? -ne 0 ]; then ok "W38a offline mode refused without the person's interface ($(status))"; else bad "W38a offline mode changed by an unmarked request"; fi
out=$(call tui POST /api/experimental/control/connectivity/offline '{"offline":true}')
now=$(call none GET /api/experimental/control/connectivity)
if [ "$(printf '%s' "$now" | field '.data.offlineMode')" = "true" ]; then
  ok "W38b offline mode on; blockers: $(printf '%s' "$now" | field '.data.blockers | join("; ")' | head -c 200)"
else bad "W38b offline mode did not turn on" "$(printf '%s' "$out" | head -c 300)"; fi
call tui POST /api/experimental/control/connectivity/offline "{\"offline\":${before:-false}}" >/dev/null
after=$(call none GET /api/experimental/control/connectivity | field '.data.offlineMode')
if [ "$after" = "${before:-false}" ]; then ok "W38c offline mode put back to $after"; else bad "W38c offline mode left at $after (was ${before:-false})"; fi

# W39 / W40: a manual backup is created, verified and rehearsed in isolation; a restore needs the typed id.
out=$(call tui POST /api/experimental/control/backup '{"kind":"manual"}')
backup=$(printf '%s' "$out" | field '.data.id')
if [ -n "$backup" ] && [ "$backup" != "null" ]; then
  ok "W39a backup $backup created ($(printf '%s' "$out" | field '.data.status'), $(printf '%s' "$out" | field '.data.files') files, encrypted $(printf '%s' "$out" | field '.data.encrypted'))"
  out=$(call tui POST /api/experimental/control/backup/verify "{\"id\":\"$backup\"}")
  if [ $? -eq 0 ]; then ok "W39b backup verifies"; else bad "W39b backup did not verify" "$(status)" "$(printf '%s' "$out" | head -c 300)"; fi
  out=$(call tui POST /api/experimental/control/backup/rehearse "{\"id\":\"$backup\"}")
  if [ "$(printf '%s' "$out" | field '.data.rehearsal.ok // .data.ok')" = "true" ]; then ok "W40a restore rehearsal passed in isolation"; else bad "W40a restore rehearsal failed" "$(printf '%s' "$out" | head -c 400)"; fi
  out=$(call none GET "/api/experimental/control/backup/$backup/restore-preview")
  if [ $? -eq 0 ]; then ok "W40b restore preview lists $(printf '%s' "$out" | field '.data.parts | length') parts"; else bad "W40b restore preview failed" "$(status)"; fi
  call tui POST /api/experimental/control/backup/restore "{\"id\":\"$backup\",\"confirmation\":\"wrong\"}" >/dev/null
  if [ $? -ne 0 ]; then ok "W40c restore refused without the typed backup id ($(status))"; else bad "W40c restore accepted a wrong confirmation"; fi
else bad "W39a backup was not created" "$(status)" "$(printf '%s' "$out" | head -c 300)"; fi

# W41: export and staged import with a conflict preview.
out=$(call tui POST /api/experimental/control/export '{}')
archive=$(printf '%s' "$out" | field '.data.path')
if [ -n "$archive" ] && [ "$archive" != "null" ]; then
  ok "W41a export wrote $(printf '%s' "$out" | field '.data.rows') rows, $(printf '%s' "$out" | field '.data.files') files"
  out=$(call tui POST /api/experimental/control/import/stage "{\"path\":$(printf '%s' "$archive" | jq -Rs .)}")
  staging=$(printf '%s' "$out" | field '.data.staging')
  if [ -n "$staging" ] && [ "$staging" != "null" ]; then
    ok "W41b import staged: $(printf '%s' "$out" | field '.data.newRows') new rows, $(printf '%s' "$out" | field '.data.conflicts | length') conflicts, problems: $(printf '%s' "$out" | field '.data.problems | length')"
    if [ "$WITH_IMPORT" = 1 ]; then
      out=$(call tui POST /api/experimental/control/import/apply "{\"staging\":$(printf '%s' "$staging" | jq -Rs .),\"onConflict\":\"skip\"}")
      if [ $? -eq 0 ]; then ok "W41c import applied (skip): inserted $(printf '%s' "$out" | field '.data.inserted'), skipped $(printf '%s' "$out" | field '.data.skipped')"; else bad "W41c import apply failed" "$(status)"; fi
    else skipped "W41c import apply (opt in with --with-import)"; fi
  else bad "W41b import did not stage" "$(status)" "$(printf '%s' "$out" | head -c 300)"; fi
else bad "W41a export failed" "$(status)" "$(printf '%s' "$out" | head -c 300)"; fi

# W42: forgetting shows its plan, and needs the typed project id from the person's interface.
project=$(call none GET /api/project | field '.[0].id')
if [ -n "$project" ] && [ "$project" != "null" ]; then
  out=$(call none GET "/api/experimental/control/forget/$project")
  if [ $? -eq 0 ]; then ok "W42a forget preview: $(printf '%s' "$out" | field '.tables // .data.tables | length') tables, kept copies named: $(printf '%s' "$out" | field '(.kept // .data.kept) | length')"; else bad "W42a forget preview failed" "$(status)"; fi
  call tui POST /api/experimental/control/forget "{\"projectID\":\"$project\",\"confirmation\":\"wrong\"}" >/dev/null
  if [ $? -ne 0 ]; then ok "W42b forget refused without the typed project id ($(status))"; else bad "W42b forget accepted a wrong confirmation"; fi
  call codemode POST /api/experimental/control/forget "{\"projectID\":\"$project\",\"confirmation\":\"$project\"}" >/dev/null
  if [ $? -ne 0 ]; then ok "W42c Code Mode cannot forget a project ($(status))"; else bad "W42c Code Mode forgot a project"; fi
else bad "W42 no project to preview"; fi

# W43: Stop-All halts background work and reports, resume lifts it; refused to Code Mode either way.
call codemode POST /api/experimental/control/stop '{"scope":"global","reason":"acceptance"}' >/dev/null
if [ $? -ne 0 ]; then ok "W43a Code Mode cannot Stop-All ($(status))"; else bad "W43a Code Mode stopped everything"; fi
if [ "$WITH_STOP" = 1 ]; then
  out=$(call tui POST /api/experimental/control/stop '{"scope":"global","reason":"acceptance check"}')
  if [ "$(printf '%s' "$out" | field '.data.halted')" = "true" ]; then ok "W43b Stop-All halted: $(printf '%s' "$out" | field '.data.items | length') items, residual $(printf '%s' "$out" | field '.data.residual | length')"; else bad "W43b Stop-All did not halt" "$(printf '%s' "$out" | head -c 300)"; fi
  if [ "$(call none GET /api/experimental/control/halt | field '.data.halted')" = "true" ]; then ok "W43c halt is reported"; else bad "W43c halt not reported"; fi
  out=$(call tui POST /api/experimental/control/resume)
  if [ "$(printf '%s' "$out" | field '.data.halted')" = "false" ]; then ok "W43d resume lifted the halt"; else bad "W43d resume failed" "$(printf '%s' "$out" | head -c 300)"; fi
else skipped "W43b–d Stop-All and resume (opt in with --with-stop; it stops running sessions)"; fi

# W49: a mission opens without authority; approval and authorization are refused to scripts, Code Mode and wrong input.
out=$(call none POST /api/experimental/evolve/mission '{"request":"acceptance check: add a comment to src/value.ts"}')
mission=$(printf '%s' "$out" | field '.data.id')
revision=$(printf '%s' "$out" | field '.data.revision')
branch=$(printf '%s' "$out" | field '.data.branch')
if [ -n "$mission" ] && [ "$mission" != "null" ]; then
  ok "W49a mission $mission opened as $(printf '%s' "$out" | field '.data.status') with no authority (branch $branch)"
  call none POST /api/experimental/evolve/mission/authorize "{\"id\":\"$mission\",\"confirmation\":\"$branch\",\"revision\":$revision}" >/dev/null
  if [ $? -ne 0 ]; then ok "W49b authorization refused without the person's interface ($(status))"; else bad "W49b an unmarked request authorized the mission"; fi
  call codemode POST /api/experimental/evolve/mission/authorize "{\"id\":\"$mission\",\"confirmation\":\"$branch\",\"revision\":$revision}" >/dev/null
  if [ $? -ne 0 ]; then ok "W49c Code Mode cannot authorize ($(status))"; else bad "W49c Code Mode authorized the mission"; fi
  call none POST /api/experimental/evolve/mission/approve "{\"id\":\"$mission\",\"confirmation\":\"$branch\",\"candidateCommit\":\"0000000\",\"expectedBase\":\"0000000\"}" >/dev/null
  if [ $? -ne 0 ]; then ok "W49d promotion refused without the person's interface ($(status))"; else bad "W49d an unmarked request promoted a candidate"; fi
  call tui POST /api/experimental/evolve/mission/approve "{\"id\":\"$mission\",\"confirmation\":\"$branch\",\"candidateCommit\":\"0000000\",\"expectedBase\":\"0000000\"}" >/dev/null
  if [ $? -ne 0 ]; then ok "W49e promotion refused for a mission with no verified candidate ($(status))"; else bad "W49e an unverified candidate was promoted"; fi
  call tui POST /api/experimental/evolve/mission/cancel "{\"id\":\"$mission\",\"reason\":\"acceptance check\"}" >/dev/null
  if [ $? -eq 0 ]; then ok "W49f mission cancelled"; else bad "W49f mission could not be cancelled" "$(status)"; fi
else bad "W49a mission did not open" "$(status)" "$(printf '%s' "$out" | head -c 300)"; fi

say ""
say "Result: $pass passed, $fail failed, $skip skipped"
[ "$fail" -eq 0 ]
