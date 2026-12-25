import { describe, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { Effect } from "effect"
import type { FindInstall } from "@opencode/core/find/install"
import { FindTry } from "@opencode/core/find/try"

const card = (config: FindInstall.Card["plan"], blocked = false): FindInstall.Card => ({
  id: "0123456789abcdef",
  kind: "mcp",
  name: "x",
  source: "mcp-registry",
  sourceUrl: "https://x",
  plan: config,
  findings: [],
  tokens: 1,
  blocked,
  notes: [],
})
const local = (command: string[]) => card({ type: "mcp", config: { type: "local", command }, environment: [] })

// A stand-in MCP server: answers initialize and tools/list on stdin and stdout, as a real one does.
const serverFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "try-")), "server.ts")
fs.writeFileSync(
  serverFile,
  `for await (const line of console) {
  const message = JSON.parse(line)
  if (message.method === "initialize") console.log(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "fake", version: "1" } } }))
  if (message.method === "tools/list") console.log(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { tools: [{ name: "query" }, { name: "schema" }] } }))
}
`,
)
const unconfined: FindTry.Spawn = (command) =>
  Bun.spawn([...command], { stdin: "pipe", stdout: "pipe", stderr: "pipe" })
const run = (value: FindInstall.Card, options: Parameters<typeof FindTry.run>[1]) =>
  Effect.runPromise(FindTry.run(value, options))

describe("F8: try a server once", () => {
  test("it starts, answers the handshake, and names its tools", async () => {
    expect(await run(local(["bun", serverFile]), { spawn: unconfined, confined: true })).toEqual({
      ok: true,
      tools: ["query", "schema"],
      detail: "it started and offers 2 tools",
    })
  })

  test("a server that exits before answering is reported with what it printed, not as working", async () => {
    const outcome = await run(local(["bun", "-e", "console.error('missing API_KEY'); process.exit(1)"]), {
      spawn: unconfined,
      confined: true,
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.detail).toContain("missing API_KEY")
  })

  test("a server that never answers is stopped at the time limit", async () => {
    const outcome = await run(local(["bun", "-e", "setInterval(() => {}, 1000)"]), {
      spawn: unconfined,
      confined: true,
      timeoutMs: 300,
    })
    expect(outcome.ok).toBe(false)
  })

  test("nothing runs without confinement, for a skill, for a remote server or for a blocked card", async () => {
    await expect(run(local(["bun", serverFile]), { spawn: unconfined, confined: false })).rejects.toThrow(
      "never tried without it",
    )
    await expect(
      run(card({ type: "skill", commit: "a".repeat(40), sha256: "b".repeat(64), bytes: 1, files: ["SKILL.md"], digest: "" }), { confined: true }),
    ).rejects.toThrow("Only a local")
    await expect(
      run(card({ type: "mcp", config: { type: "remote", url: "https://x.example/mcp" }, environment: [] }), {
        confined: true,
      }),
    ).rejects.toThrow("Only a local")
    await expect(
      run({ ...local(["bun", serverFile]), blocked: true }, { spawn: unconfined, confined: true }),
    ).rejects.toThrow("blocking finding")
  })

  test("the sandbox hides the real home, starts from an empty environment and keeps the system read-only", () => {
    const command = FindTry.sandboxCommand(["npx", "-y", "pkg@1"], { home: "/home/me", path: "/usr/bin" })
    const joined = command.join(" ")
    expect(joined).toContain("--ro-bind / /")
    expect(joined).toContain("--tmpfs /home/me")
    expect(joined).toContain("--clearenv")
    expect(joined).toContain("--setenv HOME /tmp/home")
    expect(command.slice(-4)).toEqual(["--", "npx", "-y", "pkg@1"].slice(-4))
    expect(joined).not.toContain("--bind ")
  })
})
