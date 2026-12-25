import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Recipe } from "../src/recipe"

describe("Recipe (E4)", () => {
  test("sanitizes recipe names and rejects empty or unsafe inputs", () => {
    expect(Recipe.sanitizeRecipeName("Release Check!")).toBe("release-check")
    expect(Recipe.sanitizeRecipeName("  deploy_prod ")).toBe("deploy_prod")
    expect(Recipe.sanitizeRecipeName("   ")).toBeUndefined()
    expect(Recipe.sanitizeRecipeName("///")).toBeUndefined()
    expect(Recipe.sanitizeRecipeName("../escape")).toBe("escape")
  })

  test("saves parameterized markdown into .opencode/commands, lists it back, and expands arguments", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "opencode-recipe-"))
    try {
      const saved = await Recipe.saveRecipe(dir, {
        name: "Release Check",
        description: "Verify build and changelog for $1",
        agent: "build",
        params: [
          { name: "version", description: "Target semver tag" },
          { name: "notes", description: "Extra release notes" },
        ],
        steps: ["Run bun run check on tag $1", "Draft changelog entry with: $2"],
      })

      expect(saved.name).toBe("release-check")
      expect(saved.path).toBe(path.join(dir, ".opencode", "commands", "release-check.md"))

      const list = await Recipe.listRecipes(dir)
      expect(list.length).toBe(1)
      expect(list[0]!.name).toBe("release-check")
      expect(list[0]!.description).toBe("Verify build and changelog for $1")
      expect(list[0]!.agent).toBe("build")
      expect(list[0]!.params).toEqual(["$1", "$2"])

      const expanded = Recipe.expandRecipe(list[0]!.template, ["v2.4.0", "includes", "device", "rules"])
      expect(expanded).toContain("v2.4.0")
      expect(expanded).toContain("includes device rules")
      expect(expanded).not.toContain("$1")
      expect(expanded).not.toContain("$2")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("appends $ARGUMENTS when no positional parameters are declared", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "opencode-recipe-"))
    try {
      await Recipe.saveRecipe(dir, {
        name: "audit-deps",
        description: "Check outdated dependencies",
        steps: ["Inspect package.json and report outdated packages"],
      })
      const list = await Recipe.listRecipes(dir)
      expect(list[0]!.params).toEqual(["$ARGUMENTS"])
      const expanded = Recipe.expandRecipe(list[0]!.template, ["focus", "on", "security"])
      expect(expanded).toContain("Additional context: focus on security")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

test("only verified runs become a workflow, and their text cannot be taken for an argument", () => {
  const input = { mission: "Build the $1 page", writeScope: ["site/*"], checks: ["test -f $HOME/site/index.html", "!`id` @secret"], amendments: ["old"] }
  const steps = Recipe.workflowSteps([
    { tool: "orchestration_run", input, outcome: "passed" },
    { tool: "orchestration_run", input: { mission: "failed one" }, outcome: "failed" },
    { tool: "shell", input: { command: "ls" }, outcome: "passed" },
  ])
  expect(steps).toHaveLength(3)
  expect(JSON.parse(steps[0]!.slice(steps[0]!.indexOf("{")))).toEqual({ mission: input.mission, writeScope: input.writeScope, checks: input.checks })
  expect(steps[0]).not.toMatch(/[$`@]/)
  expect(steps.join()).not.toContain("failed one")
  expect(steps.join()).not.toContain("old")
  const template = Recipe.parseRecipeMarkdown(Recipe.renderRecipeMarkdown({ description: "x", steps })).template
  expect(Recipe.expandRecipe(template, ["a", "yoga", "studio"])).toContain("done the way of the examples: a yoga studio.")
  expect(Recipe.workflowSteps([{ tool: "orchestration_run", input, outcome: "failed" }])).toEqual([])
})
