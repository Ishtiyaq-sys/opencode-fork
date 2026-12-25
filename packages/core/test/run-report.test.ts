import { expect, test } from "bun:test"
import { DateTime } from "effect"
import { RunReport } from "@opencode/core/session/run-report"

const step = (text: string, tools: RunReport.Step["tools"] = [], extra: Partial<RunReport.Step> = {}): RunReport.Step => ({
  created: 1_000,
  completed: 11_000,
  text,
  tools,
  ...extra,
})

test("lists the checks that ran and whether each passed", () => {
  const steps = [
    step("", [
      { name: "shell", status: "completed", command: "bun test test/a.test.ts", exit: 0 },
      { name: "shell", status: "completed", command: "ls -la", exit: 0 },
      { name: "shell", status: "completed", command: "bun run typecheck", exit: 1 },
    ]),
  ]
  expect(RunReport.checks(steps)).toEqual([
    { command: "bun test test/a.test.ts", ok: true },
    { command: "bun run typecheck", ok: false },
  ])
})

test("flags a claim of success when no check passed, and not when one did", () => {
  const claim = "I fixed it. All tests pass. The file is saved."
  expect(RunReport.unbackedClaims([step(claim)])).toEqual(["All tests pass."])
  expect(RunReport.unbackedClaims([step(claim, [{ name: "shell", status: "completed", command: "bun test", exit: 1 }])])).toEqual([
    "All tests pass.",
  ])
  expect(RunReport.unbackedClaims([step(claim, [{ name: "shell", status: "completed", command: "bun test", exit: 0 }])])).toEqual([])
  expect(RunReport.unbackedClaims([step("Done, the file is saved.")])).toEqual([])
  expect(RunReport.unbackedClaims([step("Nothing is marked verified. No type errors.")])).toEqual(["No type errors."])
})

test("the report states stop reason, cost, time, checks and flags, and the unbacked claim", () => {
  const text = RunReport.build({
    steps: [step("", [{ name: "write", status: "error" }], { cost: 0.01 }), step("Tested and verified.", [], { cost: 0.0234 })],
    flags: ["loop_guard", "spool_v2"],
    stopped: "the step ceiling",
  })
  expect(text).toBe(
    [
      "Steps: 2. Tool calls: 1 (1 failed).",
      "Cost: $0.0334. Time: 10s.",
      "Stopped: the step ceiling.",
      "Checks that ran: none.",
      "Flags on: loop_guard, spool_v2.",
      'Not backed by a run: "Tested and verified."',
    ].join("\n"),
  )
})

test("reads the steps of the latest turn from stored messages", () => {
  const steps = RunReport.fromMessages([
    { type: "assistant", content: [{ type: "text", text: "old turn. All tests pass." }], time: { created: 1 } },
    { type: "user" },
    {
      type: "assistant",
      cost: 0.02,
      time: { created: new Date(1000), completed: DateTime.makeUnsafe(4000) },
      content: [
        { type: "text", text: "Running." },
        { type: "tool", name: "shell", state: { status: "completed", input: { command: "bun test" }, metadata: { exit: 1 } } },
      ],
    },
    { type: "assistant", time: { created: 5000 }, content: [{ type: "text", text: "All tests pass." }] },
  ])
  expect(steps).toHaveLength(2)
  expect(steps[0]).toMatchObject({ cost: 0.02, created: 1000, completed: 4000, tools: [{ name: "shell", command: "bun test", exit: 1 }] })
  expect(RunReport.unbackedClaims(steps)).toEqual(["All tests pass."])
})

test("changed files with no passing check is flagged, a passing check clears it", () => {
  const edit = { name: "edit", status: "completed" as const }
  expect(RunReport.editedWithoutCheck([step("", [edit])])).toBe(true)
  expect(RunReport.editedWithoutCheck([step("", [{ name: "read", status: "completed" }])])).toBe(false)
  expect(RunReport.editedWithoutCheck([step("", [edit, { name: "shell", status: "completed", command: "bun test", exit: 0 }])])).toBe(false)
  expect(RunReport.editedWithoutCheck([step("", [edit, { name: "shell", status: "completed", command: "bun test", exit: 1 }])])).toBe(true)
})

test("the same check failing twice in a row is a repeat; a pass or a different command is not", () => {
  const run = (command: string, exit: number) => ({ name: "shell", status: "completed" as const, command, exit })
  expect(RunReport.failingRepeat([step("", [run("bun test", 1)]), step("", [run("bun test", 1)])])).toBe(true)
  expect(RunReport.failingRepeat([step("", [run("bun test", 1)])])).toBe(false)
  expect(RunReport.failingRepeat([step("", [run("bun test", 1)]), step("", [run("bun run lint", 1)])])).toBe(false)
  expect(RunReport.failingRepeat([step("", [run("bun test", 1)]), step("", [run("bun test", 0)])])).toBe(false)
})

test("every turn names why it stopped", () => {
  const user = { type: "user" }
  const assistant = (extra: object) => ({ type: "assistant", ...extra })
  expect(RunReport.stopReason([user, assistant({ finish: "stop" })])).toBe("the model finished")
  expect(RunReport.stopReason([user, assistant({ finish: "length" })])).toContain("output limit")
  expect(RunReport.stopReason([user, assistant({ finish: "error", error: { message: "rate limited" } })])).toBe("an error: rate limited")
  expect(RunReport.stopReason([user, assistant({ finish: "tool-calls" })])).toContain("interruption")
  expect(RunReport.stopReason([user])).toContain("no model step")
  // The ceiling note wins over the summary reply that follows it, and an earlier turn's note does not leak in.
  const ceiling = { type: "synthetic", description: "Stopped at the step ceiling" }
  expect(RunReport.stopReason([user, ceiling, assistant({ finish: "stop" })])).toContain("step ceiling")
  expect(RunReport.stopReason([user, ceiling, assistant({ finish: "stop" }), user, assistant({ finish: "stop" })])).toBe("the model finished")
})

test("1.4: a step with no known price is named next to the cost, never left as a silent $0", () => {
  const steps = RunReport.fromMessages([
    { type: "user" },
    { type: "assistant", cost: 0.01, time: { created: 0 } },
    { type: "assistant", cost: 0, unpriced: true, time: { created: 1 } },
  ])
  expect(steps[1]?.unpriced).toBe(true)
  expect(RunReport.build({ steps, flags: [] })).toContain("Cost: $0.0100 plus steps on models with no known price.")
})

test("a check run inside a Code Mode script backs the claim, unless it failed", () => {
  const turn = (exit: number) =>
    RunReport.fromMessages([
      { type: "user" },
      {
        type: "assistant",
        time: { created: 1 },
        content: [
          { type: "tool", name: "execute", state: { status: "completed", input: { code: "" }, metadata: { toolCalls: [{ tool: "shell", status: "completed", input: { command: "bun test" }, metadata: { exit } }] } } },
          { type: "text", text: "All tests pass." },
        ],
      },
    ])
  expect(RunReport.unbackedClaims(turn(0))).toEqual([])
  expect(RunReport.unbackedClaims(turn(1))).toEqual(["All tests pass."])
})

const shell = (command: string, exit?: number, workdir?: string) => ({ name: "shell", status: "completed" as const, command, ...(exit === undefined ? {} : { exit }), ...(workdir ? { workdir } : {}) })
const edit = { name: "edit", status: "completed" as const }
const status = (...tools: Parameters<typeof step>[1] & {}) => RunReport.evidence([step("Done.", tools)]).status

test("the evidence is what the latest checks proved, not what once passed", () => {
  expect(status(shell("bun test", 0))).toBe("passed")
  expect(status(shell("cd app && bun test 2>&1", 0))).toBe("passed")
  expect(["node --test", "node --no-warnings --test todo.test.js", "./gradlew test", "deno test -A", "node server.js"].map((command) => status(shell(command, 0)))).toEqual(["passed", "passed", "passed", "passed", "unverified"])
  expect(status(shell("bun test", 1))).toBe("failed")
  expect(status(shell("bun test", 0), shell("bun test", 1))).toBe("failed")
  expect(status(shell("bun test", 1), edit, shell("bun test", 0))).toBe("passed")
  expect(status(shell("bun test a.test.ts", 1), shell("bun test", 0))).toBe("passed")
  expect(status(shell("bun test", 0), edit)).toBe("unverified")
  expect(status(shell("tsc", 1), shell("bun test", 0))).toBe("unverified")
  expect(status(shell("bun test", 1, "a"), shell("bun test", 0, "b"))).toBe("unverified")
  expect(status()).toBe("unverified")
})

test("a command that only looks like a passing check proves nothing", () => {
  for (const command of ["bun test | tail -5", "bun test || true", "bun test; echo ok", "bun test &", "echo tsc passed", "printf 'x' # tsc", "bun test --help", "grep vitest package.json"]) expect(status(shell(command, 0))).toBe("unverified")
  expect(status(shell("set -o pipefail; bun test | tail -5", 0))).toBe("passed")
  expect(status(shell("bun test"))).toBe("unverified")
})

test("a question or a denial is not a claim", () => {
  expect(RunReport.claims("Do all tests pass? I have not tested it. The tests don't pass.")).toEqual([])
  expect(RunReport.claims("The API is ready.\nAll tests pass.")).toEqual(["All tests pass."])
})

test("evidence matters only where files changed, a check ran or a result was claimed", () => {
  expect(RunReport.evidence([step("Paris is the capital.")]).relevant).toBe(false)
  expect(RunReport.evidence([step("All tests pass.")])).toMatchObject({ relevant: true, status: "unverified" })
})
