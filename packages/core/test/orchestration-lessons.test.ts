import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { OrchestrationLessons } from "@opencode/core/orchestration/lessons"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Orchestration } from "@opencode/schema/orchestration"
import { Effect, Layer } from "effect"
import { withEnv } from "./fixture/env"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "./lib/orchestration"
import { executeTool } from "./lib/tool"

const it = testEffect(Layer.empty)
const DAY = 86_400_000
const now = Date.UTC(2026, 10, 27)

const lesson = (id: string, overrides: Partial<OrchestrationLessons.Lesson> = {}): OrchestrationLessons.Lesson => ({
  id,
  nodeID: "47-2152.00",
  paths: [],
  text: `Run the migration before the seed (${id})`,
  at: now - DAY,
  ...overrides,
})
const alive = () => true

describe("Phase 9: lesson pruning (H6.3)", () => {
  it.live("a lesson about paths that no longer exist is stale, one that names a surviving path is kept", () =>
    Effect.sync(() => {
      const plan = OrchestrationLessons.plan(
        [lesson("gone", { paths: ["src/old/a.ts", "src/old/b.ts"] }), lesson("half", { paths: ["src/old/a.ts", "src/new/a.ts"], text: "half" }), lesson("global", { text: "no paths at all" })],
        { now, exists: (item) => item.startsWith("src/new") },
      )
      expect(plan).toEqual([{ id: "gone", reason: "stale-path" }])
    }),
  )

  it.live("the same lesson twice in one scope keeps the newest only", () =>
    Effect.sync(() => {
      const text = "Never run the test suite in watch mode (took 31s, pid 4821)"
      const plan = OrchestrationLessons.plan(
        [lesson("old", { text, at: now - 3 * DAY }), lesson("new", { text: text.replace("31s", "12s").replace("4821", "99"), at: now - DAY }), lesson("other-scope", { text, nodeID: "15-1252.00" })],
        { now, exists: alive },
      )
      expect(plan).toEqual([{ id: "old", reason: "duplicate" }])
    }),
  )

  it.live("lessons past their age are expired", () =>
    Effect.sync(() => {
      const plan = OrchestrationLessons.plan([lesson("ancient", { at: now - 61 * DAY }), lesson("recent", { text: "recent one", at: now - 59 * DAY })], { now, exists: alive })
      expect(plan).toEqual([{ id: "ancient", reason: "expired" }])
      expect(OrchestrationLessons.plan([lesson("a", { at: now - 10 * DAY })], { now, exists: alive, maxAgeDays: 7 })).toEqual([{ id: "a", reason: "expired" }])
    }),
  )

  it.live("a scope keeps its newest lessons up to the cap and drops the rest; dropped ones do not crowd other scopes", () =>
    Effect.sync(() => {
      const many = Array.from({ length: 5 }, (_, index) => lesson(`n${index}`, { text: `distinct lesson number ${"x".repeat(index + 1)}`, at: now - (index + 1) * DAY }))
      const plan = OrchestrationLessons.plan(many, { now, exists: alive, maxPerScope: 3 })
      expect(plan.map((item) => item.id).toSorted()).toEqual(["n3", "n4"])
      expect(plan.every((item) => item.reason === "over-cap")).toBe(true)
      // Two nodes at the cap each keep their own three.
      const two = [...many, ...many.map((item) => ({ ...item, id: `b-${item.id}`, nodeID: "15-1252.00" }))]
      expect(OrchestrationLessons.plan(two, { now, exists: alive, maxPerScope: 3 })).toHaveLength(4)
    }),
  )

  it.live("each lesson is removed once, for the first rule that applies", () =>
    Effect.sync(() => {
      const plan = OrchestrationLessons.plan([lesson("x", { paths: ["gone.ts"], at: now - 90 * DAY })], { now, exists: () => false })
      expect(plan).toEqual([{ id: "x", reason: "stale-path" }])
    }),
  )
})

describe("Phase 9: the prune action", () => {
  it.live("archives what it removes, deletes it from active memory, and keeps what still applies", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR)
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? h.permissions.reply({ requestID: (event.data as { id: never }).id, reply: "once" }).pipe(Effect.ignore)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const record = (text: string, paths: string[]) =>
        h.ledger.recordLesson({ runID: Orchestration.RunID.make("orn_prune"), nodeID: Orchestration.NodeID.make("47-2152.00"), paths, text } as never)
      yield* record("The old payments module needs a restart after config changes", ["src/legacy-payments/*"])
      yield* record("Always run bun typecheck before committing", [])
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const call = (id: string, input: unknown) =>
            executeTool(h.tools, {
              sessionID: h.caller.id,
              agent: h.caller.agent!,
              messageID: SessionMessage.ID.make(`msg_${id}`),
              call: { type: "tool-call", id, name: "orchestration_evolve", input },
            })
          const result = JSON.stringify(yield* call("prune", { action: "prune" }))
          expect(result).toContain("pruned 1 lessons")
          expect(result).toContain("stale-path")
          const archived = yield* Effect.promise(async () => {
            const dir = path.join(home.path, "lessons-archive")
            const files = await fs.readdir(dir)
            return JSON.parse(await fs.readFile(path.join(dir, files[0]!), "utf8")) as Array<{ reason: string; text: string }>
          })
          expect(archived).toHaveLength(1)
          expect(archived[0]).toMatchObject({ reason: "stale-path" })
          expect(archived[0]?.text).toContain("old payments module")
          // What still applies stays, and a second pass has nothing left to do.
          const remaining = yield* h.ledger.recentLessons(10)
          expect(remaining.map((row) => row.text)).toEqual(["Always run bun typecheck before committing"])
          expect(JSON.stringify(yield* call("again", { action: "prune" }))).toContain("nothing to prune")
        }),
      )
    }),
  )
})
