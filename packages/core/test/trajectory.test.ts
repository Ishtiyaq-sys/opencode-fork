import { describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, readFileSync } from "fs"
import os from "os"
import path from "path"
import { Trajectory } from "@opencode/core/trajectory"

const assistant = {
  content: [
    { type: "reasoning", text: "thinking" },
    { type: "text", text: "Listing it." },
    { type: "tool", id: "c1", name: "shell", state: { status: "completed", input: { command: "ls" }, content: [{ type: "text", text: "a.txt" }] } },
  ],
}

describe("Trajectory", () => {
  test("keeps user text, assistant text, tool calls and results, and drops reasoning and other rows", () => {
    expect(
      Trajectory.convert([
        { type: "user", data: { text: "list files" } },
        { type: "idle", data: {} },
        { type: "assistant", data: assistant },
        { type: "assistant", data: { content: [] } },
      ]),
    ).toEqual([
      { role: "user", content: "list files" },
      { role: "assistant", content: "Listing it.", tool_calls: [{ id: "c1", name: "shell", arguments: { command: "ls" } }] },
      { role: "tool", tool_call_id: "c1", content: "a.txt" },
    ])
  })

  test("masks credential shapes", () => {
    const [message] = Trajectory.convert([{ type: "user", data: { text: "key sk-abcdefghijklmnopqrstuvwx and ghp_abcdefghijklmnopqrstuvwxyz" } }])
    expect(message).toEqual({ role: "user", content: "key [redacted] and [redacted]" })
  })

  test("the export script writes one JSON line per session and skips short ones", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "traj-"))
    const file = path.join(dir, "o.db")
    const db = new Database(file)
    db.run("create table session_v2 (id text, time_created integer)")
    db.run("create table session_message (session_id text, type text, seq integer, data text)")
    db.run("insert into session_v2 values ('s1', 2), ('s2', 1)")
    const add = db.query("insert into session_message values (?, ?, ?, ?)")
    add.run("s1", "user", 1, JSON.stringify({ text: "hi" }))
    add.run("s1", "assistant", 2, JSON.stringify({ ...assistant, model: { id: "m1" } }))
    add.run("s2", "user", 1, JSON.stringify({ text: "only one" }))
    db.close()
    const out = path.join(dir, "out.jsonl")
    const run = Bun.spawnSync(["bun", path.resolve(import.meta.dir, "../../../scripts/export-trajectories.ts"), "--db", file, "--out", out])
    expect(run.exitCode).toBe(0)
    const lines = readFileSync(out, "utf8").trim().split("\n").map((line) => JSON.parse(line))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ session: "s1", model: "m1" })
    expect(lines[0].messages).toHaveLength(3)
  })
})
