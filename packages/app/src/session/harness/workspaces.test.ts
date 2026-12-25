import { expect, test } from "bun:test"
import { packsView, poolView } from "./workspaces"

test("a pack names the skills that are not active", () => {
  const view = packsView([
    {
      name: "finance",
      description: "Books and budgets",
      skills: [
        { name: "xlsx", standing: "active" },
        { name: "invoice", standing: "missing" },
      ],
      mcp: [],
      ready: false,
    },
  ])

  expect(view.rows).toEqual([
    { title: "finance", status: "not ready", tone: "warn", details: ["Books and budgets", "Not active: invoice"] },
  ])
})

test("the pool shows the chosen version only, with its conflicts", () => {
  const skill = { source: "/skills", importedAt: 1, loads: 4, state: "active" as const }

  const view = poolView([
    { ...skill, name: "xlsx", hash: "new", chosen: true, passed: 2, judged: 3, conflicts: ["sheets"] },
    { ...skill, name: "xlsx", hash: "old", chosen: false, passed: 0, judged: 0, conflicts: [] },
  ])

  expect(view.rows).toEqual([
    {
      title: "xlsx",
      status: "active",
      tone: "warn",
      details: ["2 of 3 judged uses passed", "Conflicts with sheets"],
    },
  ])
})
