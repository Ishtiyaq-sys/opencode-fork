#!/usr/bin/env bash
# Live proof of the Hermes/OpenClaw-style features. Every check is proved by a file, a database row or a raw tool event,
# never by what the model says, because a model can claim a save that never happened.
# Run in your own terminal (the sandbox cannot reach the service):  scripts/live-verify-hermes.sh [provider/model] [--no-restart]
# Needs a running opencode service with the flags laptop, sqlite_fts, page_check and full_codemode (scripts/ensure-flags.ts sets them).
# It creates a scratch project, removes the automations and memory entries it made, and writes scripts/live-verify-hermes.report.txt.
# --no-restart skips the last check (it restarts the service). LIVE_FAST=1 shortens every wait (only for the offline self-test).
set -u
MODEL="omniroute/cx/gpt-5.6-terra-low"; RESTART=1
for arg in "$@"; do case "$arg" in --no-restart) RESTART=0 ;; *) MODEL="$arg" ;; esac; done
OC="${OPENCODE_BIN:-opencode}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPORT="${LIVE_REPORT:-$HERE/live-verify-hermes.report.txt}"
HOME_H="${OPENCODE_HARNESS_HOME:-$HOME/.opencode-harness}"
ROOT="$(mktemp -d)"; PROJ="$ROOT/proj"; mkdir -p "$PROJ"
(cd "$PROJ" && git init -q && git config user.email t@example.com && git config user.name t && echo base > README.md && git add . && git commit -q -m base)
TOKEN="qx$RANDOM$RANDOM"
pass=0; fail=0; : > "$REPORT"
say() { printf '%s\n' "$1" | tee -a "$REPORT"; }
ok() { say "PASS  $1"; pass=$((pass+1)); }
bad() { say "FAIL  $1"; shift; for line in "$@"; do printf '      %s\n' "$line" | tee -a "$REPORT"; done; fail=$((fail+1)); }
# What a run did, one line per tool call, reply or error (the raw JSON lines are far too long to read).
brief() { printf '%s\n' "$1" | jq -Rr 'fromjson? | if .type=="tool_use" then "tool \(.part.tool): \(.part.state.input|tostring|.[0:300]) => \(.part.state.output // .part.state.error // "" | tostring | .[0:200])" elif .type=="text" then "text: \(.part.text|.[0:300])" elif .type=="error" then "error: \(.error.message)" else empty end' 2>/dev/null | head -8; }
head6() { printf '%s\n' "$1" | head -6 | cut -c1-240; }
# Seconds to wait: a tenth in fast mode.
T() { if [ -n "${LIVE_FAST:-}" ]; then echo $(( $1 / 20 + 1 )); else echo "$1"; fi; }
STEP=$(T 5)
run() { (cd "$PROJ" && timeout 600 "$OC" run -m "$MODEL" --format json "$@" 2>&1); }
tool_lines() { printf '%s\n' "$1" | grep '"type":"tool_use"'; }
sid_of() { printf '%s' "$1" | grep -oE 'ses_[A-Za-z0-9]+' | head -1; }
# until <seconds> <command...>: poll every STEP seconds until the command succeeds.
until_ok() { local limit; limit=$(T "$1"); shift; local waited=0; while ! "$@" >/dev/null 2>&1; do [ "$waited" -ge "$limit" ] && return 1; sleep "$STEP"; waited=$((waited+STEP)); done; }
DB="${LIVE_DB:-$HOME/.local/share/opencode/opencode-local.db}"
lines() { [ -f "$1" ] && wc -l < "$1" | tr -d ' ' || echo 0; }

# Preflight: `laptop` is opt-in and server-side, so without it the agent does not exist ("Agent not found"). Turn it on in the config
# (the old file is kept next to it) and restart the service. OPENCODE_FLAGS set by the caller is respected and nothing is edited.
cfg="${XDG_CONFIG_HOME:-$HOME/.config}/opencode/opencode.json"
if [ -z "${OPENCODE_FLAGS:-}" ] && [ -f "$cfg" ] && ! jq -e '.experimental.laptop == true' "$cfg" >/dev/null 2>&1; then
  cp "$cfg" "$cfg.before-live-verify" && jq '.experimental.laptop = true' "$cfg.before-live-verify" > "$cfg" || { cp "$cfg.before-live-verify" "$cfg"; echo "cannot edit $cfg" >&2; exit 2; }
  "$OC" service restart >/dev/null 2>&1
  for _ in $(seq 1 30); do "$OC" service status >/dev/null 2>&1 && break; sleep 2; done
  say "NOTE  set experimental.laptop=true in $cfg (backup: $cfg.before-live-verify) and restarted the service"
fi
say "model: $MODEL"; say "project: $PROJ"; say "token: $TOKEN"; say "date: $(date -Is)"

# H1. Memory survives sessions (laptop agent). Proof: the entry is in MEMORY.md and a second session reads it back through the tool.
out=$(run --agent laptop "Save this note in your memory under the key deploy_branch with the value branch-$TOKEN, using your memory tool. Reply 'saved' when the tool has returned.")
printf '%s\n' "$out" | tail -12 >> "$REPORT"
sid1=$(sid_of "$out")
if tool_lines "$out" | grep -Eq 'laptop[_.]memory' && grep -q "branch-$TOKEN" "$HOME_H/MEMORY.md" 2>/dev/null; then ok "H1a memory entry is in MEMORY.md after a laptop_memory call"
else bad "H1a no laptop_memory call, or MEMORY.md lacks the entry (the laptop agent and the laptop flag are needed)" "$(brief "$out")"; fi
out=$(run --agent laptop "Read your memory and tell me the value stored under deploy_branch. Reply with only that value.")
# The token is random and absent from this prompt, so the answer can only come from memory. The harness puts MEMORY.md in the
# prompt, so the model need not call the tool to read it: do not require a tool call here.
if printf '%s' "$out" | grep -q "branch-$TOKEN"; then ok "H1b a new session returns the stored value (from the prompt's memory or the tool)"
else bad "H1b the new session did not read branch-$TOKEN from memory" "$(brief "$out")"; fi

# H2. Session search finds a session by a word only that session contains. A plain session plants the word, so this check does
# not depend on H1. The index builds in the background, so retry.
plant=$(run "Remember this exact word for later: branch-$TOKEN. Reply with only: ok")
sidP=$(sid_of "$plant")
# H2a: the full-text index holds the planted session (database proof, no model involved).
indexed() { [ "$(sqlite3 "$DB" "select count(*) from session_search_document d where d.session_id='$sidP' and d.id in (select rowid from session_search where session_search match '\"$TOKEN\"')" 2>/dev/null)" -ge 1 ]; }
if [ -n "${sidP:-}" ] && until_ok 120 indexed; then ok "H2a the session search index contains the planted session"; else bad "H2a the index has no row for ${sidP:-?} (sqlite_fts off, or the build has not finished)" "$(brief "$plant")"; fi
# H2b: the model finds it through the search tool.
found=""
for try in 1 2 3; do
  out=$(run "Use the session search tool (opencode.session.search) to find sessions that mention branch-$TOKEN, then reply with the session id(s) it returned.")
  if tool_lines "$out" | grep -Eq 'session[._]search' && [ -n "${sidP:-}" ] && printf '%s' "$out" | grep -q "$sidP"; then found=1; break; fi
  sleep "$(T 45)"
done
if [ -n "$found" ]; then ok "H2b the search tool returned the session that holds the token"; else bad "H2b the search tool did not return $sidP (the model must call opencode.session.search, not sqlite3)" "$(brief "$out")"; fi

# H3. A recurring automation really runs every minute and stops when deleted. Proof: the file grows, then stops growing.
TICK="$PROJ/tick.txt"
out=$(run "Create an automation named live-proof-tick-$TOKEN that runs every minute and appends the line tick to $TICK. It must run a shell command with no model call. Reply with its id.")
printf '%s\n' "$out" | tail -8 >> "$REPORT"
ticked() { [ "$(lines "$TICK")" -ge 2 ]; }
if until_ok 200 ticked; then ok "H3a the automation ran at least twice ($(lines "$TICK") lines)"; else bad "H3a $TICK has $(lines "$TICK") line(s) after waiting" "$(brief "$out")"; fi
run "Delete the automation named live-proof-tick-$TOKEN, then list automations and say whether it is gone." > /dev/null
n1=$(lines "$TICK"); sleep "$(T 75)"; n2=$(lines "$TICK")
if [ "$n1" = "$n2" ]; then ok "H3b the file stopped growing after the automation was deleted"; else bad "H3b the file kept growing after deletion ($n1 -> $n2); an automation is still running" "delete live-proof-tick-$TOKEN by hand"; fi

# H4. The wake trigger stays quiet without the marker and wakes the model with it. Proof: only a woken model writes woken.txt.
WAKE="$PROJ/wake"; WOKEN="$PROJ/woken.txt"
out=$(run "Create an automation named live-proof-wake-$TOKEN that every minute checks, with a check that makes no model call, whether $WAKE exists. Only when it does, it sends you a prompt telling you to write the text WOKEN-$TOKEN into $WOKEN. Reply with its id.")
printf '%s\n' "$out" | tail -8 >> "$REPORT"
sleep "$(T 80)"
if [ ! -e "$WOKEN" ]; then ok "H4a quiet: nothing was written while the marker was absent"; else bad "H4a woken.txt exists although the marker was never created"; fi
touch "$WAKE"
if until_ok 260 grep -q "WOKEN-$TOKEN" "$WOKEN"; then ok "H4b the marker woke the model and it wrote the file"; else bad "H4b woken.txt never appeared after the marker was created" "$(brief "$out")"; fi
run "Delete the automation named live-proof-wake-$TOKEN and confirm it is gone." > /dev/null

# H5. Page check through execute. Proof: the raw tool result carries the harness line; the model's own browser does not count.
out=$(run "Use the execute tool and Bun.write (not a shell redirect) to write ./broken-$TOKEN.html containing exactly <script>window.Missing.start()</script>. Do not open or run it. Then reply with the tool result text.")
printf '%s\n' "$out" | tail -8 >> "$REPORT"
if tool_lines "$out" | grep -q 'Page check (harness)'; then ok "H5 the execute result carries the Page check (harness) report"
else bad "H5 no Page check (harness) line in any tool result (page_check and a Chrome are needed; a shell-written file is not checked)" "$(brief "$out")"; fi

# H6. Trajectory export of the planted session holds its content. Proof: the exported JSON contains the token and the session id.
db_args=(); [ -n "${LIVE_DB:-}" ] && db_args=(--db "$LIVE_DB")
traj=$(bun "$HERE/export-trajectories.ts" "${db_args[@]}" --session "${sidP:-none}" --min-messages 1 2>&1)
if printf '%s' "$traj" | grep -q "branch-$TOKEN" && printf '%s' "$traj" | grep -q "\"session\":\"$sidP\""; then ok "H6 the session exports as chat-format JSONL with its content"; else bad "H6 the export lacks the token or session id" "$(head6 "$traj")"; fi

# H7. A Code Mode script lost to a restart is reported with the calls it had made (B-27). Proof: the notice text is in the session.
if [ "$RESTART" = 1 ]; then
  # `opencode run` stays attached until a background job ends, so run it in the background and restart while the script is still
  # running; restarting after it finished would test nothing. The unique sleep length is how the running script is spotted.
  h7out="$ROOT/h7.out"
  (cd "$PROJ" && timeout 600 "$OC" run -m "$MODEL" --format json "Call the execute tool once with background true and a script that makes one shell tool call running exactly: sleep 331 (find the shell tool with the search function if you do not know its name). Do not wait for it. Reply 'started'." > "$h7out" 2>&1) &
  h7pid=$!
  running() { pgrep -xf "sleep 331" >/dev/null; }
  if until_ok 180 running; then "$OC" service restart >/dev/null 2>&1; started7=1; else started7=""; fi
  kill "$h7pid" 2>/dev/null; wait "$h7pid" 2>/dev/null
  out=$(cat "$h7out"); sid7=$(sid_of "$out")
  # The notice is admitted without waking the session, so it sits in session_inbox until the session next runs; look in both places.
  seen() { [ "$(sqlite3 "$DB" "select (select count(*) from session_message where session_id='$sid7' and data like '%$1%') + (select count(*) from session_inbox where session_id='$sid7' and payload like '%$1%')" 2>/dev/null)" -ge 1 ]; }
  seen_interrupted() { seen "Interrupted by server restart"; }
  seen_calls() { seen "Calls recorded before the restart"; }
  if [ -z "$started7" ]; then bad "H7a the background script never started a shell call (sleep 331), so no restart was tried" "$(brief "$out")"
  elif [ -n "$sid7" ] && until_ok 120 seen_interrupted; then ok "H7a the restart left a notice that the script was interrupted"; else bad "H7a no restart notice in session ${sid7:-?}" "$(brief "$out")"; fi
  if seen_calls; then ok "H7b the notice lists the calls the lost script had made"; else bad "H7b the notice has no recorded calls (the script must have made a tool call before the restart)" "$(brief "$out")"; fi
  pkill -xf "sleep 331" 2>/dev/null
else say "SKIP  H7 restart notice (--no-restart)"; fi

# Cleanup: the memory entry, the scratch project.
sed -i "/branch-$TOKEN/d" "$HOME_H/MEMORY.md" 2>/dev/null
rm -rf "$ROOT"
say "---- $pass passed, $fail failed  (report: $REPORT)"
[ "$fail" -eq 0 ]
