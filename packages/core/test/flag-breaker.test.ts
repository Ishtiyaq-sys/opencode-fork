import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { Flag } from "@opencode/core/flag"
import { Breaker } from "@opencode/core/flag/breaker"
import { ConfigFlag } from "@opencode/schema/config/flag"
import { Effect } from "effect"

let home: string
const previous = process.env.OPENCODE_HARNESS_HOME

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "breaker-"))
  process.env.OPENCODE_HARNESS_HOME = home
})
afterEach(() => {
  if (previous === undefined) delete process.env.OPENCODE_HARNESS_HOME
  else process.env.OPENCODE_HARNESS_HOME = previous
  fs.rmSync(home, { recursive: true, force: true })
})

const flags = () =>
  Effect.runPromise(Flag.all.pipe(Effect.provide(Flag.testLayer([], { overrides: "harness_probe,todo" }))))

describe("breaker drill", () => {
  test("trips, drains and re-arms one flag without touching the others", async () => {
    expect((await flags()).harness_probe).toEqual({ enabled: true, source: "env" })

    Breaker.trip("harness_probe", "drill")
    const tripped = await flags()
    expect(tripped.harness_probe).toEqual({ enabled: false, source: "breaker" })
    expect(tripped.todo).toEqual({ enabled: true, source: "env" })

    Breaker.rearm("harness_probe")
    expect((await flags()).harness_probe.enabled).toBe(true)

    Breaker.drain("harness_probe", "drill")
    expect((await flags()).harness_probe).toEqual({ enabled: false, source: "breaker" })
    Breaker.rearm("harness_probe")
    expect((await flags()).harness_probe.enabled).toBe(true)
  })

  test("drains a flag that requires a tripped one, and only that flag", async () => {
    ConfigFlag.requires.todo = ["harness_probe"]
    try {
      const before = await flags()
      Breaker.trip("harness_probe", "drill")
      const result = await flags()
      expect(before.todo.enabled).toBe(true)
      expect(result.todo).toEqual({ enabled: false, source: "breaker" })
      expect(result.artifacts).toEqual(before.artifacts)
    } finally {
      delete ConfigFlag.requires.todo
    }
  })
})

describe("breaker state file", () => {
  test("keeps the previous table when a write was killed before the rename", () => {
    Breaker.trip("harness_probe", "first")
    fs.writeFileSync(path.join(home, "breakers.json.999.tmp"), '{"version":1,"flags":{"todo":{"sta')
    expect(Breaker.load().flags.harness_probe?.state).toBe("off")
    expect(Breaker.load().flags.todo).toBeUndefined()
  })

  test("reads a table it cannot parse as empty rather than turning flags off", () => {
    fs.writeFileSync(path.join(home, "breakers.json"), "{ not json")
    expect(Breaker.blocked(Breaker.load(), "harness_probe")).toBe(false)
  })

  test("reads a newer version's table and ignores fields it does not know", () => {
    fs.writeFileSync(
      path.join(home, "breakers.json"),
      JSON.stringify({ version: 7, flags: { harness_probe: { state: "off", at: 1, extra: "x" } }, other: 1 }),
    )
    expect(Breaker.blocked(Breaker.load(), "harness_probe")).toBe(true)
  })
})

describe("canary", () => {
  test("gives a mission the same answer every time and respects the fraction", () => {
    Breaker.canary("harness_probe", 0.3)
    const table = Breaker.load()
    const ids = Array.from({ length: 1000 }, (_, i) => `ses_${i}`)
    const inside = ids.filter((id) => Breaker.inCanary(table, "harness_probe", id))
    expect(inside.length).toBeGreaterThan(220)
    expect(inside.length).toBeLessThan(380)
    expect(ids.filter((id) => Breaker.inCanary(table, "harness_probe", id))).toEqual(inside)
    expect(Breaker.inCanary(table, "todo", "ses_1")).toBe(true)
  })
})

describe("guard", () => {
  test("falls back for each fault, trips on the limit, and lets an interrupt through", async () => {
    const failing = Effect.fail("boom")
    const run = () => Effect.runPromise(Breaker.guard("harness_probe", failing, Effect.succeed("old path")))
    expect(await run()).toBe("old path")
    expect(await run()).toBe("old path")
    expect(Breaker.blocked(Breaker.load(), "harness_probe")).toBe(false)
    expect(await run()).toBe("old path")
    expect(Breaker.load().flags.harness_probe).toMatchObject({ state: "off", reason: expect.stringContaining("3 faults") })

    Breaker.rearm("harness_probe")
    const exit = await Effect.runPromiseExit(
      Breaker.guard("harness_probe", Effect.interrupt, Effect.succeed("old path")),
    )
    expect(exit._tag).toBe("Failure")
    expect(Breaker.blocked(Breaker.load(), "harness_probe")).toBe(false)
  })

  test("passes a successful result through", async () => {
    expect(await Effect.runPromise(Breaker.guard("harness_probe", Effect.succeed(1), Effect.succeed(2)))).toBe(1)
  })
})
