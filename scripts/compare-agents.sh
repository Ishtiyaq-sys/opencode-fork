#!/usr/bin/env bash
# The same tasks, model and checks for this harness and for Claude Code, one after the other, and a table at the end.
#   scripts/compare-agents.sh [rounds]      default 1; use 3 for numbers you can rely on
# Both run on Claude Haiku. Claude Code uses your own sign-in and runs commands as you, inside a scratch project.
set -euo pipefail
cd "$(dirname "$0")/.."
ROUNDS=${1:-1}
TASKS=(direct multi-file owner-scope owner-many-parts spreadsheet data dependency-install)
BASE=${COMPARE_HOME:-/var/tmp/oc-compare}
START=$(date -u +%FT%TZ)
for round in $(seq "$ROUNDS"); do
  echo "== round $round: this harness"
  ACCEPT_HOME=$BASE/harness scripts/quality-gate.sh "${TASKS[@]}" || true
  echo "== round $round: Claude Code"
  ACCEPT_AGENT=claude ACCEPT_HOME=$BASE/claude OMNIROUTE_API_KEY=unused scripts/quality-gate.sh "${TASKS[@]}" || true
done
START=$START BASE=$BASE bun -e '
const rows = (await Promise.all(["harness", "claude"].map((name) => Bun.file(`${process.env.BASE}/${name}/results.jsonl`).text().catch(() => "")))).join("\n").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.at >= process.env.START)
const mean = (list) => list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : 0
const cell = (list) => `${list.filter((r) => r.passed).length}/${list.length}  ${String(mean(list.map((r) => r.seconds))).padStart(4)} s  ${String(Math.round(mean(list.map((r) => r.tokens?.read ?? 0)) / 1000)).padStart(5)}k`
const line = (name, list) => console.log(name.padEnd(20), ["harness", "claude-code"].map((agent) => cell(list.filter((r) => r.agent === agent)).padEnd(24)).join(""))
console.log("\n" + "passed, mean time, mean tokens read".padEnd(45) + "\n" + "".padEnd(21) + "this harness".padEnd(24) + "Claude Code")
for (const name of new Set(rows.map((r) => r.name))) line(name, rows.filter((r) => r.name === name))
line("ALL", rows)
'
