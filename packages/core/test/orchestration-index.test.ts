import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { OrchestrationIndex } from "@opencode/core/orchestration/index"
import { Effect, Layer } from "effect"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)
const entry = (runID: string, symbols: string[], files: string[]) => ({ runID, at: 1, mission: "m", rationale: "why", files, symbols, lessons: [] })

describe("feature memory index", () => {
  it.live("symbols come from added declarations and lookups find the runs that touched them, newest first", () =>
    Effect.gen(function* () {
      const diff = ["+++ b/a.ts", "+export async function chargeCard() {}", "+  const inner = 1", "-export const removed = 1", "+export interface Receipt {}"].join("\n")
      expect(OrchestrationIndex.symbolsOf(diff)).toEqual(["chargeCard", "inner", "Receipt"])

      const memory = (yield* tmpdirScoped()).path
      yield* OrchestrationIndex.record(memory, entry("r1", ["chargeCard"], ["src/pay.ts"]))
      yield* OrchestrationIndex.record(memory, entry("r2", ["chargeCard", "refund"], ["src/refund.ts"]))
      yield* OrchestrationIndex.record(memory, entry("r2", ["chargeCard", "refund"], ["src/refund.ts"]))
      expect((yield* OrchestrationIndex.lookup(memory, "chargecard")).map((item) => item.runID)).toEqual(["r2", "r1"])
      expect((yield* OrchestrationIndex.lookup(memory, "src/pay")).map((item) => item.runID)).toEqual(["r1"])
      expect(yield* OrchestrationIndex.lookup(memory, "nothing")).toEqual([])
    }),
  )

  it.live("runs past the live limit move to the archive file instead of being dropped", () =>
    Effect.gen(function* () {
      const memory = (yield* tmpdirScoped()).path
      const over = OrchestrationIndex.MAX_ENTRIES + 3
      // Seed the index directly: recording 503 runs one at a time would only repeat the same rewrite.
      yield* Effect.promise(() =>
        Bun.write(
          path.join(memory, "INDEX.json"),
          JSON.stringify(Array.from({ length: over - 1 }, (_, index) => entry(`r${index}`, [], []))),
        ),
      )
      yield* OrchestrationIndex.record(memory, entry(`r${over - 1}`, [], []))
      const live = JSON.parse(yield* Effect.promise(() => Bun.file(path.join(memory, "INDEX.json")).text()))
      const archived = (yield* Effect.promise(() => Bun.file(path.join(memory, "INDEX.archive.jsonl")).text()))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line).runID)
      expect(live).toHaveLength(OrchestrationIndex.MAX_ENTRIES)
      expect(archived).toEqual(["r0", "r1", "r2"])
    }),
  )

  it.live("a corrupt index is replaced instead of stopping the run", () =>
    Effect.gen(function* () {
      const memory = (yield* tmpdirScoped()).path
      yield* Effect.promise(() => fs.writeFile(path.join(memory, "INDEX.json"), "{ torn"))
      yield* OrchestrationIndex.record(memory, entry("r1", ["a"], []))
      expect((yield* OrchestrationIndex.lookup(memory, "a")).length).toBe(1)
    }),
  )
})
