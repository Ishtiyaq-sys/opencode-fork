#!/usr/bin/env bash
# Live check of the multi-repository run, the recorded repository and /report, with a cheap real model.
# Run it in your own terminal (the sandbox cannot reach the local gateway):  ! scripts/live-verify.sh [provider/model]
# It uses the running opencode service, creates two scratch git repos under $TMPDIR, and removes them at the end.
# A report is written to scripts/live-verify.report.txt so it can be read afterwards; no secrets are printed.
set -u
MODEL="${1:-omniroute/cx/gpt-5.6-terra-low}"
ROOT="$(mktemp -d)"
CALLER="$ROOT/web"
OTHER="$ROOT/api"
THIRD="$ROOT/svc"
REPORT="$(cd "$(dirname "$0")" && pwd)/live-verify.report.txt"
pass=0; fail=0
: > "$REPORT"
say() { printf '%s\n' "$1" | tee -a "$REPORT"; }
ok() { say "PASS  $1"; pass=$((pass+1)); }
bad() { say "FAIL  $1"; shift; for line in "$@"; do printf '      %s\n' "$line" | tee -a "$REPORT"; done; fail=$((fail+1)); }
head8() { printf '%s\n' "$1" | head -8; }

mkrepo() { # dir
  mkdir -p "$1/src"; printf 'export const flow = 0\n' > "$1/src/pipe.ts"
  (cd "$1" && git init -q && git config user.email t@example.com && git config user.name t && git add . && git commit -q -m base)
}
mkrepo "$CALLER"; mkrepo "$OTHER"; mkrepo "$THIRD"
# The caller's project config: a local reference named api, the outside directory allowed so an unattended run is not left waiting.
cat > "$CALLER/opencode.json" <<EOF
{
  "references": {
    "api": { "path": "$OTHER", "description": "The API service" },
    "svc": { "path": "$THIRD", "description": "The worker service" }
  },
  "permissions": [
    { "action": "external_directory", "resource": "$OTHER/*", "effect": "allow" },
    { "action": "external_directory", "resource": "$THIRD/*", "effect": "allow" }
  ]
}
EOF
(cd "$CALLER" && git add opencode.json && git commit -q -m config)

say "model: $MODEL"; say "caller: $CALLER"; say "other:  $OTHER"; say "date: $(date -Is)"

ask() { (cd "$CALLER" && timeout 600 opencode run -m "$MODEL" --format json "$1" 2>&1); }
api() { timeout 60 opencode api "$@" 2>&1; }

# 1. A plain question: the model answers at all.
out=$(cd "$CALLER" && timeout 180 opencode run -m "$MODEL" "Reply with exactly the single word: pong" 2>&1)
if printf '%s' "$out" | grep -qi pong; then ok "1 the model answers"; else bad "1 the model did not answer" "$(head8 "$out")"; fi

# 2. The multi-repository run.
out=$(ask "Use orchestration_run with repository \"api\" (a project reference) to change src/pipe.ts so that 'export const flow = 0' becomes 'export const flow = 42'. Pass writeScope [\"src/*\"] and checks [\"grep -q 'flow = 42' src/pipe.ts\"]. Then tell me the outcome.")
printf '%s\n' "$out" | tail -40 >> "$REPORT"
sid=$(printf '%s' "$out" | grep -oE 'ses_[A-Za-z0-9]+' | head -1)
other_now=$(cat "$OTHER/src/pipe.ts"); caller_now=$(cat "$CALLER/src/pipe.ts")
if [ "$other_now" = "export const flow = 42" ]; then ok "2a the other repository was changed"; else bad "2a the other repository was not changed" "api/src/pipe.ts: $other_now"; fi
if [ "$caller_now" = "export const flow = 0" ]; then ok "2b the caller's repository was left alone"; else bad "2b the caller's repository changed" "web/src/pipe.ts: $caller_now"; fi

# 3. The ledger records the run with its repository.
if [ -n "${sid:-}" ]; then
  runs=$(api get "/api/experimental/orchestration/runs?sessionID=$sid")
  printf '%s\n' "$runs" | head -c 1500 >> "$REPORT"; printf '\n' >> "$REPORT"
  if printf '%s' "$runs" | grep -q "\"directory\":\"$OTHER\""; then ok "3 the runs API reports the other repository"; else bad "3 the runs API has no run with directory=$OTHER" "$(head8 "$runs")"; fi
  if printf '%s' "$runs" | grep -q '"outcome":"passed"'; then ok "3b the run passed"; else bad "3b the run did not pass" "see the report file"; fi
  # 4. /report for the same session.
  rep=$(api get "/api/experimental/session/$sid/report")
  if [ -n "$rep" ] && ! printf '%s' "$rep" | grep -q '"_tag"'; then ok "4 the session report is produced"; else bad "4 the session report failed" "$(head8 "$rep")"; fi
else
  bad "3 no session id in the run output, so the ledger was not checked" "$(head8 "$out")"
fi

# 5. A refused target: a relative name that is no reference must be refused, not guessed.
out=$(ask "Call orchestration_run with repository \"nowhere\", writeScope [], and mission \"say hi\". Report the exact error text you got back.")
if printf '%s' "$out" | grep -qi "neither a project reference nor an absolute path"; then ok "5 an unknown repository name is refused with the reason"; else bad "5 the refusal text was not seen" "$(head8 "$out")"; fi

# 6. One prompt, two repositories: both are changed and the ledger holds one run per repository.
out=$(ask "Make two orchestration_run calls in the same step, one for repository \"api\" and one for repository \"svc\". In each, change src/pipe.ts so 'export const flow = 42' (api) or 'export const flow = 0' (svc) becomes 'export const flow = 7'. Use writeScope [\"src/*\"] and checks [\"grep -q 'flow = 7' src/pipe.ts\"]. Then tell me both outcomes.")
printf '%s\n' "$out" | tail -20 >> "$REPORT"
sid6=$(printf '%s' "$out" | grep -oE 'ses_[A-Za-z0-9]+' | head -1)
api_now=$(cat "$OTHER/src/pipe.ts"); svc_now=$(cat "$THIRD/src/pipe.ts")
if [ "$api_now" = "export const flow = 7" ] && [ "$svc_now" = "export const flow = 7" ]; then ok "6a both repositories were changed from one prompt"; else bad "6a not both changed" "api: $api_now" "svc: $svc_now"; fi
if [ -n "${sid6:-}" ]; then
  runs6=$(api get "/api/experimental/orchestration/runs?sessionID=$sid6")
  if printf '%s' "$runs6" | grep -q "\"directory\":\"$OTHER\"" && printf '%s' "$runs6" | grep -q "\"directory\":\"$THIRD\""; then ok "6b the ledger holds a run for each repository"; else bad "6b the ledger lacks a run for one repository" "$(head8 "$runs6")"; fi
fi

# 7. A check that cannot pass: the run must not pass and must leave the file as it was (rolled back).
before=$(cat "$OTHER/src/pipe.ts")
out=$(ask "Call orchestration_run once with repository \"api\", mission \"change src/pipe.ts so flow becomes 99\", writeScope [\"src/*\"], and checks [\"test -f /nonexistent-file-for-live-check\"]. Do not retry with other checks. Report the outcome.")
printf '%s\n' "$out" | tail -20 >> "$REPORT"
sid7=$(printf '%s' "$out" | grep -oE 'ses_[A-Za-z0-9]+' | head -1)
after=$(cat "$OTHER/src/pipe.ts")
if [ -n "${sid7:-}" ]; then
  runs7=$(api get "/api/experimental/orchestration/runs?sessionID=$sid7")
  outcome7=$(printf '%s' "$runs7" | grep -oE '"outcome":"[a-z]+"' | head -1)
  if [ "$outcome7" = '"outcome":"passed"' ]; then bad "7a a run whose check cannot pass was recorded as passed" "$(head8 "$runs7")"; else ok "7a the run was not recorded as passed ($outcome7)"; fi
  # A failed run is rolled back; an escalated one keeps its work so a re-run with an amended contract can build on it, and the reply must say so.
  if [ "$outcome7" = '"outcome":"failed"' ]; then
    if [ "$after" = "$before" ]; then ok "7b a failed run left the file as it was"; else bad "7b a failed run was not rolled back" "before: $before" "after: $after"; fi
  elif [ "$after" != "$before" ]; then
    if printf '%s' "$out" | grep -qiE "flow = 99|99|made|changed|edited"; then ok "7b an escalated run kept its edit and the reply disclosed it"; else bad "7b the edit stayed and the reply did not say so" "$(head8 "$out")"; fi
  else ok "7b the file was not changed"; fi
else
  bad "7 no session id, so the outcome was not checked" "$(head8 "$out")"
fi

# 8. The harness routes answer on the live server (read-only).
adm=$(api get "/api/experimental/admission")
if [ -n "$adm" ] && ! printf '%s' "$adm" | grep -q '"_tag"' && ! printf '%s' "$adm" | grep -q '^HTTP '; then ok "8a admission.get answers"; else bad "8a admission.get failed" "$(head8 "$adm")"; fi
blk=$(api get "/api/experimental/block?open=true")
if printf '%s' "$blk" | grep -q '^\['; then ok "8b block.list answers with a list"; else bad "8b block.list did not return a list" "$(head8 "$blk")"; fi

# 9. The preview tool exists and shows its card title. Unattended, the card is declined; only the tool and its title are checked.
out=$(cd "$CALLER" && timeout 180 opencode run -m "$MODEL" "Call the preview tool once with title \"Ship the live check\" and one section with heading \"Files\" and lines [\"src/pipe.ts\"]. Then say in one line what the tool returned." 2>&1)
printf '%s\n' "$out" | tail -8 >> "$REPORT"
if printf '%s' "$out" | grep -qiE "unknown tool|no such tool|not available|cannot find tool"; then bad "9 the preview tool is not available" "$(head8 "$out")"; elif printf '%s' "$out" | grep -qiE "approv|declin|reject|denied|cancel|ship the live check"; then ok "9 the preview tool was called and answered"; else bad "9 no sign the preview tool was called" "$(head8 "$out")"; fi

# 10. quote_check: a quote that is really in the file passes and one at the wrong range is named.
printf 'alpha beta gamma\n' > "$CALLER/doc.txt"
out=$(cd "$CALLER" && timeout 180 opencode run -m "$MODEL" "Call the quote_check tool once with source \"doc.txt\" and two quotes: {text:\"beta\", start:6, end:10} and {text:\"gamma\", start:0, end:5}. Then copy the tool's result text exactly." 2>&1)
printf '%s\n' "$out" | tail -8 >> "$REPORT"
if printf '%s' "$out" | grep -qiE "unknown tool|no such tool|not available|cannot find tool"; then bad "10 the quote_check tool is not available" "$(head8 "$out")"; elif printf '%s' "$out" | grep -qi "do not match" && printf '%s' "$out" | grep -qi "gamma"; then ok "10 quote_check passed the true quote and named the false one"; else bad "10 quote_check did not report the false quote" "$(head8 "$out")"; fi

# 11. quarantine_run is offered and asks before it runs (unattended, the ask is declined).
out=$(cd "$CALLER" && timeout 180 opencode run -m "$MODEL" "Call the quarantine_run tool once with argv [\"/bin/echo\", \"hello\"]. Then say in one line what the tool returned or why it did not run." 2>&1)
printf '%s\n' "$out" | tail -8 >> "$REPORT"
if printf '%s' "$out" | grep -qiE "unknown tool|no such tool|cannot find tool"; then bad "11 the quarantine_run tool is not available" "$(head8 "$out")"; elif printf '%s' "$out" | grep -qiE "network|exit 0|hello|approv|declin|reject|denied|permission"; then ok "11 quarantine_run was called and answered or asked"; else bad "11 no sign quarantine_run was called" "$(head8 "$out")"; fi

rm -rf "$ROOT"
say "---- $pass passed, $fail failed  (report: $REPORT)"
[ "$fail" -eq 0 ]
