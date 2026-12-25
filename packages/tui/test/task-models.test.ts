import { expect, test } from "bun:test"
import { defaultPatch, find, nameOf, parse, routing } from "../src/feature-plugins/system/task-models"

const models = [
  { providerID: "omniroute", id: "cc/claude-haiku-5-5", name: "Claude Haiku 5.5", variants: [{ id: "low" }, { id: "high" }] },
  { providerID: "openai", id: "gpt-6", name: "GPT 6", variants: [] },
] as unknown as Parameters<typeof find>[1]

test("a task and a few letters of a model are enough", () => {
  expect(parse("debug haiku", models)).toMatchObject({ task: { id: "debug" }, model: "omniroute/cc/claude-haiku-5-5" })
  expect(parse("Coding openai/gpt-6", models)).toMatchObject({ task: { id: "code" }, model: "openai/gpt-6" })
  expect(parse("review", models)).toMatchObject({ task: { id: "review" }, wanted: "" })
  expect(parse("cooking haiku", models).task).toBeUndefined()
  expect(find("omniroute/cc/claude-haiku-5-5#high", models)).toBe("omniroute/cc/claude-haiku-5-5#high")
  expect(find("omniroute/cc/claude-haiku-5-5#max", models)).toBe("omniroute/cc/claude-haiku-5-5")
  expect(find("zzzz", models)).toBeUndefined()
})

test("the page shows what the config says, and a model that is gone", () => {
  const entries = [
    { type: "document", info: { model: "openai/gpt-6", experimental: { task_models: { code: "openai/gpt-6", debug: "x/gone" } } } },
    { type: "document", info: { experimental: { task_models: { code: "omniroute/cc/claude-haiku-5-5#low" }, auto_model: true } } },
  ] as unknown as Parameters<typeof routing>[0]
  const now = routing(entries)
  expect(now).toEqual({ default: "openai/gpt-6", rules: { code: "omniroute/cc/claude-haiku-5-5#low", debug: "x/gone" }, automatic: true })
  expect(nameOf(now.rules.code, models)).toBe("Claude Haiku 5.5 · low")
  expect(nameOf(now.rules.debug, models)).toBe("x/gone (not available)")
})

test("one model for everything clears the rules and what Build and Plan had of their own", () => {
  const patch = defaultPatch("openai/gpt-6", true)
  expect(patch).toMatchObject({ model: "openai/gpt-6", agents: { build: { model: null }, plan: { model: null } } })
  expect(Object.values(patch?.experimental?.task_models ?? {})).toEqual(Array(9).fill(null))
  expect(defaultPatch("openai/gpt-6", false)?.experimental).toBeUndefined()
})
