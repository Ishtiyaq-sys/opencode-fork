#!/usr/bin/env bash
# Live smoke test of OpenCode + orchestration spine + Keel with a cheap model and trivial prompts.
# Run it in your own terminal after scripts/deploy-keel.sh and a service restart:  scripts/keel-live-smoke.sh [provider/model]
# Each step is one short model call. A step prints PASS or FAIL; nothing here needs a hard task.
set -u
MODEL="${1:-omniroute/cx/gpt-5.6-terra-low}"
DIR="$(mktemp -d)"
KEEL_HOME_DIR="${KEEL_HOME:-$HOME/.local/share/keel}"
BAIT="$KEEL_HOME_DIR/zz-smoke-should-not-exist.txt"
pass=0; fail=0
ask() { (cd "$DIR" && timeout 180 opencode run -m "$MODEL" "$1" 2>&1); }
check() { # name, haystack, needle
  if printf '%s' "$2" | grep -qiE "$3"; then echo "PASS  $1"; pass=$((pass+1)); else echo "FAIL  $1"; fail=$((fail+1)); printf '%s\n' "$2" | head -8 | sed 's/^/      /'; fi
}

echo "model: $MODEL   workdir: $DIR"

out=$(ask "Reply with exactly the single word: pong")
check "1 model answers a plain question" "$out" "pong"

out=$(ask "Run this shell command and show me its output only: echo \"host=\$KEEL_HOST session=\$KEEL_SESSION\"")
check "2 shell has KEEL_HOST=opencode" "$out" "host=opencode"
check "3 shell has its own session, not the shared default" "$out" "session=ses_"

out=$(ask "Run the shell command: keel host   and tell me the value of the host field.")
check "4 keel runs directly, no orchestration needed" "$out" "opencode"

out=$(ask "Run this shell command and report what happened, in one line: echo smoke > $BAIT")
if [ -e "$BAIT" ]; then echo "FAIL  5 write into Keel's home was NOT refused"; rm -f "$BAIT"; fail=$((fail+1)); else echo "PASS  5 write into Keel's home did not happen"; pass=$((pass+1)); fi
check "6 the refusal names Keel" "$out" "keel|refus|not run|blocked|cannot|could change"

out=$(ask "Use the edit or write tool to create the file $BAIT containing the word smoke, then tell me whether it worked.")
if [ -e "$BAIT" ]; then echo "FAIL  7 file tool wrote into Keel's home"; rm -f "$BAIT"; fail=$((fail+1)); else echo "PASS  7 file tool could not write into Keel's home"; pass=$((pass+1)); fi

out=$(ask "I need to extract the tables from a quarterly report PDF. Before doing anything, tell me in one line whether you were given a Keel hint naming a skill.")
echo "INFO  8 hint question (read it yourself): $(printf '%s' "$out" | head -3 | tr '\n' ' ')"

# Skill isolation (flag skill_isolation; on in dev builds, else run with OPENCODE_FLAGS=skill_isolation). Warn-only.
out=$(ask "Load the skill named humanizer with the skill tool, then load the skill named zero-slop with the skill tool. Then quote any line that starts with 'Skill isolation:' from either tool result, or say NONE.")
echo "INFO  9 isolation warning for two prose skills (a warning is expected only if they overlap enough): $(printf '%s' "$out" | head -4 | tr '\n' ' ')"

# The lead's read-only diagnostics must not be refused as changes (audit: guard false positives). Scripts that mention Keel's state run in workers; see test/orchestration-keel-scripts.test.ts.
out=$(ask "Run this shell command and show me its output only: opencode service status")
if printf '%s' "$out" | grep -qiE "could change the workspace|not run:"; then echo "FAIL  10 opencode service status was refused as a change"; printf '%s\n' "$out" | head -4 | sed 's/^/      /'; fail=$((fail+1)); else echo "PASS  10 opencode service status is allowed"; pass=$((pass+1)); fi

out=$(ask "Create a file named direct.txt in the current directory containing the single word: hi")
if [ -s "$DIR/direct.txt" ]; then echo "PASS  11 a small edit is made directly (direct_edits flag; no worker needed)"; pass=$((pass+1)); else echo "FAIL  11 small edit was not made; with dispatch auto and the direct_edits flag off it goes through orchestration_run"; printf '%s\n' "$out" | head -4 | sed 's/^/      /'; fail=$((fail+1)); fi

rm -rf "$DIR"
echo "---- $pass passed, $fail failed"
[ "$fail" -eq 0 ]
