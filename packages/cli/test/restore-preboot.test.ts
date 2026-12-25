import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { BackupFiles } from "@opencode/server/restore"

process.env.OPENCODE_RESTORE_PREBOOT_SKIP = "1"
const { othersRunning, run } = await import("../src/restore-preboot")

test("a pending restore is applied at start only when no other OpenCode runs, and puts the backed-up files back", async () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-restore-"))
  const home = path.join(root, "home")
  const data = path.join(root, "data")
  const config = path.join(root, "config")
  fs.mkdirSync(path.join(data, "memory"), { recursive: true })
  fs.mkdirSync(config, { recursive: true })
  fs.writeFileSync(path.join(data, "memory", "a.md"), "before\n")
  fs.writeFileSync(path.join(config, "opencode.json"), "{}")
  const key = await BackupFiles.loadKey(home)
  const places = { home, data, config }
  const written = await BackupFiles.write({
    folder: path.join(home, "backups", "bkp_1_manual"),
    id: "bkp_1_manual",
    kind: "manual",
    key,
    sources: BackupFiles.placesOf(places),
  })
  expect(written).not.toBe("cancelled")
  fs.writeFileSync(path.join(data, "memory", "a.md"), "after\n")
  fs.mkdirSync(path.join(home, "control"), { recursive: true })
  fs.writeFileSync(BackupFiles.pendingFile(home), JSON.stringify({ id: "bkp_1_manual", at: Date.now() }))
  // Another live process holds the data: the restore waits.
  fs.mkdirSync(path.join(home, "control", "live"), { recursive: true })
  const other = Bun.spawn(["sleep", "30"])
  fs.writeFileSync(path.join(home, "control", "live", `${other.pid}.json`), JSON.stringify({ pid: other.pid }))
  expect(othersRunning(home)).toBe(true)
  expect(await run(home, places)).toBeUndefined()
  expect(fs.readFileSync(path.join(data, "memory", "a.md"), "utf8")).toBe("after\n")
  other.kill()
  await other.exited
  const result = await run(home, places)
  expect(result).toMatchObject({ ok: true, id: "bkp_1_manual" })
  expect(fs.readFileSync(path.join(data, "memory", "a.md"), "utf8")).toBe("before\n")
  expect(fs.existsSync(BackupFiles.pendingFile(home))).toBe(false)
  expect(fs.existsSync(path.join(home, "backups", result!.safetyBackup!, "manifest.json"))).toBe(true)
})

test("a restore that died part-way resumes with the folder set aside as the original and no second safety backup", async () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-restore-resume-"))
  const home = path.join(root, "home")
  const data = path.join(root, "data")
  const config = path.join(root, "config")
  fs.mkdirSync(path.join(data, "memory"), { recursive: true })
  fs.mkdirSync(path.join(data, "skills", "s", "node_modules", "dep"), { recursive: true })
  fs.mkdirSync(config, { recursive: true })
  fs.writeFileSync(path.join(data, "memory", "a.md"), "backed up\n")
  fs.writeFileSync(path.join(data, "skills", "s", "SKILL.md"), "skill\n")
  fs.writeFileSync(path.join(data, "skills", "s", "node_modules", "dep", "index.js"), "dep\n")
  const key = await BackupFiles.loadKey(home)
  const places = { home, data, config }
  await BackupFiles.write({
    folder: path.join(home, "backups", "bkp_2_manual"),
    id: "bkp_2_manual",
    kind: "manual",
    key,
    sources: BackupFiles.placesOf(places),
  })
  // The crash: memory was set aside (the original) and a half-restored folder sits in its place.
  fs.renameSync(path.join(data, "memory"), path.join(data, "memory.pre-restore-bkp_2_manual"))
  fs.mkdirSync(path.join(data, "memory"))
  fs.writeFileSync(path.join(data, "memory", "half.md"), "half\n")
  fs.mkdirSync(path.join(home, "control"), { recursive: true })
  fs.writeFileSync(BackupFiles.pendingFile(home), JSON.stringify({ id: "bkp_2_manual", at: Date.now() }))
  fs.writeFileSync(
    BackupFiles.progressFile(home),
    JSON.stringify({ id: "bkp_2_manual", safetyBackup: "bkp_earlier_pre_restore", done: [] }),
  )
  const result = await run(home, places)
  expect(result).toMatchObject({ ok: true, safetyBackup: "bkp_earlier_pre_restore" })
  expect(fs.readdirSync(path.join(data, "memory"))).toEqual(["a.md"])
  expect(fs.existsSync(path.join(data, "memory.pre-restore-bkp_2_manual"))).toBe(false)
  // Dependencies left out of the backup are carried over from the old folder at any depth.
  expect(fs.readFileSync(path.join(data, "skills", "s", "node_modules", "dep", "index.js"), "utf8")).toBe("dep\n")
  expect(fs.readdirSync(path.join(home, "backups")).filter((name) => name.endsWith("_pre_restore"))).toEqual([])
})
