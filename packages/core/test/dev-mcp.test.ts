import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { DevMcp } from "@opencode/core/dev-mcp"

const script = path.resolve(import.meta.dir, "../../../scripts/dev-mcp.ts")

test("every entry starts disabled and the database one is read-only", () => {
  expect(Object.values(DevMcp.servers).every((server) => server.enabled === false)).toBe(true)
  expect(DevMcp.servers.database).toMatchObject({ command: expect.arrayContaining(["--readonly"]) })
})

test("the script previews, then adds only the missing entries and keeps a backup", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dev-mcp-"))
  const file = path.join(dir, "opencode.json")
  writeFileSync(file, JSON.stringify({ mcp: { sentry: { type: "remote", url: "https://mine.example/mcp", enabled: true } } }))
  const run = (...args: string[]) => Bun.spawnSync(["bun", script, "--config", file, ...args], { stdout: "pipe", stderr: "pipe" })
  expect(run().exitCode).toBe(0)
  expect(JSON.parse(readFileSync(file, "utf8")).mcp.linear).toBeUndefined()
  expect(run("--yes").exitCode).toBe(0)
  const mcp = JSON.parse(readFileSync(file, "utf8")).mcp
  expect(Object.keys(mcp).toSorted()).toEqual(["database", "figma", "linear", "sentry"])
  expect(mcp.sentry.url).toBe("https://mine.example/mcp")
  expect(JSON.parse(readFileSync(`${file}.before-dev-mcp`, "utf8")).mcp.linear).toBeUndefined()
  expect(run("--yes").stdout.toString()).toContain("nothing to add")
})
