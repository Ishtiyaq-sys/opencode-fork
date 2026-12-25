import { expect, test } from "bun:test"
import type { EvolutionMission, EvolutionRelease, EvolutionStep, EvolutionVerificationReport } from "@opencode/client"
import {
  buildState,
  candidateState,
  developmentStages,
  mergeState,
  nextStep,
  PANEL_SECTION,
  SECTION_PANEL,
  SECTIONS,
  stableFacts,
} from "../../src/feature-plugins/system/evolution-view"

const mission = (patch: Partial<EvolutionMission> = {}): EvolutionMission =>
  ({
    id: "evm_1",
    projectID: "prj",
    status: "developing",
    revision: 1,
    branch: "evolve-adaptive-runtime",
    contract: {
      objective: "o",
      kind: "feature",
      request: "r",
      scope: [],
      requirements: [],
      preserve: [],
      affectedComponents: [],
      acceptanceCriteria: [],
      verification: [],
      migration: [],
      securityBoundaries: [],
      constraints: [],
      clarifications: [],
    },
    timeCreated: 1,
    timeUpdated: 1,
    ...patch,
  }) as EvolutionMission

const step = (name: string, status: EvolutionStep["status"]): EvolutionStep =>
  ({
    missionID: "evm_1",
    name,
    status,
    attempts: 1,
    summary: "",
    evidence: [],
    timeUpdated: 1,
  }) as unknown as EvolutionStep

const report = (patch: Partial<EvolutionVerificationReport> = {}): EvolutionVerificationReport =>
  ({
    missionID: "evm_1",
    commit: "c".repeat(40),
    tree: "t".repeat(40),
    status: "passed",
    fresh: true,
    checks: [],
    ...patch,
  }) as unknown as EvolutionVerificationReport

const snapshot = {
  id: "snap_1",
  folder: "/s",
  timeCreated: 1,
  commit: "a".repeat(40),
  dirtyFiles: 0,
  untrackedFiles: 0,
  restorable: true,
  problems: [],
}

test("§12.6 the candidate state follows the mission, its runtime and its verification", () => {
  expect(candidateState({ mission: mission({ status: "draft" }) })).toBe("no candidate")
  expect(candidateState({ mission: mission({ status: "preparing" }) })).toBe("preparing")
  expect(candidateState({ mission: mission({ status: "developing" }) })).toBe("developing")
  expect(candidateState({ mission: mission({ status: "paused" }) })).toBe("paused")
  expect(candidateState({ mission: mission({ status: "failed" }) })).toBe("failed")
  expect(candidateState({ mission: mission({ status: "quarantined" }) })).toBe("quarantined")
  expect(candidateState({ mission: mission({ status: "cancelled" }) })).toBe("stopped")
  expect(candidateState({ mission: mission({ status: "awaiting_approval" }) })).toBe("awaiting approval")
  expect(candidateState({ mission: mission({ status: "awaiting_approval" }), verification: report() })).toBe("ready")
  expect(
    candidateState({ mission: mission({ status: "awaiting_approval" }), verification: report({ fresh: false }) }),
  ).toBe("awaiting approval")
  expect(candidateState({ mission: mission({ status: "candidate_ready" }) })).toBe("ready to develop")
  expect(candidateState({ mission: mission({ status: "candidate_ready" }), runtime: { state: "gone", log: "" } })).toBe(
    "stopped",
  )
  // A block or a failure is never hidden by a running terminal.
  expect(candidateState({ mission: mission({ status: "blocked" }), runtime: { state: "running", log: "" } })).toBe(
    "blocked",
  )
  expect(candidateState({ mission: mission({ status: "failed" }), runtime: { state: "running", log: "" } })).toBe(
    "failed",
  )
  expect(
    candidateState({
      mission: mission({ status: "candidate_ready" }),
      runtime: { state: "exited", exitCode: 1, log: "" },
    }),
  ).toBe("stopped")
  expect(candidateState({ mission: mission({ status: "promoted" }) })).toBe("released")
  // A launched runtime outranks a development status, and a running verification outranks waiting.
  expect(candidateState({ mission: mission({ status: "paused" }), runtime: { state: "running", log: "" } })).toBe(
    "running",
  )
  expect(
    candidateState({ mission: mission({ status: "awaiting_approval" }), verification: report({ status: "running" }) }),
  ).toBe("verifying")
  // A quarantine is never hidden by a running terminal.
  expect(candidateState({ mission: mission({ status: "quarantined" }), runtime: { state: "running", log: "" } })).toBe(
    "quarantined",
  )
})

test("§12.6 development stages are derived from the snapshot, candidate, steps, verification and releases", () => {
  const draft = developmentStages({ mission: mission({ status: "draft" }), steps: [] })
  expect(draft.map((stage) => `${stage.name}:${stage.mark}`)).toEqual([
    "Snapshot:pending",
    "Isolate:pending",
    "Implement:pending",
    "Verify:pending",
    "Review:pending",
    "Promote:pending",
  ])
  const developing = developmentStages({
    mission: mission({ snapshot, candidate: { source: "/c/source" } as EvolutionMission["candidate"] }),
    steps: [step("baseline", "passed"), step("modify_source", "running")],
  })
  expect(developing.map((stage) => stage.mark)).toEqual(["done", "done", "active", "pending", "pending", "pending"])
  const failing = developmentStages({
    mission: mission(),
    steps: [step("baseline", "passed"), step("focused_tests", "failed")],
  })
  expect(failing[2]?.mark).toBe("failed")
  const stale = developmentStages({ mission: mission(), steps: [], verification: report({ fresh: false }) })
  expect(stale[3]).toMatchObject({ mark: "stale" })
  const failedReport = developmentStages({
    mission: mission(),
    steps: [],
    verification: report({
      status: "failed",
      checks: [
        { category: "tests", status: "failed", summary: "1 failing", details: [], evidence: [] },
        { category: "review", status: "passed", summary: "", details: [], evidence: [] },
      ],
    }),
  })
  expect(failedReport[3]).toMatchObject({ mark: "failed", note: "1 failing" })
  expect(failedReport[4]?.mark).toBe("done")
  const awaiting = developmentStages({
    mission: mission({ status: "awaiting_approval" }),
    steps: [step("independent_review", "passed")],
    verification: report(),
  })
  expect(awaiting.slice(3).map((stage) => stage.mark)).toEqual(["done", "done", "active"])
  expect(awaiting[5]?.note).toBe("waiting for your approval")
  const release = { id: "rel_1", missionID: "evm_1", status: "verifying" } as EvolutionRelease
  expect(
    developmentStages({ mission: mission({ status: "promoting" }), steps: [], releases: [release] })[5],
  ).toMatchObject({ mark: "active", note: "verifying" })
  expect(
    developmentStages({
      mission: mission({ status: "promoting" }),
      steps: [],
      releases: [{ ...release, status: "failed" }],
    })[5]?.mark,
  ).toBe("failed")
  expect(
    developmentStages({
      mission: mission({ status: "promoted" }),
      steps: [],
      releases: [{ ...release, status: "healthy" }],
    })[5]?.mark,
  ).toBe("done")
  // A release of another mission is not this one's.
  expect(
    developmentStages({
      mission: mission(),
      steps: [],
      releases: [{ ...release, missionID: "evm_2", status: "failed" }],
    })[5]?.mark,
  ).toBe("pending")
  expect(
    developmentStages({
      mission: mission({ snapshot: { ...snapshot, restorable: false, problems: ["x"] } }),
      steps: [],
    })[0],
  ).toMatchObject({ mark: "failed" })
})

test("§12.6 disabled promotion names the failing or pending requirements", () => {
  expect(mergeState({}).text).toBe("No mission selected")
  expect(mergeState({ mission: mission() })).toEqual({
    ready: false,
    text: "Merge blocked: the candidate has not been verified",
  })
  expect(mergeState({ mission: mission(), verification: report({ status: "running" }) }).text).toBe(
    "Merge blocked: checks pending",
  )
  expect(
    mergeState({
      mission: mission(),
      verification: report({
        status: "failed",
        checks: [{ category: "protected_roots", status: "failed", summary: "", details: [], evidence: [] }],
      }),
    }).text,
  ).toBe("Merge blocked: failing checks: protected roots")
  expect(mergeState({ mission: mission(), verification: report({ fresh: false }) }).text).toBe(
    "Merge blocked: the verification is stale",
  )
  const preview = {
    missionID: "evm_1",
    candidateCommit: "c",
    candidateTree: "t",
    targetBranch: "dev-merge",
    expectedBase: "b",
    migrationPlan: [],
    changedFiles: [],
    refusals: [],
  }
  // The release preview's refusals are the authority whenever it loaded.
  expect(
    mergeState({
      mission: mission(),
      preview: { ...preview, refusals: ["the mission's authority ended; authorize it again"] },
      verification: report(),
    }).text,
  ).toBe("Merge blocked: the mission's authority ended; authorize it again")
  expect(mergeState({ mission: mission({ status: "awaiting_approval" }), preview })).toEqual({
    ready: true,
    text: "Ready to merge onto dev-merge: press a to approve",
  })
  expect(mergeState({ mission: mission({ status: "promoted" }), preview }).ready).toBe(false)
})

test("§12.6 the stable pane reports the running version and a safe boot, never a guessed version", () => {
  expect(stableFacts(undefined).version).toBe("version unknown")
  expect(stableFacts({ running: "v3", knownGood: "v2" })).toMatchObject({ version: "v3", knownGood: "v2" })
  expect(stableFacts({ running: "v3", safeBoot: { version: "v4", exit: 1, crash: "boom" } }).safeBoot).toBe(
    "safe boot after v4 exited 1",
  )
})

test("§12.6 every section opens a panel that belongs to it, and number-key panels move the tab row", () => {
  expect(SECTIONS.map((section) => section.label)).toEqual([
    "Overview",
    "Develop",
    "Terminal",
    "Diff",
    "Tests",
    "Compare",
    "Releases",
  ])
  for (const section of SECTIONS) {
    if (section.id === "overview") continue
    expect(PANEL_SECTION[SECTION_PANEL[section.id]]).toBe(section.id)
  }
})

test("§12.6 the candidate build line comes from the build step and the build verification check", () => {
  expect(buildState({ steps: [] })).toBe("not built yet")
  expect(buildState({ steps: [step("build", "running")] })).toBe("building")
  expect(buildState({ steps: [step("build", "passed")] })).toBe("built")
  expect(buildState({ steps: [step("build", "failed")] })).toBe("build failed")
  expect(buildState({ steps: [step("build", "passed")], verification: report({ status: "running" }) })).toBe("testing")
  const checked = (status: "passed" | "failed") =>
    report({ checks: [{ category: "build", status, summary: "", details: [], evidence: [] }] })
  expect(buildState({ steps: [step("build", "passed")], verification: checked("passed") })).toBe("verified build")
  expect(buildState({ steps: [step("build", "passed")], verification: checked("failed") })).toBe("build failed")
  // A stale check says nothing about today's tree.
  expect(buildState({ steps: [step("build", "passed")], verification: { ...checked("failed"), fresh: false } })).toBe(
    "built",
  )
})

test("§12.9 /evolve status, test, history, rollback and abort open the studio where each belongs", async () => {
  const { evolveArgument } = await import("../../src/feature-plugins/system/evolution")
  expect(evolveArgument()).toEqual({})
  expect(evolveArgument(" status ")).toEqual({})
  expect(evolveArgument("test")).toEqual({ panel: "verification" })
  expect(evolveArgument("history")).toEqual({ panel: "history" })
  expect(evolveArgument("ROLLBACK")).toEqual({ panel: "history", mode: "rollback" })
  expect(evolveArgument("abort")).toEqual({ mode: "discard" })
  expect(evolveArgument("explode")).toEqual({ unknown: "explode" })
  // A description is a request to draft (in the person's own case), not a mistyped option.
  expect(evolveArgument(" Add a Provider for local models ")).toEqual({ request: "Add a Provider for local models" })
})

test("the next step names the key that moves each mission on", () => {
  const contract = mission().contract
  expect(nextStep(undefined)).toContain("press n")
  expect(nextStep(mission({ status: "draft", contract: { ...contract, clarifications: [] } }))).toBe(
    "Not authorized yet: press a, then type evolve-adaptive-runtime",
  )
  expect(nextStep(mission({ status: "draft", contract: { ...contract, clarifications: ["What?"] } }))).toContain("What?")
  expect(nextStep(mission({ status: "preparing" }))).toContain("being prepared")
  expect(nextStep(mission({ status: "blocked" }))).toContain("Press s")
  expect(nextStep(mission({ status: "awaiting_approval" }))).toContain("press a")
  expect(nextStep(mission({ status: "cancelled" }))).toContain("is cancelled; press n")
})

test("activity lists each command and tool call with its outcome, looking inside execute", async () => {
  const { activityLines } = await import("../../src/feature-plugins/system/evolution-view")
  const base = { type: "assistant" as const, agent: "build", model: { id: "m", providerID: "p" }, time: { created: 1 } }
  expect(
    activityLines([
      { id: "msg_0", type: "user", text: "go", time: { created: 1 } },
      {
        ...base,
        id: "msg_1",
        content: [
          { type: "text", text: "Reading first\nmore" },
          {
            type: "tool",
            id: "c1",
            name: "execute",
            time: { created: 1 },
            state: {
              status: "completed",
              input: { code: "..." },
              content: [{ type: "text", text: "ok" }],
              metadata: {
                toolCalls: [
                  { tool: "shell", status: "completed", input: { command: "git status\n  && ls" } },
                  { tool: "read", status: "error", input: { path: "a.ts" } },
                ],
              },
            },
          },
          {
            type: "tool",
            id: "c2",
            name: "shell",
            time: { created: 1 },
            state: { status: "running", input: { command: "bun test" }, metadata: {} },
          },
        ],
      },
    ]),
  ).toEqual(["› Reading first", "✓ $ git status && ls", "✗ read a.ts", "✱ $ bun test"])
})
