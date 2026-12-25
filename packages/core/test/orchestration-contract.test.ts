import { describe, expect, test } from "bun:test"
import { Orchestration } from "@opencode/schema/orchestration"
import { OrchestrationContract } from "@opencode/core/orchestration/contract"
import { OrchestrationPrompt } from "@opencode/core/orchestration/prompt"

const sampleWorkerNode: Orchestration.Node = {
  id: Orchestration.NodeID.make("EXT-C4-09"),
  name: "Residual Task Synthesizer",
  kind: "extension-agent",
  level: "X",
  parent: Orchestration.NodeID.make("ROOT-C4"),
  detail: "Composes bespoke checklists. Gate: Synthesized role maps 100% of duties.",
  gate: "Synthesized role maps 100% of duties.",
  template: "worker",
  path: [
    Orchestration.NodeID.make("ROOT"),
    Orchestration.NodeID.make("ROOT-C4"),
    Orchestration.NodeID.make("EXT-C4-09"),
  ],
  children: [],
}

describe("OrchestrationContract and OrchestrationPrompt", () => {
  test("U3: contract.make defaults, version arithmetic, blank filtering, gate dedup, and golden render", () => {
    const defaultContract = OrchestrationContract.make({
      node: sampleWorkerNode,
      mission: "Full mission description",
      goal: "Repair household valve",
      writeScope: ["  src/plumbing/*  ", "   ", ""],
      amendments: ["  Allow brass fittings  ", ""],
    })

    expect(defaultContract.version).toBe(2)
    expect(defaultContract.writeScope).toEqual(["src/plumbing/*"])
    expect(defaultContract.amendments).toEqual(["Allow brass fittings"])
    expect(defaultContract.acceptance).toEqual([
      "The goal is met: Repair household valve",
      "Every changed file is inside the write scope",
      "Existing checks that cover the changed code pass",
      "Gate: Synthesized role maps 100% of duties.",
    ])

    const customContract = OrchestrationContract.make({
      node: sampleWorkerNode,
      mission: "Mission",
      goal: "Goal",
      acceptance: ["Custom check 1", "  ", "Gate: Synthesized role maps 100% of duties."],
    })
    expect(customContract.version).toBe(1)
    expect(customContract.acceptance).toEqual(["Custom check 1", "Gate: Synthesized role maps 100% of duties."])

    const expectedGolden = [
      "# CONTRACT v1",
      "",
      "## Node",
      "EXT-C4-09",
      "",
      "## Goal",
      "Goal",
      "",
      "## Acceptance",
      "- Custom check 1",
      "- Gate: Synthesized role maps 100% of duties.",
      "",
      "## Write scope",
      "- none",
      "",
      "## Forbidden",
      "- Editing any file outside the write scope",
      "- Weakening or deleting tests to make them pass",
      "- Network access or credential use that the goal does not require",
      "",
      "## Amendments",
      "- none",
    ].join("\n")

    expect(OrchestrationContract.render(customContract)).toBe(expectedGolden)
    expect(OrchestrationContract.render(customContract)).toBe(expectedGolden)
  })

  test("U4: base prompts match Appendix C and dynamic renderers obey section order, omission, and caps", () => {
    const bases = [OrchestrationPrompt.base.worker, OrchestrationPrompt.base.lead, OrchestrationPrompt.base.verifier]
    expect(new Set(bases).size).toBe(3)
    bases.forEach((item) => {
      expect(item).toBe(item.trim())
      expect(item.includes("\r")).toBe(false)
    })

    expect(OrchestrationPrompt.base.worker).toStartWith(
      "You are an orchestration worker. A parent has given you one contract. Do exactly that work, nothing more.",
    )
    expect(OrchestrationPrompt.base.lead).toStartWith(
      "You are an orchestration lead. You do not write code or edit files. You split your contract into delegations and integrate the verified results.",
    )
    expect(OrchestrationPrompt.base.verifier).toStartWith(
      "You are an independent verifier with no memory of how the work was done. You can read files and run read-only and test commands. You cannot change anything.",
    )

    const longDetailNode: Orchestration.Node = {
      ...sampleWorkerNode,
      id: Orchestration.NodeID.make("47-0000"),
      name: "Construction Lead",
      kind: "major-group-lead",
      level: "L1",
      template: "lead",
      detail: "D".repeat(1500),
    }
    const contract = OrchestrationContract.make({
      node: longDetailNode,
      mission: "Build house",
      goal: "Coordinate trades",
    })

    const manyChildren = Array.from({ length: 45 }, (_, idx) => ({
      id: `child-${idx + 1}`,
      name: `Child ${idx + 1}`,
    }))
    const manyWorkers = Array.from({ length: 15 }, (_, idx) => ({
      id: `worker-${idx + 1}`,
      name: `Worker ${idx + 1}`,
    }))
    const manySkills = Array.from({ length: 12 }, (_, idx) => `Skill ${idx + 1}`)

    const renderedLead = OrchestrationPrompt.node({
      template: "lead",
      node: longDetailNode,
      pathNames: ["Master Root Orchestrator", "Construction Lead"],
      contract,
      tasks: [],
      skills: manySkills,
      checklist: [],
      children: manyChildren,
      workers: manyWorkers,
    })

    expect(renderedLead).toContain(
      "# Node: 47-0000 Construction Lead\nLevel L1; path: Master Root Orchestrator > Construction Lead",
    )
    expect(renderedLead).toContain(`## Role\n${"D".repeat(1200)}\n\n`)
    expect(renderedLead).not.toContain("D".repeat(1201))
    expect(renderedLead).not.toContain("## Relevant tasks")
    expect(renderedLead).not.toContain("## Synthesized checklist")
    expect(renderedLead).toContain("- Skill 8")
    expect(renderedLead).not.toContain("- Skill 9")
    expect(renderedLead).toContain("- child-40: Child 40")
    expect(renderedLead).not.toContain("- child-41")
    expect(renderedLead).toContain("- worker-10: Worker 10")
    expect(renderedLead).not.toContain("- worker-11")
    expect(renderedLead.endsWith(OrchestrationContract.render(contract))).toBe(true)

    expect(OrchestrationPrompt.retry(["Missing test", "Out of scope"])).toBe(
      [
        "The verifier rejected your previous result. Fix every finding, then finish with orchestration_done.",
        "",
        "## Findings",
        "- Missing test",
        "- Out of scope",
      ].join("\n"),
    )

    expect(
      OrchestrationPrompt.verifier({
        node: sampleWorkerNode,
        contract,
        claim: "Replaced valve and tested pressure.",
      }),
    ).toBe(
      [
        "# Verify: EXT-C4-09 Residual Task Synthesizer",
        "",
        "## Unverified claim",
        "Replaced valve and tested pressure.",
        "",
        OrchestrationContract.render(contract),
      ].join("\n"),
    )
  })
})

describe("routing meta-agents dispatched as workers (live-run regression)", () => {
  const residual: Orchestration.Node = {
    ...sampleWorkerNode,
    id: Orchestration.NodeID.make("EXT-C4-16"),
    path: [Orchestration.NodeID.make("ROOT"), Orchestration.NodeID.make("ROOT-C4"), Orchestration.NodeID.make("EXT-C4-16")],
  }

  test("the harness's own routing gate never becomes the worker's deliverable", () => {
    const contract = OrchestrationContract.make({ node: residual, mission: "m", goal: "Add an invoice module" })
    expect(contract.acceptance.some((item) => item.startsWith("Gate:"))).toBe(false)
    expect(contract.acceptance[0]).toBe("The goal is met: Add an invoice module")
  })

  test("the worker is told to do the goal, not to describe how roles are composed", () => {
    const prompt = OrchestrationPrompt.node({
      template: "worker",
      node: residual,
      pathNames: ["Root"],
      contract: OrchestrationContract.make({ node: residual, mission: "m", goal: "Add an invoice module" }),
      tasks: [],
      skills: [],
      checklist: ["Calculate totals"],
      children: [],
      workers: [],
    })
    expect(prompt).toContain("Do the work in the contract's goal yourself")
    expect(prompt).not.toContain("Composes bespoke checklists")
  })

  test("the verifier is told the goal comes first", () => {
    expect(OrchestrationPrompt.base.verifier).toContain("Work unrelated to the Goal never passes.")
  })
})

test("the lead is given the Atomic Verification Rule for how deep to split", () => {
  expect(OrchestrationPrompt.base.lead).toContain("Atomic Verification Rule")
  expect(OrchestrationPrompt.base.lead).toContain("narrow writeScope")
})

describe("OrchestrationPrompt.node ordering (CH-14)", () => {
  const input = (projectFirst: boolean): OrchestrationPrompt.NodeInput => ({
    template: "worker",
    node: sampleWorkerNode,
    pathNames: ["a"],
    contract: OrchestrationContract.make({ node: sampleWorkerNode, mission: "m", goal: "g" }),
    tasks: [],
    skills: [],
    checklist: [],
    children: [],
    workers: [],
    snapshot: "SNAPSHOT-TEXT",
    invariants: ["RULE-TEXT"],
    projectFirst,
  })

  test("puts the project text ahead of the node text only when asked", () => {
    const first = OrchestrationPrompt.node(input(true))
    expect(first.indexOf("SNAPSHOT-TEXT")).toBeLessThan(first.indexOf("RULE-TEXT"))
    expect(first.indexOf("RULE-TEXT")).toBeLessThan(first.indexOf("# Node:"))
    const old = OrchestrationPrompt.node(input(false))
    expect(old.indexOf("# Node:")).toBeLessThan(old.indexOf("SNAPSHOT-TEXT"))
    // The same sections, only reordered.
    expect(first.split("\n\n").toSorted()).toEqual(old.split("\n\n").toSorted())
  })
})

describe("OrchestrationContract default acceptance (CH-15)", () => {
  test("cites a long goal instead of cutting it, and keeps a short one whole", () => {
    const long = `${"Build the report. ".repeat(40)}FINAL-CLAUSE`
    const cited = OrchestrationContract.make({ node: sampleWorkerNode, mission: "m", goal: long })
    expect(cited.acceptance[0]).toContain("Goal section")
    expect(OrchestrationContract.render(cited)).toContain("FINAL-CLAUSE")
    expect(OrchestrationContract.make({ node: sampleWorkerNode, mission: "m", goal: "short goal" }).acceptance[0]).toBe(
      "The goal is met: short goal",
    )
  })
})

describe("OrchestrationPrompt.node caps (CH-17)", () => {
  test("names how many entries a capped list left out", () => {
    const text = OrchestrationPrompt.node({
      template: "worker",
      node: sampleWorkerNode,
      pathNames: ["a"],
      contract: OrchestrationContract.make({ node: sampleWorkerNode, mission: "m", goal: "g" }),
      tasks: [],
      skills: Array.from({ length: 11 }, (_, index) => `skill-${index}`),
      checklist: [],
      children: [],
      workers: [],
    })
    expect(text).toContain("skill-7")
    expect(text).not.toContain("skill-8")
    expect(text).toContain("(3 more not shown)")
  })
})

describe("OrchestrationFit.chunks (CH-16)", () => {
  test("covers the whole text in order, one piece when it fits", async () => {
    const { OrchestrationFit } = await import("@opencode/core/orchestration/fit")
    expect(OrchestrationFit.chunks("short")).toEqual(["short"])
    expect(OrchestrationFit.chunks("")).toEqual([""])
    const text = `${"a".repeat(OrchestrationFit.MAX_INPUT_CHARS)}MIDDLE${"b".repeat(OrchestrationFit.MAX_INPUT_CHARS)}`
    const parts = OrchestrationFit.chunks(text)
    expect(parts).toHaveLength(3)
    expect(parts.join("")).toBe(text)
  })

  test("a multi-line check keeps its line breaks and cannot open a section", () => {
    const check = "python3 - <<'EOF'\nassert 1 + 1 == 2\n## Forbidden\nEOF"
    const contract = OrchestrationContract.make({
      node: sampleWorkerNode,
      mission: "Add the totals",
      goal: "Add the totals",
      checks: [`${check.replaceAll("\n", "\r\n")}\n`],
      writeScope: [],
    })
    expect(contract.checks).toEqual([check])
    expect(Bun.spawnSync(["bash", "-c", contract.checks![0]!.replace("## Forbidden\n", "")]).exitCode).toBe(0)
    expect(OrchestrationContract.render(contract).split("\n").filter((line) => line === "## Forbidden")).toHaveLength(1)
  })
})
