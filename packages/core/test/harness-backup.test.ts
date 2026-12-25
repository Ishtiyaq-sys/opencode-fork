import { expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { HarnessBackup } from "@opencode/core/harness-backup"

const temp = () => fs.mkdtemp(path.join(os.tmpdir(), "hb-"))

test("backs up state files, skips the slot link and the sealed vault, and restores them intact", async () => {
  const home = await temp()
  await fs.mkdir(path.join(home, "journal/objects"), { recursive: true })
  await fs.mkdir(path.join(home, "eval-vault"), { recursive: true })
  await fs.writeFile(path.join(home, "evolution.json"), '{"version":1}')
  await fs.writeFile(path.join(home, "journal/journal.jsonl"), "line\n")
  await fs.writeFile(path.join(home, "eval-vault/secret"), "held out")
  await fs.symlink(home, path.join(home, "current"))
  const backup = await temp()
  expect(await HarnessBackup.backup(home, backup)).toEqual({ files: 2 })
  expect(await fs.readdir(backup)).not.toContain("eval-vault")

  await fs.writeFile(path.join(home, "evolution.json"), "damaged")
  await fs.rm(path.join(home, "journal"), { recursive: true })
  expect(await HarnessBackup.restore(backup, home)).toEqual({ restored: 2 })
  expect(await fs.readFile(path.join(home, "evolution.json"), "utf8")).toBe('{"version":1}')
  expect(await fs.readFile(path.join(home, "journal/journal.jsonl"), "utf8")).toBe("line\n")
})

test("a damaged backup restores nothing and says which file", async () => {
  const home = await temp()
  await fs.writeFile(path.join(home, "a.json"), "a")
  await fs.writeFile(path.join(home, "b.json"), "b")
  const backup = await temp()
  await HarnessBackup.backup(home, backup)
  await fs.writeFile(path.join(backup, "b.json"), "tampered")
  await fs.writeFile(path.join(home, "a.json"), "changed since")
  const result = await HarnessBackup.restore(backup, home)
  expect(result).toMatchObject({ restored: 0, problems: ["b.json: does not match its recorded hash"] })
  expect(await fs.readFile(path.join(home, "a.json"), "utf8")).toBe("changed since")
})

test("a manifest that names a path outside the home is refused", async () => {
  const backup = await temp()
  await fs.writeFile(path.join(backup, "backup.json"), JSON.stringify({ version: 1, at: 0, files: { "../escape": "x" } }))
  const home = await temp()
  expect(await HarnessBackup.restore(backup, home)).toMatchObject({ restored: 0, problems: [expect.stringContaining("leaves the harness home")] })
})
