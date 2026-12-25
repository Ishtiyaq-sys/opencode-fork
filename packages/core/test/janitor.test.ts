import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { Janitor } from "@opencode/core/janitor"

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "janitor-"))
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const write = (name: string, bytes: number, ageDays: number) => {
  const file = path.join(root, name)
  fs.writeFileSync(file, "x".repeat(bytes))
  const when = (Date.now() - ageDays * 86_400_000) / 1000
  fs.utimesSync(file, when, when)
  return file
}
const store = (overrides: Partial<Janitor.Store> = {}): Janitor.Store => ({
  name: "test",
  directory: root,
  quotaBytes: 100,
  evict: true,
  ...overrides,
})

describe("sweep", () => {
  test("removes the oldest entries first until the store is under quota", () => {
    write("old", 60, 3)
    write("mid", 60, 2)
    const fresh = write("new", 60, 1)
    const report = Janitor.sweep(store())
    expect(report.removed.map((file) => path.basename(file))).toEqual(["old", "mid"])
    expect(fs.existsSync(fresh)).toBe(true)
    expect(report.alarms).toEqual([])
  })

  test("never removes a pinned entry and says so when pinned data alone is over quota", () => {
    const pinned = write("pinned", 150, 9)
    write("other", 10, 1)
    const report = Janitor.sweep(store({ pinned: (entry) => entry === pinned }))
    expect(fs.existsSync(pinned)).toBe(true)
    expect(report.removed.map((file) => path.basename(file))).toEqual(["other"])
    expect(report.alarms[0]).toContain("pinned data over")
  })

  test("the real tool-output store never evicts a pinned file or the pin markers", () => {
    const dir = path.join(root, "tool-output")
    fs.mkdirSync(path.join(dir, ".pins"), { recursive: true })
    const cited = path.join(dir, "tool_a")
    const loose = path.join(dir, "tool_b")
    for (const [file, age] of [[cited, 9], [loose, 1]] as const) {
      fs.writeFileSync(file, "x".repeat(60))
      const when = (Date.now() - age * 86_400_000) / 1000
      fs.utimesSync(file, when, when)
    }
    fs.writeFileSync(path.join(dir, ".pins", "tool_a"), "")
    const [store] = Janitor.stores(root)
    const report = Janitor.sweep({ ...store!, quotaBytes: 100 })
    expect(report.removed).toEqual([loose])
    expect(fs.existsSync(cited)).toBe(true)
    expect(fs.existsSync(path.join(dir, ".pins", "tool_a"))).toBe(true)
  })

  test("only measures a store that must not be cut, and raises an alarm", () => {
    const file = write("repo", 500, 1)
    const report = Janitor.sweep(store({ evict: false }))
    expect(fs.existsSync(file)).toBe(true)
    expect(report.alarms[0]).toContain("over its 100 byte limit")
  })

  test("counts the bytes inside a directory entry", () => {
    const dir = path.join(root, "bundle")
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, "a"), "x".repeat(80))
    fs.writeFileSync(path.join(dir, "b"), "x".repeat(80))
    expect(Janitor.sweep(store()).removed).toEqual([dir])
    expect(fs.existsSync(dir)).toBe(false)
  })

  test("does nothing for a store that does not exist yet", () => {
    expect(Janitor.sweep(store({ directory: path.join(root, "missing") }))).toEqual({ removed: [], alarms: [] })
  })
})

describe("rotate", () => {
  test("shifts a large log to numbered copies and drops the oldest", () => {
    const log = path.join(root, "crash.log")
    for (const round of ["a", "b", "c", "d"]) {
      fs.writeFileSync(log, round.repeat(20))
      Janitor.rotate(log, 10, 2)
    }
    expect(fs.existsSync(log)).toBe(false)
    expect(fs.readFileSync(`${log}.1`, "utf8")).toBe("d".repeat(20))
    expect(fs.readFileSync(`${log}.2`, "utf8")).toBe("c".repeat(20))
    expect(fs.existsSync(`${log}.3`)).toBe(false)
  })

  test("leaves a small or missing log alone", () => {
    const log = path.join(root, "small.log")
    expect(Janitor.rotate(log, 10, 2)).toBe(false)
    fs.writeFileSync(log, "tiny")
    expect(Janitor.rotate(log, 10, 2)).toBe(false)
    expect(fs.readFileSync(log, "utf8")).toBe("tiny")
  })
})

test("soak: a simulated month of writes ends under quota with a bounded file count", () => {
  const quota = 50_000
  const files = (): string[] => fs.readdirSync(root)
  for (let day = 30; day >= 1; day--) {
    for (let output = 0; output < 24; output++) write(`d${day}-o${output}`, 1_000, day)
    Janitor.sweep(store({ quotaBytes: quota }))
    expect(files().length * 1_000).toBeLessThanOrEqual(quota)
  }
  expect(files().length).toBeLessThanOrEqual(50)
})
