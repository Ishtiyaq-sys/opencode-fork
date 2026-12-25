#!/usr/bin/env bash
# One command to check the gap work: typecheck, the new tests, and a smoke run of each new script.
# Run: bash scripts/verify-gaps.sh        (nothing here restarts the service or touches your config)
# At the end it prints what only your own machine can check (a real Chrome, Resolve, Signal, the sealed vault).
set -u
cd "$(dirname "$0")/.."
fail=0
step() { printf '\n==== %s\n' "$1"; }
ok() { printf 'PASS  %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; fail=1; }
check() { local name=$1; shift; if "$@" >"${TMPDIR:-/tmp}/verify-gaps.out" 2>&1; then ok "$name"; else bad "$name"; tail -n 15 "${TMPDIR:-/tmp}/verify-gaps.out"; fi; }

step "typecheck (packages/core)"
check "bun typecheck" bash -c 'cd packages/core && bun typecheck'

step "new and changed tests (packages/core)"
tests=(
  test/laptop/gateway.test.ts test/trajectory.test.ts test/skill-hub.test.ts test/dev-mcp.test.ts test/vault-seed.test.ts
  test/resolve-bridge.test.ts test/event-kill.test.ts test/supervisor-kill.test.ts test/job.test.ts test/session-park.test.ts
  test/session-runner "test/page-check.test.ts -t pagesWritten"
)
for t in "${tests[@]}"; do check "$t" bash -c "cd packages/core && bun test $t 2>&1 | grep -E '^ *[0-9]+ fail' | grep -q ' 0 fail'"; done

step "script smoke checks"
scratch=$(mktemp -d)
check "export-trajectories runs on your database" bash -c "bun scripts/export-trajectories.ts --limit 50 --out $scratch/t.jsonl && test -s $scratch/t.jsonl"
check "skill-hub lists and publishes a catalog" bash -c "bun scripts/skill-hub.ts list | head -n 1 | grep -q . && bun scripts/skill-hub.ts index --out $scratch/index.json && test -s $scratch/index.json"
check "dev-mcp previews (changes nothing)" bash -c "bun scripts/dev-mcp.ts | grep -q -e '+ ' -e 'nothing to add'"
check "vault-seed-build writes ten tasks" bash -c "bun scripts/vault-seed-build.ts $scratch/seed | grep -q '10 tasks'"
check "resolve-bridge prints its help" bash -c "python3 scripts/resolve-bridge.py --help | grep -q 'Resolve must be running'"
rm -rf "$scratch"

step "what only your machine can check"
cat <<'TXT'
 1. Laptop and page-check browser tests (need a Chrome that can start):
      cd packages/core && bun test test/laptop test/page-check.test.ts
 2. Code Mode HTML is checked too (flag page_check): ask the agent to write a broken .html through the execute tool and
    read the "Page check (harness)" line in the result.
 3. Signal: run signal-cli-rest-api, set experimental.laptop gateway.signal {account, allowed_numbers, api_base}, text the bot.
 4. Resolve (Resolve running, external scripting on):  python3 scripts/resolve-bridge.py status
 5. Developer MCP entries (disabled until you enable them):  bun scripts/dev-mcp.ts --yes
 6. Ten new vault tasks:  bun scripts/vault-seed-build.ts /tmp/vault-new && bun ~/.opencode-harness/revive.ts seed /tmp/vault-new
 7. Skills catalog, hosted anywhere:  bun scripts/skill-hub.ts index --base <git-url> --out index.json
      then on another machine:  SKILL_HUB_INDEX=<url|file> bun scripts/skill-hub.ts search <words>
 8. Duplicate humanizer skill (decide which to keep):
      diff .opencode/skills/humanizer/SKILL.md ~/.config/opencode/skills/humanizer/SKILL.md
 9. CH-53 layer B (needs OPENAI_API_KEY, records a real call):
      cd packages/core && RECORD=true OPENAI_API_KEY=... bun test test/session-runner-recorded.test.ts
10. Whole live path after a restart:  bash scripts/verify-all.sh
TXT
[ "$fail" = 0 ] && echo && echo "verify-gaps: all checks passed" || { echo; echo "verify-gaps: something failed"; exit 1; }
