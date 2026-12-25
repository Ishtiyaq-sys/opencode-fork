import { expect, test } from "bun:test"
import path from "path"
import { Orchestration } from "@opencode/schema/orchestration"
import { Effect } from "effect"
import { OrchestrationRegistry } from "@opencode/core/orchestration/registry"
import { OrchestrationRouter } from "@opencode/core/orchestration/router"
import { OrchestrationSkills } from "@opencode/core/orchestration/skills"
import { OrchestrationTasks } from "@opencode/core/orchestration/tasks"

const tree = path.join(import.meta.dir, "../../../agents")

// The misroute only shows with the full registry.
test("a loosely worded website request goes to a software worker, not the residual synthesizer", async () => {
  const registry = await Effect.runPromise(OrchestrationRegistry.parse(await Bun.file(path.join(tree, "AGENT_REGISTRY.tsv")).text()))
  const tasks = await Effect.runPromise(OrchestrationTasks.parse(await Bun.file(path.join(tree, "MAP_occupation_task_dwa.tsv")).text()))
  const plan = OrchestrationRouter.make(registry, tasks).plan(
    "crete a smaple beutiful 3d professional website which is like story telling and pern can personalize and open and book any floow room aroudn the floor",
  )
  expect(plan.route).toBe("fast")
  expect(String(plan.targets[0])).toStartWith("15-")
})

test("each maker of a deliverable is a worker of the real tree", async () => {
  const registry = await Effect.runPromise(OrchestrationRegistry.parse(await Bun.file(path.join(tree, "AGENT_REGISTRY.tsv")).text()))
  const makers = ["write a readme", "make slides", "make a spreadsheet", "make a landing page", "make a word document", "turn it into a pdf"].map(OrchestrationSkills.makers)
  expect(makers.every((ids) => ids.length > 0)).toBe(true)
  const nodes = await Promise.all(makers.flat().map((id) => Effect.runPromise(registry.get(Orchestration.NodeID.make(id)))))
  expect(nodes.every((node) => node.template === "worker")).toBe(true)
})
