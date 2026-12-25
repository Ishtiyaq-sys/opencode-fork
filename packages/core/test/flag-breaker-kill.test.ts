import { afterEach, beforeEach, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { Breaker } from "@opencode/core/flag/breaker"
import { killAt } from "./lib/kill"

let home: string
const previous = process.env.OPENCODE_HARNESS_HOME

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "breaker-kill-"))
  process.env.OPENCODE_HARNESS_HOME = home
})
afterEach(() => {
  if (previous === undefined) delete process.env.OPENCODE_HARNESS_HOME
  else process.env.OPENCODE_HARNESS_HOME = previous
  fs.rmSync(home, { recursive: true, force: true })
})

const breaker = path.resolve(import.meta.dir, "../src/flag/breaker.ts")

test("a kill -9 between writing the new table and renaming it leaves the previous table", async () => {
  Breaker.trip("harness_probe", "before the crash")
  // The child stops just before the rename, with the new table fully written beside the old one.
  await killAt(
    `import fs from "fs"
     const rename = fs.renameSync
     fs.renameSync = (...args) => { console.log("BEFORE_RENAME"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000); return rename(...args) }
     const { Breaker } = await import(${JSON.stringify(breaker)})
     Breaker.trip("todo", "during the crash")`,
    "BEFORE_RENAME",
    { OPENCODE_HARNESS_HOME: home },
  )
  const table = Breaker.load()
  expect(table.flags.harness_probe?.reason).toBe("before the crash")
  expect(table.flags.todo).toBeUndefined()
})

test("a failed write (disk full) leaves the previous table and reports the error", () => {
  Breaker.trip("harness_probe", "kept")
  const write = fs.writeFileSync
  fs.writeFileSync = () => {
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })
  }
  try {
    expect(() => Breaker.trip("todo", "cannot be saved")).toThrow("ENOSPC")
  } finally {
    fs.writeFileSync = write
  }
  const table = Breaker.load()
  expect(table.flags.harness_probe?.reason).toBe("kept")
  expect(table.flags.todo).toBeUndefined()
})
