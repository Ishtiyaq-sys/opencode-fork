import { describe, expect, test } from "bun:test"
import path from "path"
import { Effect } from "effect"
import { Orchestration } from "@opencode/schema/orchestration"
import { OrchestrationRegistry } from "@opencode/core/orchestration/registry"
import { OrchestrationRouter } from "@opencode/core/orchestration/router"
import { OrchestrationTasks } from "@opencode/core/orchestration/tasks"
import { ROUTING_FIXTURE_DIR } from "./lib/orchestration"

const loadRouter = async (dir: string) => {
  const registryText = await Bun.file(path.join(dir, "AGENT_REGISTRY.tsv")).text()
  const tasksText = await Bun.file(path.join(dir, "MAP_occupation_task_dwa.tsv")).text()
  const registry = await Effect.runPromise(OrchestrationRegistry.parse(registryText))
  const tasks = await Effect.runPromise(OrchestrationTasks.parse(tasksText))
  return OrchestrationRouter.make(registry, tasks)
}

describe("OrchestrationRouter", () => {
  test("tokenizes stopwords, ies/s/ss stemming, short tokens, and non-ASCII characters", () => {
    expect(
      OrchestrationRouter.tokens("The policies and pipes pass glass buses to a 2x café — using two new tools!"),
    ).toEqual(["policy", "pipe", "pass", "glass", "buse", "caf", "tool"])
    expect(OrchestrationRouter.tokens("the and for with into are was")).toEqual([])
    expect(OrchestrationRouter.tokens("日本語のみ --- ???")).toEqual([])
  })

  test("reproduces the Appendix A oracle on the routing fixture", async () => {
    const router = await loadRouter(ROUTING_FIXTURE_DIR)

    const cases = [
      {
        mission: "Install and repair household plumbing pipes and fixtures",
        route: "fast",
        targets: ["47-2152.00"],
        dwa: [],
        topID: "47-2152.00",
        score: 6.91,
        coverage: 0.64,
      },
      {
        mission: "Audit the company financial statements and prepare the tax filings",
        route: "fast",
        targets: ["13-2011.00"],
        dwa: [],
        topID: "13-2011.00",
        score: 6.69,
        coverage: 0.62,
      },
      {
        mission: "Audit the company financial statements and repair the household plumbing pipes",
        route: "hierarchy",
        targets: ["47-0000", "13-0000"],
        dwa: [],
        topID: "47-2152.00",
        score: 4.58,
        coverage: 0.33,
      },
      {
        mission: "Costume makeup scripts musical compositions",
        route: "residual",
        targets: ["EXT-C4-16"],
        dwa: ["4.A.1.a.1.I01.D02", "4.A.1.a.1.I01.D03"],
        topID: "15-1253.00",
        score: 0.97,
        coverage: 0.1,
      },
      {
        mission: "Reorganize my sock drawer by color",
        route: "residual",
        targets: ["EXT-C4-16"],
        dwa: [],
        topID: "11-1011.00",
        score: 0,
        coverage: 0,
      },
    ] as const

    cases.forEach((item) => {
      const plan = router.plan(item.mission)
      expect(plan.route).toBe(item.route)
      expect(plan.targets.map(String)).toEqual([...item.targets])
      expect(plan.dwa.map(String)).toEqual([...item.dwa])
      expect(String(plan.top.id)).toBe(item.topID)
      expect(Math.abs(plan.top.score - item.score)).toBeLessThanOrEqual(0.01)
      expect(Math.abs(plan.top.coverage - item.coverage)).toBeLessThanOrEqual(0.01)
      expect(router.plan(item.mission)).toEqual(plan)
    })
  })

  test("a run that writes source files goes to a software worker, whatever its mission says", async () => {
    const router = await loadRouter(ROUTING_FIXTURE_DIR)
    const mission = "Correct the grocery price sum so that every price counts its quantity, and develop the missing case"
    expect(router.plan(mission).route).toBe("residual")
    const coded = router.plan(mission, "", ["src/cart.ts", "test/cart.test.ts"])
    expect(coded.route).toBe("fast")
    expect(String(coded.targets[0])).toStartWith("15-")
    expect(router.plan(mission, "", ["src/*", "test/*"]).route).toBe("fast")
    expect(router.plan(mission, "", ["report.md", "figures.csv", "check.py"]).route).toBe("residual")
    expect(router.plan(mission, "", ["src/notes.md"]).route).toBe("residual")
  })

  test("a mission that asks for several workers goes to a lead, the only one who can start them", async () => {
    const router = await loadRouter(ROUTING_FIXTURE_DIR)
    const mission = "Fix src/slug.ts and src/roman.ts and their tests"
    expect(router.plan(mission).route).toBe("fast")
    for (const asked of ["with one parallel worker per module", "with specialists in parallel", "and fan out the work"])
      expect(router.plan(`${mission}, ${asked}`)).toMatchObject({ route: "hierarchy", targets: ["15-0000"] })
    expect(router.plan(`${mission}; the tests run in parallel`).route).toBe("fast")
    for (const mentioned of ["Do not use parallel workers; fix src/slug.ts", "Rename the fan-out function in src/slug.ts", "Fix the typo in src/slug.ts where the log says parallel workers", "Run bun test with 4 parallel workers and fix src/slug.ts", "Do not touch src/slug.ts with parallel workers", "dont use multiple agents, fix src/slug.ts", "Fix src/slug.ts: why does it spawn one worker per core?"])
      expect([mentioned, router.plan(mentioned).route]).toEqual([mentioned, "fast"])
    for (const asked of ["Use 3 parallel subagents on src/slug.ts and src/roman.ts", "Go ahead and use parallel agents to fix src/slug.ts", "Use different agents for src/slug.ts and src/roman.ts", "Fix src/slug.ts and src/roman.ts, assign one worker per file", "Fix the modules in parallel: assign one worker to each of src/slug.ts and src/roman.ts"])
      expect([asked, router.plan(asked).route]).toEqual([asked, "hierarchy"])
    // The mission is a model's rewrite: the person's own words count when it leaves the workers out.
    expect(router.plan(mission, "Use parallel workers, one worker per module").route).toBe("hierarchy")
    expect(router.plan(mission, "Do not use parallel workers").route).toBe("fast")
    // A mission no occupation covers well went to the one residual worker.
    expect(router.plan("Build the three modules in docs/SPEC.md. Use parallel workers, exactly one worker per module").route).toBe("hierarchy")
  })

  test("rankWithin filters to descendants of leadID and relevantTasks orders and falls back deterministically", async () => {
    const router = await loadRouter(ROUTING_FIXTURE_DIR)

    const ranked = router.rankWithin(
      "Install plumbing pipes and audit financial statements",
      Orchestration.NodeID.make("47-0000"),
      10,
    )
    expect(ranked.map((item) => String(item.id))).toEqual(["47-2152.00"])

    const matchedTasks = router.relevantTasks(Orchestration.NodeID.make("47-2152.00"), "repair pipe leaks", 3)
    expect(matchedTasks.length).toBe(3)
    expect(matchedTasks[0]!.text.toLowerCase()).toContain("pipe")

    const fallbackTasks = router.relevantTasks(Orchestration.NodeID.make("47-2152.00"), "quantum chromodynamics", 2)
    expect(fallbackTasks.length).toBe(2)

    const tieRegistry = await Effect.runPromise(
      OrchestrationRegistry.parse(
        [
          "id\tname\ttype\tlevel\tparent\tdetail",
          "ROOT\tRoot\troot\tL0\tnone\tRoot.",
          "15-0000\tComp\tmajor-group lead\tL1\tROOT\tLead.",
          "15-0002.00\tAlpha Worker\toccupation agent\tL4\t15-0000\tIdentical widget builder.",
          "15-0001.00\tAlpha Worker\toccupation agent\tL4\t15-0000\tIdentical widget builder.",
          "EXT-C4-16\tResidual\textension agent\tX\t15-0000\tResidual.",
        ].join("\n"),
      ),
    )
    const emptyTasks = await Effect.runPromise(OrchestrationTasks.parse("onet_soc\ttask_id\tdwa_id\ttask\n"))
    const tieRouter = OrchestrationRouter.make(tieRegistry, emptyTasks)
    expect(String(tieRouter.plan("alpha worker widget builder").top.id)).toBe("15-0001.00")
  })

  test.skipIf(process.env.OPENCODE_ORCHESTRATION_DIR === undefined)(
    "reproduces Appendix A real-data routing results",
    async () => {
      const router = await loadRouter(process.env.OPENCODE_ORCHESTRATION_DIR!)
      const realCases = [
        {
          mission: "Install and repair household plumbing pipes and fixtures",
          route: "fast",
          targets: ["47-2152.00"],
          topID: "47-2152.00",
          score: 11.37,
          coverage: 0.64,
        },
        {
          mission: "Audit the company financial statements and prepare the tax filings",
          route: "fast",
          targets: ["13-2011.00"],
          topID: "13-2011.00",
          score: 12.65,
          coverage: 0.62,
        },
        {
          mission: "Develop a new web application and plan the marketing campaign budget for launch",
          route: "hierarchy",
          targets: ["13-0000", "15-0000", "11-0000"],
          topID: "13-1161.01",
          score: 10.97,
          coverage: 0.48,
        },
        {
          mission: "Reorganize my sock drawer by color",
          route: "residual",
          targets: ["EXT-C4-16"],
          topID: "51-7011.00",
          score: 2.52,
          coverage: 0.12,
        },
      ] as const

      realCases.forEach((item) => {
        const plan = router.plan(item.mission)
        expect(plan.route).toBe(item.route)
        expect(plan.targets.map(String)).toEqual([...item.targets])
        expect(String(plan.top.id)).toBe(item.topID)
        expect(Math.abs(plan.top.score - item.score)).toBeLessThanOrEqual(0.01)
        expect(Math.abs(plan.top.coverage - item.coverage)).toBeLessThanOrEqual(0.01)
      })
    },
  )
})

describe("OrchestrationRouter in a code repository (live-run regression)", () => {
  test.skipIf(process.env.OPENCODE_ORCHESTRATION_DIR === undefined)(
    "everyday software missions reach a software occupation, not the residual synthesizer or a billing clerk",
    async () => {
      const router = await loadRouter(process.env.OPENCODE_ORCHESTRATION_DIR!)
      // These are the missions a real model wrote during live runs; before the fix all of them went to EXT-C4-16 or 43-*.
      ;[
        "Add an invoice calculation module, its unit tests, and a monthly invoice report endpoint to this web app.",
        "Build a small billing feature for our web app: the invoice calculation code, the tests for it, and a monthly invoice report.",
        "Fix the failing checkout test in the billing service",
        "Refactor the auth module and add unit tests",
        "Write a Dockerfile and deploy the API",
      ].forEach((mission) => {
        const plan = router.plan(mission)
        expect([mission, plan.route]).toEqual([mission, "fast"])
        expect(String(plan.targets[0]).startsWith("15-")).toBe(true)
      })
      // A mission that names a source file is code, whatever the file's words say.
      for (const mission of ["change src/pipe.ts so flow becomes 99", "In repository api, edit src/pipe.ts so flow is 7"]) {
        const plan = router.plan(mission)
        expect([mission, plan.route, String(plan.targets[0]).startsWith("15-")]).toEqual([mission, "fast", true])
      }
      // A long document mission that mentions a command in passing is not software work.
      const report =
        "Create the complete deliverable: a professional, advanced college-level academic PDF report in English about the history of bridges, with an evolutionary timeline, diagrams, primary sources and at least ten reputable references. Typeset it with typst compile, check it with verify_report.py, keep the source and a verification-results.json beside the PDF, and render every page to check the layout."
      expect(String(router.plan(report).targets[0]).startsWith("15-")).toBe(false)
      // No software signal: unchanged behaviour.
      expect(router.plan("Reorganize my sock drawer by color").route).toBe("residual")
      expect(router.plan("Install and repair household plumbing pipes and fixtures").targets.map(String)).toEqual(["47-2152.00"])
      // Genuinely cross-domain work still walks the hierarchy.
      expect(router.plan("Develop a new web application and plan the marketing campaign budget for launch").route).toBe("hierarchy")
    },
  )

  test("S7: the shortlist is the best five by word overlap, best first, without specialists that share nothing", async () => {
    const router = await loadRouter(ROUTING_FIXTURE_DIR)
    const list = router.shortlist("Prepare a PDF history report about plumbing", 5)
    expect(list.map((item) => String(item.id))).toEqual(["13-2011.00", "47-2152.00", "11-1011.00", "15-1253.00", "13-1161.01"])
    expect(list.every((item, index) => item.score > 0 && (index === 0 || list[index - 1]!.score >= item.score))).toBe(true)
    expect(router.shortlist("Prepare a PDF history report about plumbing", 2).length).toBe(2)
    expect(router.shortlist("Reorganize my sock drawer by color", 5)).toEqual([])
    expect(router.shortlist("plumbing", 0)).toEqual([])
  })

  test("S7: the question lists each specialist, and only an id from the list is accepted as the answer", () => {
    const options = [
      { id: "47-2152.00", name: "Plumbers", detail: "Installs\n  pipes." },
      { id: "13-2011.00", name: "Accountants", detail: "Audits books." },
    ]
    const request = OrchestrationRouter.pickRequest("History of plumbing", options)
    expect(request).toContain("- 47-2152.00 | Plumbers | Installs pipes.")
    expect(request).toContain("History of plumbing")
    // A measured record is shown only once a specialist has been judged.
    const measured = OrchestrationRouter.pickRequest("History of plumbing", options, new Map([["47-2152.00", { passed: 3, judged: 4 }], ["13-2011.00", { passed: 0, judged: 0 }]]))
    expect(measured).toContain("Installs pipes. | passed 3 of 4 past tasks")
    expect(measured).not.toContain("Audits books. | passed")
    const allowed = options.map((option) => option.id)
    expect(OrchestrationRouter.parsePick('Sure: {"id": "47-2152.00", "reason": "plumbing topic"}', allowed)).toEqual({ id: "47-2152.00", reason: "plumbing topic" })
    expect(OrchestrationRouter.parsePick('{"id": "99-9999.00", "reason": "x"}', allowed)).toBeUndefined()
    expect(OrchestrationRouter.parsePick("the plumbers", allowed)).toBeUndefined()
    expect(OrchestrationRouter.parsePick('{"id": "47-2152.00"}', allowed)).toBeUndefined()
  })

  test("aliases expand only the mission's software words", () => {
    expect(OrchestrationRouter.queryTokens("Refactor the app endpoint")).toEqual([
      "refactor",
      "modify",
      "software",
      "program",
      "app",
      "application",
      "endpoint",
      "web",
    ])
    expect(OrchestrationRouter.queryTokens("repair household pipes")).toEqual(OrchestrationRouter.tokens("repair household pipes"))
    expect(OrchestrationRouter.queryTokens("change src/pipe.ts")).toEqual([...OrchestrationRouter.tokens("change src/pipe.ts"), "program", "software", "computer"])
    expect(OrchestrationRouter.queryTokens("save it as report.pdf")).toEqual(OrchestrationRouter.tokens("save it as report.pdf"))
  })
})
