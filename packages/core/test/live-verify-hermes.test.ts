import { describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "fs"
import os from "os"
import path from "path"

const script = path.resolve(import.meta.dir, "../../../scripts/live-verify-hermes.sh")

// A stand-in for `opencode` that does what a working harness does (or, when it lies, only says so). It makes real files and
// background loops, so the script's file and database proofs are exercised; the model is not involved.
const FAKE = `#!/usr/bin/env bash
if [ "$1" = service ]; then
  pkill -xf "sleep 331"
  if [ "$FAKE_MODE" = good ] && [ -f "$FAKE_DIR/sid7" ]; then
    sqlite3 "$LIVE_DB" "insert into session_inbox values ('$(cat "$FAKE_DIR/sid7")', 'x', '{\\"text\\":\\"Interrupted by server restart. Calls recorded before the restart\\"}')"
  fi
  exit 0
fi
prompt="\${@: -1}"
tool() { printf '{"type":"tool_use","sessionID":"%s","part":{"tool":"%s","state":{"status":"completed","output":"%s"}}}\\n' "$2" "$1" "$3"; }
loop() { ( while :; do eval "$1"; sleep 1; done ) >/dev/null 2>&1 & echo $! > "$FAKE_DIR/$2.pid"; }
case "$prompt" in
  "Save this note"*)
    tok=$(grep -oE 'branch-qx[0-9]+' <<<"$prompt")
    tool laptop_memory ses_FAKE1 saved
    if [ "$FAKE_MODE" = good ]; then mkdir -p "$OPENCODE_HARNESS_HOME"; echo "- deploy_branch: $tok" >> "$OPENCODE_HARNESS_HOME/MEMORY.md"; echo "$tok" > "$FAKE_DIR/tok"; fi
    echo saved ;;
  "Remember this exact word"*)
    tok=$(grep -oE 'branch-qx[0-9]+' <<<"$prompt")
    if [ "$FAKE_MODE" = good ]; then sqlite3 "$LIVE_DB" "insert into session_search(rowid, user_text) values (1, '$tok'); insert into session_search_document values (1, 'm1', 'ses_FAKEP'); insert or ignore into session_v2 values ('ses_FAKEP', 1); insert into session_message values ('ses_FAKEP', 'user', 1, '{\\"text\\":\\"$tok\\"}')"; fi
    echo ses_FAKEP ;;
  "Read your memory"*) tool laptop_memory ses_FAKE2 "$(cat "$FAKE_DIR/tok" 2>/dev/null)"; cat "$FAKE_DIR/tok" 2>/dev/null ;;
  "Use the session search"*) tool opencode.session.search ses_FAKE3 x; [ "$FAKE_MODE" = good ] && echo ses_FAKEP ;;
  "Create an automation named live-proof-tick"*) loop "echo tick >> '$PWD/tick.txt'" tick ;;
  "Delete the automation named live-proof-tick"*) kill "$(cat "$FAKE_DIR/tick.pid")" ;;
  "Create an automation named live-proof-wake"*)
    word=$(grep -oE 'WOKEN-qx[0-9]+' <<<"$prompt"); loop "[ -e '$PWD/wake' ] && echo $word > '$PWD/woken.txt'" wake ;;
  "Delete the automation named live-proof-wake"*) kill "$(cat "$FAKE_DIR/wake.pid")" ;;
  "Use the execute tool and Bun.write"*)
    if [ "$FAKE_MODE" = good ]; then tool execute ses_FAKE5 "Page check (harness): found 1 problem"; else tool execute ses_FAKE5 ok; fi ;;
  "Call the execute tool once with background"*) echo ses_FAKE7 > "$FAKE_DIR/sid7"; sleep 331 >/dev/null 2>&1 & tool execute ses_FAKE7 started; sleep 60 ;;
esac
`

const verify = (mode: "good" | "liar") => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "live-hermes-"))
  const bin = path.join(dir, "opencode")
  writeFileSync(bin, FAKE)
  chmodSync(bin, 0o755)
  const state = path.join(dir, "state")
  mkdirSync(state)
  const db = path.join(dir, "fake.db")
  const sql = new Database(db)
  sql.run("create table session_v2 (id text primary key, time_created integer)")
  sql.run("create table session_message (session_id text, type text, seq integer, data text)")
  sql.run("create virtual table session_search using fts5(title, summary, user_text, assistant_text)")
  sql.run("create table session_search_document (id integer primary key, source_id text, session_id text)")
  sql.run("create table session_inbox (session_id text, type text, payload text)")
  sql.close()
  const report = path.join(dir, "report.txt")
  const config = path.join(dir, "config")
  mkdirSync(path.join(config, "opencode"), { recursive: true })
  writeFileSync(path.join(config, "opencode", "opencode.json"), JSON.stringify({ experimental: { orchestration: { directory: "/x" } } }))
  const run = Bun.spawnSync(["bash", script, "--model-unused"], {
    env: { ...process.env, OPENCODE_BIN: bin, XDG_CONFIG_HOME: config, OPENCODE_FLAGS: "", LIVE_FAST: "1", LIVE_DB: db, LIVE_REPORT: report, OPENCODE_HARNESS_HOME: path.join(dir, "harness"), FAKE_MODE: mode, FAKE_DIR: state },
    stdout: "pipe",
    stderr: "pipe",
  })
  return { code: run.exitCode, report: readFileSync(report, "utf8"), config: JSON.parse(readFileSync(path.join(config, "opencode", "opencode.json"), "utf8")), backup: readFileSync(path.join(config, "opencode", "opencode.json.before-live-verify"), "utf8") }
}

describe("live-verify-hermes.sh proves from files, not from claims", () => {
  test("a working harness passes every check", () => {
    const result = verify("good")
    expect(result.report).not.toContain("FAIL")
    expect(result.report).toMatch(/H1a.*H1b.*H2a.*H2b.*H3a.*H3b.*H4a.*H4b.*H5.*H6.*H7a.*H7b/s)
    expect(result.code).toBe(0)
    // The laptop flag is switched on without losing what the config already had, and the old file is kept.
    expect(result.config.experimental).toEqual({ orchestration: { directory: "/x" }, laptop: true })
    expect(JSON.parse(result.backup).experimental.laptop).toBeUndefined()
  }, 180_000)

  test("a harness that only claims to save, to check pages and to report a restart fails those checks and keeps the rest", () => {
    const result = verify("liar")
    for (const name of ["H1a", "H1b", "H2a", "H2b", "H5", "H6", "H7a", "H7b"]) expect(result.report).toContain(`FAIL  ${name}`)
    for (const name of ["H3a", "H3b", "H4a", "H4b"]) expect(result.report).toContain(`PASS  ${name}`)
    expect(result.code).not.toBe(0)
  }, 180_000)
})
