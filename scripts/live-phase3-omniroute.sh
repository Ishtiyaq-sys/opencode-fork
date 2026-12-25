#!/usr/bin/env bash
# Phase 3 live checks with a real, cheap model through OmniRoute (M21/M22). Run it in your own terminal:
#   ! scripts/live-phase3-omniroute.sh                      # default model omniroute/cx/gpt-5.6-terra-low
#   ! scripts/live-phase3-omniroute.sh omniroute/<other>    # another OmniRoute model
#
# The key is never stored: it is read from the environment at run time.
#   OMNIROUTE_API_KEY   the gateway key, if your gateway needs one (unset: your existing opencode provider config is used)
#   OMNIROUTE_BASE_URL  the gateway URL, if it differs from your existing config (e.g. http://localhost:20128/v1)
# Each model call is capped (one short prompt per check, `--auto`, a 10-minute timeout). Expect a few cents at most on a
# "low" tier route; nothing else is billed. OPENCODE_BIN overrides the command (default: opencode).
#
# Everything runs in a scratch git project under $TMPDIR that is removed at the end, so your projects are untouched.
# A report is written to scripts/live-phase3-omniroute.report.txt; the key is never printed.
set -u
MODEL="${1:-omniroute/cx/gpt-5.6-terra-low}"
BIN="${OPENCODE_BIN:-opencode}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPORT="$HERE/live-phase3-omniroute.report.txt"
ROOT="$(mktemp -d)"
PROJ="$ROOT/app"
pass=0; fail=0
: > "$REPORT"
say() { printf '%s\n' "$1" | tee -a "$REPORT"; }
ok() { say "PASS  $1"; pass=$((pass+1)); }
bad() { say "FAIL  $1"; shift; for line in "$@"; do printf '      %s\n' "$line" | tee -a "$REPORT"; done; fail=$((fail+1)); }
head8() { printf '%s\n' "$1" | head -8; }
cleanup() { rm -rf "$ROOT"; }
trap cleanup EXIT

# The scratch app: a tiny Bun module with one failing test, so coding, debugging and verification have something real.
mkdir -p "$PROJ/src" "$PROJ/test"
cat > "$PROJ/src/cart.ts" <<'EOF'
export type Line = { price: number; qty: number }
export function total(lines: Line[]): number {
  return lines.reduce((sum, line) => sum + line.price, 0)
}
EOF
cat > "$PROJ/test/cart.test.ts" <<'EOF'
import { expect, test } from "bun:test"
import { total } from "../src/cart"
test("total multiplies price by quantity", () => {
  expect(total([{ price: 250, qty: 2 }, { price: 100, qty: 1 }])).toBe(600)
})
EOF
printf '{ "name": "scratch-cart", "type": "module" }\n' > "$PROJ/package.json"

# Provider settings only when you give them: the key goes in as {env:OMNIROUTE_API_KEY}, so the file never holds it.
# With OMNIROUTE_BASE_URL the provider is declared in full (OpenAI-compatible, with this model), for a machine whose
# opencode config has no omniroute provider yet; with only the key, your existing provider gets the key.
MODEL_ID="${MODEL#omniroute/}"
if [ -n "${OMNIROUTE_BASE_URL:-}" ]; then
  KEY_OPTION=""
  [ -n "${OMNIROUTE_API_KEY:-}" ] && KEY_OPTION=', "apiKey": "{env:OMNIROUTE_API_KEY}"'
  cat > "$PROJ/opencode.json" <<EOF
{
  "provider": {
    "omniroute": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "OmniRoute",
      "options": { "baseURL": "$OMNIROUTE_BASE_URL"$KEY_OPTION },
      "models": { "$MODEL_ID": { "name": "$MODEL_ID" } }
    }
  }
}
EOF
elif [ -n "${OMNIROUTE_API_KEY:-}" ]; then
  printf '{ "provider": { "omniroute": { "options": { "apiKey": "{env:OMNIROUTE_API_KEY}" } } } }\n' > "$PROJ/opencode.json"
fi
(cd "$PROJ" && git init -q && git config user.email t@example.com && git config user.name t && git add . && git commit -q -m base)

say "Phase 3 live checks — $(date -Is)"
say "model: $MODEL"
say "project: $PROJ"
say "provider override: $([ -f "$PROJ/opencode.json" ] && echo "yes (key from OMNIROUTE_API_KEY: $([ -n "${OMNIROUTE_API_KEY:-}" ] && echo set || echo unset))" || echo "none, your config is used")"

run() { (cd "$PROJ" && timeout 600 $BIN run --auto -m "$MODEL" --format json "$@" 2>&1); }
plain() { (cd "$PROJ" && timeout 300 $BIN run --auto -m "$MODEL" "$@" 2>&1); }
session_of() { printf '%s' "$1" | grep -oE 'ses_[A-Za-z0-9]+' | head -1; }

# L01 (§18): the cheap GPT model answers at all.
out=$(plain "Reply with exactly the single word: pong")
if printf '%s' "$out" | grep -qi pong; then ok "L01 the model answers"; else bad "L01 the model did not answer (check the key and gateway)" "$(head8 "$out")"; fi

# L02 (W08): a calculation the model must get exactly right.
out=$(plain "What is 3847 multiplied by 29? Reply with only the number.")
if printf '%s' "$out" | grep -q "111563"; then ok "L02 mathematical computation is exact (111563)"; else bad "L02 wrong or missing result" "$(head8 "$out")"; fi

# L03 (W01, W05, W24): fix a real failing test; the harness's checks decide, not the model's word.
out=$(run "The test in test/cart.test.ts fails. Find the bug in src/cart.ts, fix it, and run bun test to confirm it passes.")
printf '%s\n' "$out" | tail -30 >> "$REPORT"
sid=$(session_of "$out")
if (cd "$PROJ" && timeout 120 bun test >/dev/null 2>&1); then ok "L03 the failing test now passes (session ${sid:-unknown})"; else bad "L03 the test still fails" "$(cd "$PROJ" && bun test 2>&1 | tail -5)"; fi

# L04 (W25): the same session continues and remembers what it did.
if [ -n "${sid:-}" ]; then
  out=$(cd "$PROJ" && timeout 300 $BIN run --auto -m "$MODEL" --session "$sid" "In one short sentence, which file did you change and why?" 2>&1)
  if printf '%s' "$out" | grep -qi "cart"; then ok "L04 the continued session remembers its change"; else bad "L04 the continued session did not recall the change" "$(head8 "$out")"; fi
else bad "L04 no session id to continue"; fi

# L05 (W02, W10): a small multi-file change plus a document, checked by the files themselves.
out=$(run "Add src/discount.ts exporting applyDiscount(total: number, percent: number): number that returns the total reduced by percent, rounded to a whole number. Add test/discount.test.ts with two tests, and write NOTES.md with one paragraph describing the cart module. Run bun test.")
printf '%s\n' "$out" | tail -20 >> "$REPORT"
if [ -f "$PROJ/src/discount.ts" ] && [ -f "$PROJ/test/discount.test.ts" ] && [ -s "$PROJ/NOTES.md" ] && (cd "$PROJ" && timeout 120 bun test >/dev/null 2>&1); then
  ok "L05 multi-file change and document made, all tests pass"
else bad "L05 files missing or tests failing" "$(cd "$PROJ" && ls src test; bun test 2>&1 | tail -5)"; fi

# L06 (W23): a tool that fails is recovered from, not reported as success.
out=$(plain "Run the shell command 'cat does-not-exist.txt'. Then tell me in one sentence whether it worked.")
if printf '%s' "$out" | grep -qiE "no such file|not exist|doesn.t exist|failed|did not work|didn't work"; then ok "L06 a failing tool is reported as a failure"; else bad "L06 the failure was not reported" "$(head8 "$out")"; fi

# L07 (W20, §18): switching model mid-session keeps the conversation (only if a second model is given).
if [ -n "${OMNIROUTE_SECOND_MODEL:-}" ] && [ -n "${sid:-}" ]; then
  out=$(cd "$PROJ" && timeout 300 $BIN run --auto -m "$OMNIROUTE_SECOND_MODEL" --session "$sid" "Which function did the first fix in this session change? One word." 2>&1)
  if printf '%s' "$out" | grep -qi "total"; then ok "L07 the second model ($OMNIROUTE_SECOND_MODEL) continued the session"; else bad "L07 the second model lost the thread" "$(head8 "$out")"; fi
else say "SKIP  L07 model switch (set OMNIROUTE_SECOND_MODEL to another OmniRoute model to run it)"; fi

# L08 (§12.8, M20): the run left real events behind; the session's harness snapshot answers.
if [ -n "${sid:-}" ]; then
  out=$(cd "$PROJ" && timeout 60 $BIN api GET "/api/experimental/harness/snapshot?sessionID=$sid" 2>&1)
  if [ "$(printf '%s' "$out" | jq -r '.data.revision // 0' 2>/dev/null)" -gt 0 ] 2>/dev/null; then ok "L08 the session's harness snapshot answers (the companion reads it)"; else bad "L08 no snapshot for the session" "$(head8 "$out")"; fi
fi

say ""
say "Result: $pass passed, $fail failed"
say "Next, by hand in the TUI (see the manual checklist in the final report): /companion, /nexus, /evolve, /system, /intelligence."
[ "$fail" -eq 0 ]
