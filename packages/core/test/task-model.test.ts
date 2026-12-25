import { Document, Info } from "@opencode/schema/config"
import { expect, test } from "bun:test"
import { Schema } from "effect"
import { Config } from "@opencode/core/config"
import { OrchestrationSettings } from "@opencode/core/orchestration/settings"
import { TaskModel } from "@opencode/core/session/task-model"

const doc = (experimental: unknown) => new Document({ type: "document", info: Schema.decodeUnknownSync(Info)({ experimental }) })

test.each([
  ["why is the sky blue", "chat"],
  ["open my downloads folder", "chat"],
  ["the export button does nothing when I click it", "debug"],
  ["add a rate limiter to the api client", "code"],
  ["make me a landing page for my bakery", "code"],
  ["write tests for the cart module", "test"],
  ["review my last commit", "review"],
  ["make a plan for moving us to postgres", "plan"],
  ["research which vector database fits us best", "research"],
  ["write a blog post about our launch", "write"],
])("%s is %s", (request, task) => {
  expect(TaskModel.taskOf(request)).toBe(task as TaskModel.Task)
})

test("an agent that does one kind of work decides, whatever its brief says", () => {
  expect(TaskModel.taskOf("write tests for the cart", "goal-verifier")).toBe("verify")
  expect(TaskModel.taskOf("fix the bug", "orchestration-verifier")).toBe("verify")
  expect(TaskModel.taskOf("fix the bug", "plan")).toBe("plan")
})

test("going on belongs to the request before it", () => {
  expect(TaskModel.requestOf(["go on", "also add a test", "fix the login"])).toBe("fix the login")
})

test("a project adds to the global rules, and switching by itself is off until switched on", () => {
  const entries = [doc({ task_models: { code: "a/one", debug: "a/two#high" } }), doc({ task_models: { code: "b/three" } })]
  expect(TaskModel.rules(entries)).toMatchObject({ code: { providerID: "b", id: "three" }, debug: { providerID: "a", id: "two", variant: "high" } })
  expect(Config.automaticModel(entries)).toBe(false)
  expect(Config.automaticModel([doc({ auto_model: true })])).toBe(true)
  expect(Config.automaticModel([doc({ auto_model: true }), doc({ auto_model: false })])).toBe(false)
})

test("orchestration keeps its nodes on their models until switching is on", () => {
  const settings = { orchestration: { tiers: { mid: "a/mid", frontier: "a/top" }, failover: { mid: "b/mid" } } }
  expect(OrchestrationSettings.read([doc(settings)])).toMatchObject({ escalate: false, failover: {}, tiers: { mid: { id: "mid" } } })
  expect(OrchestrationSettings.read([doc({ ...settings, auto_model: true })])).toMatchObject({ escalate: true, failover: { mid: { id: "mid" } } })
})
