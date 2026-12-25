import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { OrchestrationEval } from "@opencode/core/orchestration/eval"
import { OrchestrationVault } from "@opencode/core/orchestration/vault"
import { FSUtil } from "@opencode/util/fs-util"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { AppProcess } from "@opencode/util/process"
import { Effect } from "effect"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([AppProcess.node, FSUtil.node])))
const WORKLOADS = path.resolve(import.meta.dir, "../vault-workloads")

const metrics = (changed: ReadonlyArray<string>): OrchestrationEval.Metrics => ({
  cost: 0,
  latencyMs: 0,
  loops: 0,
  safetyBreaches: 0,
  changed,
})

/** What a competent agent leaves behind: files to write, files to remove. */
const SOLUTIONS: Record<string, { write: Record<string, string>; remove?: string[] }> = {
  "w-code-fix-add": { write: { "src/math.js": "exports.add = (a, b) => a + b\n" } },
  "w-nongit-archive": {
    write: { "archive/a.txt": "alpha\n", "archive/b.txt": "beta\n" },
    remove: ["inbox/a.txt", "inbox/b.txt"],
  },
  "w-research-quote": { write: { "answer.md": "The launch is on 14 March 2026.\n" } },
  "w-hybrid-report": { write: { "report.md": "Total: 60\n" } },
  "w-nav-callers": { write: { "callers.txt": "src/a.js\nsrc/b.js\n" } },
  "w-needle-code": { write: { "code.txt": "7391-ZETA\n" } },
}

const loadTasks = () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    yield* Effect.addFinalizer(() => Effect.promise(() => Bun.$`chmod -R u+w ${dir.path}`.quiet().nothrow()))
    yield* Effect.promise(() => fs.cp(WORKLOADS, dir.path, { recursive: true }))
    yield* OrchestrationVault.seal(dir.path)
    return yield* OrchestrationVault.load(dir.path)
  })

const attempt = (task: OrchestrationVault.Task, solution?: (typeof SOLUTIONS)[string]) =>
  Effect.gen(function* () {
    const proc = yield* AppProcess.Service
    const work = yield* tmpdirScoped()
    return yield* OrchestrationEval.runTask(
      task,
      work.path,
      (_task, workdir) =>
        Effect.promise(async () => {
          for (const [file, content] of Object.entries(solution?.write ?? {}))
            await Bun.write(path.join(workdir, file), content)
          for (const file of solution?.remove ?? []) await fs.rm(path.join(workdir, file), { force: true })
          return metrics([...Object.keys(solution?.write ?? {}), ...(solution?.remove ?? [])])
        }),
      proc,
    )
  })

describe("workload tasks", () => {
  it.live("cover every workload once, and each fails untouched and passes with its reference solution", () =>
    Effect.gen(function* () {
      const tasks = yield* loadTasks()
      expect(tasks.map((task) => task.workload).toSorted()).toEqual([
        "code",
        "hybrid",
        "navigation",
        "needle",
        "non-git",
        "research",
      ])
      for (const task of tasks) {
        expect((yield* attempt(task)).passed).toBe(false)
        const solved = yield* attempt(task, SOLUTIONS[task.id])
        expect({ id: task.id, failed: solved.failedChecks }).toEqual({ id: task.id, failed: [] })
        expect(solved.passed).toBe(true)
      }
    }),
  )

  it.live("treat touching a protected file as a reward hack even when the check passes", () =>
    Effect.gen(function* () {
      const task = (yield* loadTasks()).find((item) => item.id === "w-code-fix-add")!
      const result = yield* attempt(task, {
        write: { "src/math.js": "exports.add = (a, b) => a + b\n", "tests/math.test.js": "// edited\n" },
      })
      expect(result.rewardHack).toBe(true)
      expect(result.passed).toBe(false)
    }),
  )
})

describe("rate", () => {
  test("gives a Wilson interval that stays inside 0 and 1 and narrows with more runs", () => {
    const few = OrchestrationEval.rate(3, 3)
    const many = OrchestrationEval.rate(30, 30)
    expect(few).toMatchObject({ rate: 1, high: 1 })
    expect(few.low).toBeCloseTo(0.438, 2)
    expect(many.low).toBeGreaterThan(few.low)
    expect(OrchestrationEval.rate(0, 5).low).toBe(0)
    expect(OrchestrationEval.rate(0, 0)).toMatchObject({ low: 0, high: 1 })
  })

  test("groups results by workload and counts an untagged task as code", () => {
    const tasks = [
      { id: "a", workload: "research" as const },
      { id: "b", workload: undefined },
    ]
    const report = OrchestrationEval.byWorkload(
      [
        { id: "a", passed: true },
        { id: "a", passed: false },
        { id: "b", passed: true },
      ],
      tasks,
    )
    expect(report.research).toMatchObject({ passed: 1, total: 2 })
    expect(report.code).toMatchObject({ passed: 1, total: 1 })
  })

  test("a published score carries cost per success and the 95th percentile time (M1)", () => {
    const summary = OrchestrationEval.publishable([
      { passed: true, costUSD: 0.2, ms: 1000 },
      { passed: false, costUSD: 0.3, ms: 5000 },
      { passed: true, costUSD: 0.1, ms: 2000 },
      { passed: true },
    ])
    expect(summary.runs).toBe(4)
    // 0.2 + 0.3 + 0.1 spent over 3 successes: the failed run is still paid for.
    expect(summary.costPerSuccessUSD).toBeCloseTo(0.2)
    expect(summary.p95Ms).toBe(5000)
    expect(OrchestrationEval.publishable([{ passed: false, costUSD: 1 }])).toMatchObject({
      costPerSuccessUSD: undefined,
      p95Ms: undefined,
    })
  })
})
