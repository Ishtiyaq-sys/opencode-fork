import { expect, test } from "bun:test"
import type {
  OrchestrationContextDiagnostics,
  OrchestrationExecutiveWhyView,
  OrchestrationMemorySearchResponse,
  OrchestrationSteerContractResponse,
} from "@opencode/client"
import { fresh, step } from "../src/companion/activity"
import { buildContextOverlay } from "../src/companion/nexus"
import { fetchDoctorChecks } from "../src/util/doctor"
import { createPatientFixture } from "./fixture/app"
import { json } from "./fixture/tui-client"

const sampleContextDiag: OrchestrationContextDiagnostics = {
  sessionID: "ses_demo",
  mode: "quality_first",
  modelID: "google/gemini-3.5-flash-lite",
  modelContextWindow: 128_000,
  outputReserve: 8_192,
  softTargetTokens: 8_000,
  effectiveBudgetTokens: 24_000,
  totalTokens: 18_420,
  estimatedTokens: 18_420,
  exceededSoftTarget: true,
  withinModelLimit: true,
  prefixCacheStable: true,
  layers: [
    { layer: "L0_protected", label: "Protected instructions", tokens: 2_400, softBudget: 3_000, protected: true, itemsCount: 3, truncated: false },
    { layer: "L1_mission", label: "Mission contract", tokens: 1_120, softBudget: 1_500, protected: true, itemsCount: 1, truncated: false },
    { layer: "L2_skills", label: "Active skills", tokens: 6_800, softBudget: 6_800, protected: true, itemsCount: 2, truncated: false },
    { layer: "L3_knowledge", label: "Memory and lessons", tokens: 1_540, softBudget: 3_500, protected: false, itemsCount: 3, truncated: false },
    { layer: "L4_working", label: "Working context", tokens: 6_560, softBudget: 12_000, protected: false, itemsCount: 8, truncated: false },
    { layer: "L5_external", label: "External handles", tokens: 0, softBudget: 0, protected: false, itemsCount: 2, truncated: false },
  ],
  retrieved: [
    {
      id: "project:demo:pkg",
      handle: "memory://project:demo/pkg",
      category: "project",
      source: "you",
      scope: "project:demo",
      title: "pkg-manager",
      summary: "Use bun for all workspace scripts",
      score: 1.45,
      tokenCost: 14,
      relevancePerToken: 10.35,
      verified: true,
      provenance: "you (project:demo)",
      observedAt: 1700000000000,
      reason: "matched bun · user-confirmed",
    },
  ],
  excluded: [
    {
      handle: "memory://global/old-note",
      category: "semantic",
      title: "old-note",
      reason: "token budget reached (available via context_fetch)",
      tokenCost: 180,
    },
  ],
  conflicts: [
    {
      id: "conflict:pkg-manager",
      topic: "pkg-manager",
      entries: [
        { handle: "memory://project:demo/pkg", scope: "project:demo", value: "Use bun", observedAt: 1700000001000, verified: true },
        { handle: "memory://global/pkg", scope: "global", value: "Use npm", observedAt: 1700000000000, verified: false },
      ],
      resolutionHint: "Project-scoped entry takes precedence over global entry.",
    },
  ],
  deduplicatedCount: 2,
  maskedObservationsCount: 3,
  reductions: [
    {
      stage: "observation_mask",
      tokensBefore: 24_000,
      tokensAfter: 18_420,
      itemsAffected: 3,
      at: 1700000002000,
      detail: "Elided 3 verbose historical observation(s) with retrievable blob handles.",
    },
  ],
  capsule: {
    schemaVersion: 1,
    capsuleID: "cap_demo_01",
    sessionID: "ses_demo",
    contractRevision: 4,
    mode: "quality_first",
    objective: "Build an immersive 3D storytelling website",
    requirements: ["Responsive fallback required", "Production build verified"],
    assumptions: [],
    activeSkills: [{ id: "document-design", name: "Document Design", version: "1.0.0", topology: "composed" }],
    blackboardRefs: ["blackboard://orn_1/blk_1"],
    artifactRefs: [],
    evidenceRefs: ["evd_1"],
    pendingOperationRefs: [],
    lessonRefs: ["lesson://les_1"],
    historicalRefs: ["index://orn_1"],
    createdAt: 1700000001000,
    restoredAt: 1700000002000,
  },
  integrityOk: true,
  integrityErrors: [],
  updatedAt: 1700000002000,
}

const sampleWhyView: OrchestrationExecutiveWhyView = {
  sessionID: "ses_demo",
  decision: {
    schemaVersion: 1,
    id: "exd_0001",
    mode: "quality_first",
    objective: "Build an immersive 3D storytelling website",
    complexity: "critical",
    ambiguity: 0.45,
    confidence: 0.84,
    reasoningSummary: "Complex creative requirements, specialized expertise and visual verification.",
    assumptions: [
      { id: "asm_1", statement: "Responsive experience required", confidence: 0.9, status: "unverified", impact: "high" },
      { id: "asm_2", statement: "No paid assets assumed", confidence: 0.8, status: "confirmed", impact: "medium" },
    ],
    plannedNodes: ["27-1024.00"],
    branches: 2,
    independentVerifierRequired: true,
    verificationMethods: ["deterministic", "rubric"],
    timeCreated: 1700000000000,
  },
  revision: 4,
  modeNumber: 4,
  modeLabel: "Mode 4 · Quality First",
  preview: "Goal: Build an immersive 3D storytelling website\nPlan: Mode 4 (Quality First) · 2 assumptions\nChecks: Visual & build verification",
  explanation: {
    objective: "Build an immersive 3D storytelling website",
    summary: "Complex creative requirements, specialized expertise and visual verification.",
    confidence: 0.84,
    ambiguity: 0.45,
    assumptions: [
      { id: "asm_1", statement: "Responsive experience required", confidence: 0.9, status: "unverified", impact: "high" },
      { id: "asm_2", statement: "No paid assets assumed", confidence: 0.8, status: "confirmed", impact: "medium" },
    ],
    confirmedRequirements: ["No paid assets assumed"],
    deliverables: ["Structured visual or document deliverable"],
    checks: ["Verify visual hierarchy and build cleanliness"],
    skills: ["document-design"],
    topology: "composed",
    models: [{ role: "orchestrator", modelID: "gemini-3.5-flash-lite", providerID: "google" }],
    fallbackStrategy: "Independent verifier + branch comparison",
  },
  history: [
    { id: "exd_0001", mode: "quality_first", objective: "Build an immersive 3D storytelling website", summary: "Initial decision", at: 1700000000000 },
  ],
  revisions: [],
  verificationProgress: { planned: 1, passed: 0, failed: 0, pending: 1, evidence: [] },
  context: sampleContextDiag,
  escalations: [],
  updatedAt: 1700000002000,
}

const sampleMemoryResponse: OrchestrationMemorySearchResponse = {
  items: sampleContextDiag.retrieved,
  conflicts: sampleContextDiag.conflicts,
  total: 1,
}

test("renders /why inspector, switches tabs, supports live steering, and adapts to narrow width", async () => {
  let steerPayloads: Array<Record<string, unknown>> = []
  let currentWhy = sampleWhyView

  await using app = await createPatientFixture({
    width: 100,
    height: 32,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/orchestration/why") return json({ data: currentWhy })
      if (url.pathname === "/api/experimental/orchestration/why/steer" && req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>
        steerPayloads.push(body)
        currentWhy = {
          ...currentWhy,
          revision: 5,
          revisions: [
            {
              revision: 5,
              objective: currentWhy.explanation.objective,
              amendment: String(body.amendment ?? ""),
              actor: "user",
              mode: "quality_first",
              affectedTasks: [],
              preservedTasks: ["tsk_1"],
              invalidatedArtifacts: [],
              at: 1700000005000,
            },
          ],
        }
        const reply: OrchestrationSteerContractResponse = {
          ok: true,
          revision: 5,
          decision: currentWhy.decision,
          preview: currentWhy.preview,
          impact: {
            affectedTasks: [],
            preservedTasks: ["tsk_1"],
            invalidatedArtifacts: [],
            invalidatedAssumptions: [],
          },
        }
        return json({ data: reply })
      }
      if (url.pathname === "/api/experimental/orchestration/context") return json({ data: sampleContextDiag })
      if (url.pathname === "/api/experimental/orchestration/memory") return json({ data: sampleMemoryResponse })
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))

  await app.mockInput.typeText("/why")
  await app.waitForFrame((frame) => frame.includes("/why"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("EXECUTIVE INTELLIGENCE") && frame.includes("REV 04"))
  const frame1 = app.captureCharFrame()
  expect(frame1).toContain("Mode 4 · Quality First")
  expect(frame1).toContain("Build an immersive 3D storytelling website")
  expect(frame1).toContain("Responsive experience required")

  // Switch tabs: 3 (Allocation) and 2 (Context)
  app.mockInput.pressKey("3")
  await app.waitForFrame((frame) => frame.includes("KEEL SKILL ALLOCATION"))
  expect(app.captureCharFrame()).toContain("document-design")
  expect(app.captureCharFrame()).toContain("gemini-3.5-flash-lite")

  app.mockInput.pressKey("2")
  await app.waitForFrame((frame) => frame.includes("18,420 / 128,000 tokens"))

  // Open live steering with one-key 's'
  app.mockInput.pressKey("s")
  await app.waitForFrame((frame) => frame.includes("LIVE CONTRACT STEERING"))
  await app.mockInput.typeText("Add dark mode support")
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("rev 5") || frame.includes("REV 05"))
  expect(steerPayloads).toHaveLength(1)
  expect(steerPayloads[0]?.expectedRevision).toBe(4)
  expect(steerPayloads[0]?.amendment).toBe("Add dark mode support")

  // Narrow layout sanity check (44 cols)
  app.resize(44, 28)
  // Steering reloads the decision, so the narrow frame shows it only once that reply is in.
  await app.waitForFrame((frame) => frame.includes("18,420 / 128,000 tokens"))

  // Navigate to /context and /memory
  app.resize(100, 32)
  await app.renderOnce()
  app.mockInput.pressKey("c")
  await app.waitForFrame((frame) => frame.includes("CONTEXT INTELLIGENCE") && frame.includes("Protected instructions"))
  expect(app.captureCharFrame()).toContain("18,420 / 128,000 tokens")
  expect(app.captureCharFrame()).toContain("Room: 24,000")
  expect(app.captureCharFrame()).toContain("Active skills")

  app.mockInput.pressKey("m")
  await app.waitForFrame((frame) => frame.includes("MEMORY STUDIO") && frame.includes("pkg-manager"))
  expect(app.captureCharFrame()).toContain("1 memory conflict(s) detected")

  // Escape closes back to home cleanly
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("MEMORY STUDIO"))
})

test("Ethereal activity.step, Nexus buildContextOverlay, and /doctor reflect executive & context lifecycle events", async () => {
  const t0 = 1_700_000_000_000
  let live = fresh()

  live = step(live, { type: "executive.decided", data: { mode: "specialized", previousMode: "direct" } }, t0)
  expect(live.transient?.activity).toBe("Switching")

  live = step(live, { type: "context.assembled", data: { retrievedCount: 3, maskedCount: 1 } }, t0 + 100)
  expect(live.transient?.activity).toBe("Absorbing")

  live = step(live, { type: "context.compacted", data: { capsuleID: "cap_1", restoredRequirements: 4 } }, t0 + 200)
  expect(live.compaction?.phase).toBe("committed")
  expect(live.compaction?.validated).toBe(true)

  live = step(live, { type: "context.transferred", data: { unloadedSkills: ["financial-modeling"] } }, t0 + 300)
  expect(live.transient?.activity).toBe("Switching")

  live = step(live, { type: "context.conflict", data: { conflictCount: 1 } }, t0 + 400)
  expect(live.transient?.activity).toBe("Repairing")

  const overlay = buildContextOverlay(sampleWhyView, sampleContextDiag)
  expect(overlay?.modeLabel).toBe("Mode 4 · Quality First")
  expect(overlay?.checkpointID).toBe("cap_demo_01")
  expect(overlay?.tokensUsed).toBe(18_420)
  expect(overlay?.conflictsCount).toBe(1)

  const doctorChecks = await fetchDoctorChecks({
    config: { get: async () => [] } as never,
    model: { list: async () => ({ data: [] }) } as never,
    mcp: { list: async () => ({ data: [] }) } as never,
    skill: { list: async () => ({ data: [] }) } as never,
    plugin: { list: async () => ({ data: [] }) } as never,
    experimental: {
      orchestration: {
        context: async () => ({ data: sampleContextDiag }),
      },
    },
  })
  const ctxCheck = doctorChecks.find((c) => c.id === "context-intelligence")
  expect(ctxCheck?.status).toBe("warn") // 1 conflict
  expect(ctxCheck?.detail).toContain("18,420 / 128,000 tokens")
})
