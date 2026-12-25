import { expect, test } from "bun:test"
import { groups, sureness, titleOf, topicOf, workOf } from "../src/feature-plugins/system/blackboard-view"

const NOW = new Date(2026, 11, 24, 15).getTime()
const note = (key: string, over: object = {}) => ({ kind: "finding" as const, key, scope: "project", summary: "x", status: "active" as const, verified: false, confidence: 0.95, timeUpdated: NOW, ...over }) as never

test("notes group by what they are about, and one without a summary is named by its key", () => {
  const list = groups([note("agent-comparison/ranking"), note("agent-comparison/prices", { kind: "assumption" }), note("port")], "topic", NOW)
  expect(list.map((group) => [group.title, group.items.length, group.open])).toEqual([["Agent comparison", 2, 1], ["General notes", 1, 0]])
  expect(titleOf({ summary: " ", key: "agent-comparison/ranking-method" })).toBe("Ranking method")
  expect(topicOf({ key: "port", scope: "run:orn_1" })).toBe("General notes")
})

test("the board speaks the language of the work, and says nothing special when it cannot tell", () => {
  const research = [note("a", { summary: "Two sources and a paper give the same evidence" })]
  expect(workOf(research).labels.assumption).toBe("Open question")
  expect(workOf([note("a", { summary: "The revenue forecast and the budget cost" })]).labels.fact).toBe("Figure")
  expect(workOf([note("a", { summary: "hello" })]).name).toBe("General work")
})

test("by day reads as a schedule, by stage starts with what is decided", () => {
  const list = [note("a"), note("b", { timeUpdated: NOW - 86_400_000, kind: "decision" })]
  expect(groups(list, "day", NOW).map((group) => group.title)).toEqual(["Today", "Yesterday"])
  expect(groups(list, "stage", NOW).map((group) => group.title)).toEqual(["Decided", "Found"])
  expect([sureness({ status: "active", verified: true, confidence: 0.1 } as never), sureness({ status: "active", verified: false, confidence: 0.5 } as never)]).toEqual(["checked", "unsure"])
})
