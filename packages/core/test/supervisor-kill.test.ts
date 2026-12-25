import { afterEach, beforeEach, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { killAt } from "./lib/kill"

let home: string
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "supervisor-kill-"))
})
afterEach(() => fs.rmSync(home, { recursive: true, force: true }))

const revive = path.resolve(import.meta.dir, "../src/orchestration/supervisor/revive.ts")
// Stops the child just before the first rename of a supervisor file, with the new content already written beside the old.
const pausedBeforeRename = (body: string) => `
  import fsp from "fs/promises"
  const rename = fsp.rename
  fsp.rename = async (...args) => { console.log("BEFORE_RENAME"); await new Promise((resolve) => setTimeout(resolve, 30000)); return rename(...args) }
  const revive = await import(${JSON.stringify(revive)})
  ${body}`
const env = () => ({ OPENCODE_HARNESS_HOME: home })
const evolution = () => JSON.parse(fs.readFileSync(path.join(home, "evolution.json"), "utf8"))

test("a kill -9 between writing the run ledger and renaming it keeps the previous ledger", async () => {
  fs.writeFileSync(path.join(home, "evolution.json"), JSON.stringify({ version: 1, stable: "blue", current: "blue", greenRuns: 0, swaps: [], runs: [{ slot: "blue", cost: 1, ok: true, at: 1 }], quarantine: [], upgrades: 0 }))
  await killAt(pausedBeforeRename(`await revive.record("blue", 2, false)`), "BEFORE_RENAME", env())
  expect(evolution().runs).toEqual([{ slot: "blue", cost: 1, ok: true, at: 1 }])
})

test("a kill -9 between making the new link and renaming it leaves `current` on the old slot", async () => {
  fs.mkdirSync(path.join(home, "slots/blue"), { recursive: true })
  fs.mkdirSync(path.join(home, "slots/green"), { recursive: true })
  fs.symlinkSync(path.join(home, "slots/blue"), path.join(home, "current"))
  await killAt(pausedBeforeRename(`await revive.swap("green", "test")`), "BEFORE_RENAME", env())
  expect(fs.readlinkSync(path.join(home, "current"))).toBe(path.join(home, "slots/blue"))
  expect(fs.existsSync(path.join(home, "evolution.json"))).toBe(false)
})
