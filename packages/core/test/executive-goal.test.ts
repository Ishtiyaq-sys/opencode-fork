import { expect, test } from "bun:test"
import { OrchestrationExecutive } from "@opencode/core/orchestration/executive"

test("the topic of a request never replaces what was asked", () => {
  for (const prompt of [
    "Make budget.xlsx with rows Laptop 3 x 1200, totals as formulas",
    "add a budget field to the project model",
    "list our customers in a table, newest first",
    "write a poem about rain as a pdf",
    "research which RFC defines HTTP 451 and write answer.md",
    "make a pitch deck for my shop",
  ]) {
    const decision = OrchestrationExecutive.plan({ prompt }).decision
    const said = JSON.stringify([decision.objective, decision.contract])
    expect(decision.objective).toContain(prompt)
    expect(said).not.toMatch(/action plan|audit current|launch checklist|execution milestones|research brief|currency\/timeframe/i)
  }
})
