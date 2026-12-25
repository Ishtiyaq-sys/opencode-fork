import { expect, test } from "bun:test"
import { evolve, expires, fresh, observeChildren, pose, step, toolPose, type Live } from "../src/companion/activity"

const base = {
  sessionID: "ses_a",
  revision: 3,
  updated: 1,
  status: "busy",
  activity: { steps: 1 },
  children: [],
  progress: { open: 0, satisfied: 0, waived: 0, parts: [] },
  context: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  cost: { usd: 0 },
  asks: [],
} as any

const run = (events: Array<[string, Record<string, unknown>]>, live: Live = fresh(), now = 1000) =>
  events.reduce((current, [type, data]) => step(current, { type, data: { sessionID: "ses_a", ...data } }, now), live)

test("tools pose by what they do: research, memory, safety, checks, plain work", () => {
  expect(toolPose("websearch")).toBe("Research")
  expect(toolPose("grep")).toBe("Research")
  expect(toolPose("execute", { code: 'return await tools.websearch({query:"bun"})' })).toBe("Research")
  expect(toolPose("execute", { code: 'return await tools.shell({command:"bun test"})' })).toBe("Scanning")
  expect(toolPose("execute", { code: "return 1" })).toBe("Working")
  expect(toolPose("memory_recall")).toBe("Absorbing")
  expect(toolPose("keel_gate")).toBe("Shielding")
  expect(toolPose("shell", { command: "bun test test/a.test.ts" })).toBe("Scanning")
  expect(toolPose("shell", { command: "ls -la" })).toBe("Working")
  expect(toolPose("edit")).toBe("Working")
})

test("the stream drives the busy pose: thinking, talking, a tool, and back", () => {
  const started = run([["session.execution.started", {}]])
  expect(pose(base, started, 1000).activity).toBe("Materialize")
  // The start pose ends by itself; the stream pose follows.
  const thinking = run([["session.reasoning.started", {}]], started)
  expect(pose(base, thinking, 6000).activity).toBe("Thinking")
  const searching = run([["session.reasoning.ended", {}], ["session.tool.input.started", { id: "t1", name: "webfetch" }]], thinking)
  expect(pose(base, searching, 6000).activity).toBe("Research")
  const testing = run([["session.tool.input.started", { id: "t2", name: "shell" }], ["session.tool.called", { id: "t2", input: { command: "bun test" } }]], searching)
  expect(pose(base, testing, 6000).activity).toBe("Scanning")
  const talking = run([["session.tool.success", { id: "t1" }], ["session.tool.success", { id: "t2" }], ["session.text.started", {}]], testing)
  expect(pose(base, talking, 6000).activity).toBe("Talking")
  expect(pose(base, run([["session.text.ended", {}]], talking), 6000).activity).toBe("Working")
})

test("compaction holds until the summary is written, rebuilds, then lets go; a failed one is an error", () => {
  const running = run([["session.compaction.started", { reason: "auto" }]])
  expect(pose(base, running, 1500)).toMatchObject({ activity: "Compacting", operation: { phase: "running" } })
  const done = run([["session.compaction.ended", {}]], running, 2000)
  expect(pose(base, done, 2500)).toMatchObject({ activity: "Compacting", operation: { phase: "committed", validated: true } })
  expect(pose(base, done, 5000).activity).toBe("Working")
  const failed = run([["session.compaction.failed", {}]], running, 2000)
  expect(pose(base, failed, 2500).operation?.phase).toBe("failed")
})

test("a model switch, a skill load and a picked stage are short poses; the first model pick is not a switch", () => {
  expect(run([["session.model.selected", { model: { id: "a" } }]]).transient).toBeUndefined()
  const switched = run([["session.model.selected", { model: { id: "b" }, previous: { id: "a" } }]])
  expect(pose(base, switched, 1500).activity).toBe("Switching")
  expect(pose(base, switched, 3500).activity).toBe("Working")
  expect(pose(base, run([["session.skill.activated", {}]]), 1500).activity).toBe("Absorbing")
  expect(pose(base, evolve(fresh(), 1000), 2000).activity).toBe("Evolving")
  expect(expires(switched, 1500)).toBe(3000)
})

test("helpers that join spawn, helpers that pass merge, and helpers seen on first load are history", () => {
  const child = (sessionID: string, state: string) => ({ sessionID, role: "worker", state }) as any
  const loaded = observeChildren(fresh(), [child("c1", "running")], 1000)
  expect(loaded.transient).toBeUndefined()
  const started = { ...loaded, started: true }
  expect(pose(base, observeChildren(started, [child("c1", "running"), child("c2", "running")], 1000), 1500).activity).toBe("Spawning")
  expect(pose(base, observeChildren(started, [child("c1", "passed")], 1000), 1500)).toMatchObject({ activity: "Merging", operation: { id: "c1", phase: "committed" } })
})

test("success is claimed only with the session's own evidence, and asks and errors come first", () => {
  const done = run([["session.execution.succeeded", {}]])
  const idle = { ...base, status: "idle" }
  expect(pose(idle, done, 2000)).toMatchObject({ activity: "Success", verified: false })
  expect(pose({ ...idle, progress: { open: 0, satisfied: 2, waived: 0, parts: [] } }, done, 2000).verified).toBe(true)
  expect(pose(idle, done, 20000).activity).toBe("Idle")
  expect(pose({ ...base, asks: [{ kind: "permission" }] }, done, 2000).activity).toBe("Approval")
  expect(pose({ ...base, status: "error" }, done, 2000).activity).toBe("Error")
  expect(pose({ ...base, status: "retry" }, fresh(), 2000).activity).toBe("Repairing")
})

test("the stream alone poses the bot while the server snapshot still says idle, and the end lets it rest", () => {
  const idle = { ...base, status: "idle" }
  const thinking = run([["session.execution.started", {}], ["session.reasoning.started", {}]])
  expect(pose(idle, thinking, 6000)).toMatchObject({ activity: "Thinking", status: "running" })
  expect(pose(idle, run([["session.execution.failed", {}]], thinking), 6000).activity).toBe("Idle")
})
