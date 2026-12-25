import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopDaemon } from "@opencode/core/orchestration/laptop/daemon"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopTriggers } from "@opencode/core/orchestration/laptop/triggers"
import { Duration, Effect, Layer } from "effect"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"

const it = testEffect(Layer.empty)

const cron = (expression: string, when: Date) => {
  const fields = LaptopTriggers.parseCron(expression)
  if (!fields) throw new Error(`bad cron ${expression}`)
  return LaptopTriggers.cronMatches(fields, when)
}

describe("Phase 7.5: cron triggers (#13)", () => {
  it.live("fields, ranges, steps and lists match the right minutes", () =>
    Effect.sync(() => {
      // Local-time constructors: Monday 2026-11-23 08:30.
      const monday = new Date(2026, 10, 23, 8, 30)
      expect(cron("30 8 * * 1-5", monday)).toBe(true)
      expect(cron("30 8 * * 6,0", monday)).toBe(false)
      expect(cron("*/15 * * * *", monday)).toBe(true)
      expect(cron("*/20 * * * *", monday)).toBe(false)
      expect(cron("0-45/15 8 * * *", monday)).toBe(true)
      expect(cron("30 9 * * *", monday)).toBe(false)
      expect(cron("30 8 23 11 *", monday)).toBe(true)
      expect(cron("30 8 * * 7", new Date(2026, 10, 22, 8, 30))).toBe(true)
    }),
  )

  it.live("day of month and day of week combine with OR, as in cron", () =>
    Effect.sync(() => {
      const monday23 = new Date(2026, 10, 23, 0, 0)
      expect(cron("0 0 1 * 1", monday23)).toBe(true)
      expect(cron("0 0 1 * 2", monday23)).toBe(false)
    }),
  )

  it.live("malformed expressions are refused", () =>
    Effect.sync(() => {
      ;["", "* * * *", "61 * * * *", "* 24 * * *", "*/0 * * * *", "a b c d e", "5-2 * * * *"].forEach((expression) =>
        expect(LaptopTriggers.parseCron(expression)).toBeUndefined(),
      )
    }),
  )

  it.live("a cron source fires once per matching minute", () =>
    Effect.gen(function* () {
      const source = { kind: "cron", expression: "30 8 * * *" } as const
      const now = new Date(2026, 10, 23, 8, 30, 5)
      const first = yield* LaptopTriggers.evaluate(source, {}, now)
      expect(first.output).toContain("fired")
      const again = yield* LaptopTriggers.evaluate(source, first.state, new Date(2026, 10, 23, 8, 30, 35))
      expect(again.output).toBe("")
      const other = yield* LaptopTriggers.evaluate(source, first.state, new Date(2026, 10, 23, 8, 31, 5))
      expect(other.output).toBe("")
    }),
  )
})

const ICS = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT",
  "UID:standup-1",
  "SUMMARY:Daily stand",
  "  up",
  "DTSTART:20261123T090000",
  "RRULE:FREQ=DAILY",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:board-1",
  "SUMMARY:Board review",
  "DTSTART:20261127T143000Z",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:gym-1",
  "SUMMARY:Gym",
  "DTSTART:20261123T180000",
  "RRULE:FREQ=WEEKLY;BYDAY=MO,WE",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "UID:holiday-1",
  "SUMMARY:Holiday",
  "DTSTART;VALUE=DATE:20261201",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n")

describe("Phase 7.5: calendar triggers (#13)", () => {
  it.live("parses folded lines, UTC, local and all-day dates", () =>
    Effect.sync(() => {
      const events = LaptopTriggers.parseIcs(ICS)
      expect(events.map((event) => event.summary)).toEqual(["Daily stand up", "Board review", "Gym", "Holiday"])
      expect(events[1]?.start.toISOString()).toBe("2026-11-27T14:30:00.000Z")
      expect(events[0]?.start.getHours()).toBe(9)
      expect(events[3]?.start.getHours()).toBe(0)
      expect(LaptopTriggers.parseIcsDate("garbage")).toBeUndefined()
    }),
  )

  it.live("recurring events expand inside a window and not outside their rule", () =>
    Effect.sync(() => {
      const [daily, , gym] = LaptopTriggers.parseIcs(ICS)
      const day = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m)
      expect(LaptopTriggers.occurrences(daily!, day(25, 8, 55), day(25, 9, 5))).toHaveLength(1)
      expect(LaptopTriggers.occurrences(daily!, day(22, 8, 55), day(22, 9, 5))).toHaveLength(0)
      // Gym is Monday and Wednesday: the 25th is Wednesday, the 24th is Tuesday.
      expect(LaptopTriggers.occurrences(gym!, day(25, 17, 50), day(25, 18, 5))).toHaveLength(1)
      expect(LaptopTriggers.occurrences(gym!, day(24, 17, 50), day(24, 18, 5))).toHaveLength(0)
    }),
  )

  it.live("an event inside its lead window fires once and is remembered", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const file = path.join(dir.path, "cal.ics")
      yield* Effect.promise(() => fs.writeFile(file, ICS))
      const source = { kind: "calendar", file, leadMinutes: 10 } as const
      const early = yield* LaptopTriggers.evaluate(source, {}, new Date(2026, 10, 25, 8, 30))
      expect(early.output).toBe("")
      const near = yield* LaptopTriggers.evaluate(source, early.state, new Date(2026, 10, 25, 8, 52))
      expect(near.output).toContain('"Daily stand up" starts at')
      const again = yield* LaptopTriggers.evaluate(source, near.state, new Date(2026, 10, 25, 8, 53))
      expect(again.output).toBe("")
      const tomorrow = yield* LaptopTriggers.evaluate(source, again.state, new Date(2026, 10, 26, 8, 52))
      expect(tomorrow.output).toContain("Daily stand up")
    }),
  )

  it.live("a missing calendar file is quiet, not an error", () =>
    Effect.gen(function* () {
      const out = yield* LaptopTriggers.evaluate({ kind: "calendar", file: "/nonexistent/cal.ics" }, {}, new Date())
      expect(out.output).toBe("")
    }),
  )
})

describe("Phase 7.5: file watch triggers (#13)", () => {
  it.live("the first look is a baseline; then new, changed and removed files are reported", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* Effect.promise(() => fs.writeFile(path.join(dir.path, "old.pdf"), "a"))
      const source = { kind: "watch", path: dir.path, pattern: "*.pdf" } as const
      const baseline = yield* LaptopTriggers.evaluate(source, {}, new Date())
      expect(baseline.output).toBe("")
      yield* Effect.promise(async () => {
        await fs.writeFile(path.join(dir.path, "invoice.pdf"), "x")
        await fs.writeFile(path.join(dir.path, "notes.txt"), "ignored")
        await fs.writeFile(path.join(dir.path, "old.pdf"), "a longer body")
      })
      const changed = yield* LaptopTriggers.evaluate(source, baseline.state, new Date())
      expect(changed.output.split("\n").toSorted()).toEqual(["changed: old.pdf", "new: invoice.pdf"])
      yield* Effect.promise(() => fs.rm(path.join(dir.path, "invoice.pdf")))
      const removed = yield* LaptopTriggers.evaluate(source, changed.state, new Date())
      expect(removed.output).toBe("removed: invoice.pdf")
      const quiet = yield* LaptopTriggers.evaluate(source, removed.state, new Date())
      expect(quiet.output).toBe("")
    }),
  )
})

describe("Phase 7.5: the nightly wake budget and tiered heartbeat (#13)", () => {
  it.live("the rolling window admits up to the cap and forgets old wakes", () =>
    Effect.sync(() => {
      const hour = 3_600_000
      expect(LaptopDaemon.admits([], 0, 2)).toBe(true)
      expect(LaptopDaemon.admits([0, hour], 2 * hour, 2)).toBe(false)
      expect(LaptopDaemon.admits([0, hour], 25 * hour, 2)).toBe(true)
      expect(LaptopDaemon.admits([0, hour], 24 * hour + 1, 2)).toBe(true)
      expect(LaptopDaemon.admits([], 0, 0)).toBe(false)
    }),
  )

  it.live("a night of events wakes the large model only up to the cap, and triage can decline", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR)
      const dir = yield* tmpdirScoped()
      const triaged: string[] = []
      const daemon = yield* LaptopDaemon.make(h.sessions, () => ({
        maxWakes: 2,
        triage: (_session, text) => Effect.sync(() => (triaged.push(text), !text.includes("newsletter"))),
      }))
      yield* daemon.start(h.caller.id, [
        { id: "downloads", every: Duration.hours(1), check: "", prompt: "File the download", source: { kind: "watch", path: dir.path } },
      ])
      const tick = () => daemon.tickAll().pipe(Effect.map((ticks) => ticks[0]!))
      expect((yield* tick()).detail).toBe("quiet") // baseline
      const drop = (name: string) => Effect.promise(() => fs.writeFile(path.join(dir.path, name), name))
      yield* drop("newsletter.html")
      expect(yield* tick()).toMatchObject({ woke: false, detail: "declined" })
      yield* drop("invoice-1.pdf")
      expect(yield* tick()).toMatchObject({ woke: true, detail: "work" })
      yield* drop("invoice-2.pdf")
      expect(yield* tick()).toMatchObject({ woke: true, detail: "work" })
      yield* drop("invoice-3.pdf")
      // The budget is spent: found work, no model call, not even a triage call.
      const triageCalls = triaged.length
      expect(yield* tick()).toMatchObject({ woke: false, detail: "capped" })
      expect(triaged.length).toBe(triageCalls)
      yield* daemon.stop()
    }),
  )
})

describe("Phase 7.5: trigger tool input", () => {
  it.live("each trigger has exactly one source and a valid schedule", () =>
    Effect.sync(() => {
      const base = { id: "t", prompt: "go" }
      expect(LaptopPlugin.toTrigger({ ...base, check: "ls", everyMinutes: 5 })).toMatchObject({ trigger: { check: "ls" } })
      expect(LaptopPlugin.toTrigger({ ...base, cron: "30 8 * * *" })).toMatchObject({ trigger: { source: { kind: "cron" } } })
      expect(LaptopPlugin.toTrigger({ ...base, watch: { path: "/tmp" } })).toMatchObject({ trigger: { source: { kind: "watch" } } })
      expect(LaptopPlugin.toTrigger({ ...base, calendar: { file: "/tmp/a.ics" } })).toMatchObject({ trigger: { source: { kind: "calendar" } } })
      expect(LaptopPlugin.toTrigger(base)).toHaveProperty("error")
      expect(LaptopPlugin.toTrigger({ ...base, cron: "* * * * *", check: "ls" })).toHaveProperty("error")
      expect(LaptopPlugin.toTrigger({ ...base, cron: "nope" })).toHaveProperty("error")
      expect(LaptopPlugin.toTrigger({ ...base, check: "ls" })).toHaveProperty("error")
    }),
  )
})
