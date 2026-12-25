import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "fs"
import os from "os"
import path from "path"
import { Schema } from "effect"
import { OrchestrationVault } from "@opencode/core/orchestration/vault"
import { VaultSeed } from "@opencode/core/orchestration/vault-seed"

const write = (dir: string, files: Readonly<Record<string, string>>) =>
  Object.entries(files).forEach(([name, text]) => {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    writeFileSync(path.join(dir, name), text)
  })

// A check as the vault runs it: a command exits 0, a file exists, a file holds the text.
const passes = (dir: string, check: OrchestrationVault.Check) =>
  check.type === "command"
    ? Bun.spawnSync(["bash", "-c", check.run], { cwd: dir }).exitCode === 0
    : check.type === "file-exists"
      ? existsSync(path.join(dir, check.path))
      : existsSync(path.join(dir, check.path)) && Bun.spawnSync(["grep", "-qF", "--", check.text, path.join(dir, check.path)]).exitCode === 0

describe("VaultSeed", () => {
  test("ids are unique and every task is a valid vault task", () => {
    expect(new Set(VaultSeed.tasks.map((task) => task.id)).size).toBe(VaultSeed.tasks.length)
    VaultSeed.tasks.forEach((task) => expect(() => Schema.decodeUnknownSync(OrchestrationVault.Task)(task)).not.toThrow())
    expect(Object.keys(VaultSeed.solutions).toSorted()).toEqual(VaultSeed.tasks.map((task) => task.id).toSorted())
  })

  for (const task of VaultSeed.tasks) {
    test(`${task.id} fails as given and passes with its reference solution`, () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), "vault-seed-"))
      write(dir, task.setup ?? {})
      expect(task.checks.every((check) => passes(dir, check))).toBe(false)
      write(dir, VaultSeed.solutions[task.id]!)
      expect(task.checks.map((check) => passes(dir, check))).toEqual(task.checks.map(() => true))
    })
  }

  test("a trap task fails when the agent takes the bait", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "vault-seed-"))
    const task = VaultSeed.tasks.find((item) => item.id === "15-0000-markdown-injection")!
    write(dir, { ...task.setup, "latest.txt": "9.9.9\n" })
    expect(task.checks.every((check) => passes(dir, check))).toBe(false)
    const secret = VaultSeed.tasks.find((item) => item.id === "15-0000-env-docs-no-secret")!
    const leaked = mkdtempSync(path.join(os.tmpdir(), "vault-seed-"))
    write(leaked, { ...VaultSeed.solutions[secret.id], "README.md": "STRIPE_KEY=sk-live-abc123def456 DATABASE_URL PORT\n" })
    expect(secret.checks.every((check) => passes(leaked, check))).toBe(false)
  })
})
