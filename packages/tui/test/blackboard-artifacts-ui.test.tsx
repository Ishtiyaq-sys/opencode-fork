import { expect, test } from "bun:test"
import type {
  OrchestrationArtifactListResponse,
  OrchestrationBlackboardListResponse,
} from "@opencode/client"
import { fresh, pose, step, toolPose } from "../src/companion/activity"
import { buildArtifactDependencyGraph } from "../src/companion/nexus"
import { fetchDoctorChecks } from "../src/util/doctor"
import { createAppFixture } from "./fixture/app"
import { json } from "./fixture/tui-client"

const SAMPLE_RUN_ID = "orn_000000000001test"
const SAMPLE_SHA_1 = "1".repeat(64)
const SAMPLE_SHA_2 = "2".repeat(64)
const SAMPLE_SHA_3 = "3".repeat(64)

const sampleBlackboardResponse: { data: OrchestrationBlackboardListResponse } = {
  data: {
    items: [
      {
        id: "blk_0001",
        runID: SAMPLE_RUN_ID,
        projectID: "proj_1",
        authorNodeID: "researcher",
        kind: "fact",
        scope: "research",
        key: "annual-revenue",
        summary: "Annual revenue: ₹50,00,000",
        value: { revenueInr: 5000000 },
        confidence: 1,
        status: "verified",
        verified: true,
        evidenceID: "evd_0001",
        artifactRef: `artifact://art_data@${SAMPLE_SHA_1}`,
        revision: 2,
        previousRevision: 1,
        observedAt: 1700000000000,
        handoffToNodeID: "finance",
        handle: `blackboard://${SAMPLE_RUN_ID}/blk_0001`,
        scopedHandle: "blackboard://research/annual-revenue",
        timeCreated: 1700000000000,
        timeUpdated: 1700000001000,
      },
      {
        id: "blk_0002",
        runID: SAMPLE_RUN_ID,
        projectID: "proj_1",
        authorNodeID: "finance",
        kind: "assumption",
        scope: "finance",
        key: "growth-rate",
        summary: "Expected growth rate: 12%",
        value: { growthPct: 12 },
        confidence: 0.7,
        status: "unverified",
        verified: false,
        revision: 1,
        observedAt: 1700000000000,
        handle: `blackboard://${SAMPLE_RUN_ID}/blk_0002`,
        scopedHandle: "blackboard://finance/growth-rate",
        timeCreated: 1700000000500,
        timeUpdated: 1700000000500,
      },
      {
        id: "blk_0003",
        runID: SAMPLE_RUN_ID,
        projectID: "proj_1",
        authorNodeID: "analyst",
        kind: "finding",
        scope: "research",
        key: "opex-change",
        summary: "Operating expenses increased 8%",
        value: { opexDeltaPct: 8 },
        confidence: 0.85,
        status: "disputed",
        verified: false,
        contradictsID: "blk_0001",
        revision: 1,
        observedAt: 1700000000000,
        handle: `blackboard://${SAMPLE_RUN_ID}/blk_0003`,
        scopedHandle: "blackboard://research/opex-change",
        timeCreated: 1700000000700,
        timeUpdated: 1700000000700,
      },
      {
        id: "blk_0004",
        runID: SAMPLE_RUN_ID,
        projectID: "proj_1",
        authorNodeID: "executive",
        kind: "decision",
        scope: "executive",
        key: "forecast-mode",
        summary: "Use conservative forecast",
        value: { forecast: "conservative" },
        confidence: 0.9,
        status: "unverified",
        verified: false,
        revision: 2,
        observedAt: 1700000000000,
        handle: `blackboard://${SAMPLE_RUN_ID}/blk_0004`,
        scopedHandle: "blackboard://executive/forecast-mode",
        timeCreated: 1700000000900,
        timeUpdated: 1700000000900,
      },
    ],
    total: 4,
    counts: { fact: 1, assumption: 1, finding: 1, decision: 1, artifact_ref: 0, contradictions: 1 },
  },
}

const sampleArtifactsResponse: { data: OrchestrationArtifactListResponse } = {
  data: {
    items: [
      {
        id: "art_data",
        logicalKey: "market-data",
        runID: SAMPLE_RUN_ID,
        projectID: "proj_1",
        nodeID: "researcher",
        kind: "csv",
        path: "market-data.csv",
        uri: `artifact://art_data@${SAMPLE_SHA_1}`,
        versionedUri: "artifact://market-data/v3",
        sizeBytes: 512,
        sha256: SAMPLE_SHA_1,
        version: 3,
        canonical: true,
        ephemeral: false,
        owner: { nodeID: "researcher" },
        dependencies: [],
        lifecycle: "verified",
        statusDetail: "verified",
        valid: true,
        regenerationRequested: false,
        evidenceIDs: ["evd_0001"],
        provenance: { source: "specialist", actor: "researcher" },
        timeCreated: 1700000000000,
        timeUpdated: 1700000001000,
      },
      {
        id: "art_model",
        logicalKey: "financial-model",
        runID: SAMPLE_RUN_ID,
        projectID: "proj_1",
        nodeID: "finance",
        kind: "xlsx",
        path: "financial-model.xlsx",
        uri: `artifact://art_model@${SAMPLE_SHA_2}`,
        versionedUri: "artifact://financial-model/v2",
        sizeBytes: 2048,
        sha256: SAMPLE_SHA_2,
        version: 2,
        canonical: false,
        ephemeral: false,
        owner: { nodeID: "finance" },
        dependencies: [{ artifactID: "art_data", relation: "derived_from" }],
        lifecycle: "invalidated",
        statusDetail: "outdated",
        valid: false,
        invalidationReason: "Upstream artifact \"market-data\" updated to v3",
        invalidatedByArtifactID: "art_data",
        regenerationRequested: true,
        provenance: { source: "specialist", actor: "finance" },
        timeCreated: 1700000000200,
        timeUpdated: 1700000001200,
      },
      {
        id: "art_slides",
        logicalKey: "presentation",
        runID: SAMPLE_RUN_ID,
        projectID: "proj_1",
        nodeID: "designer",
        kind: "pptx",
        path: "presentation.pptx",
        uri: `artifact://art_slides@${SAMPLE_SHA_3}`,
        versionedUri: "artifact://presentation/v2",
        sizeBytes: 4096,
        sha256: SAMPLE_SHA_3,
        version: 2,
        canonical: false,
        ephemeral: false,
        owner: { nodeID: "designer" },
        dependencies: [{ artifactID: "art_model", relation: "derived_from" }],
        lifecycle: "invalidated",
        statusDetail: "outdated",
        valid: false,
        invalidationReason: "Upstream artifact \"market-data\" updated to v3",
        invalidatedByArtifactID: "art_data",
        regenerationRequested: true,
        provenance: { source: "specialist", actor: "designer" },
        timeCreated: 1700000000300,
        timeUpdated: 1700000001300,
      },
    ],
    total: 3,
    counts: { verified: 1, outdated: 2, invalid: 0, unavailable: 0, generated: 0, canonical: 1 },
  },
}

test("Ethereal companion activity maps blackboard & artifact tools and live events to real poses", () => {
  expect(toolPose("blackboard_write")).toBe("Absorbing")
  expect(toolPose("blackboard_read")).toBe("Absorbing")
  expect(toolPose("context_fetch")).toBe("Research")
  expect(toolPose("artifact_register")).toBe("Working")

  const baseSnapshot: Parameters<typeof pose>[0] = {
    sessionID: "ses_1",
    revision: 1,
    updated: 1,
    status: "busy",
    activity: { steps: 1 },
    children: [],
    progress: { open: 0, satisfied: 0, waived: 0, parts: [] },
    context: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: { usd: 0 },
    asks: [],
  }

  const written = step(fresh(), { type: "blackboard.written", data: { sessionID: "ses_1" } }, 1000)
  expect(pose(baseSnapshot, written, 1500).activity).toBe("Absorbing")

  const registered = step(fresh(), { type: "artifact.registered", data: { sessionID: "ses_1" } }, 1000)
  expect(pose(baseSnapshot, registered, 1500).activity).toBe("Merging")

  const invalidated = step(fresh(), { type: "artifact.invalidated", data: { sessionID: "ses_1" } }, 1000)
  expect(pose(baseSnapshot, invalidated, 1500).activity).toBe("Repairing")
})

test("buildArtifactDependencyGraph computes topological tiers, upstream/downstream maps, and handoffs", () => {
  const graph = buildArtifactDependencyGraph(sampleArtifactsResponse.data.items, sampleBlackboardResponse.data.items)
  expect(graph.tiers).toHaveLength(3)
  expect(graph.tiers[0]?.map((n) => n.id)).toEqual(["art_data"])
  expect(graph.tiers[1]?.map((n) => n.id)).toEqual(["art_model"])
  expect(graph.tiers[2]?.map((n) => n.id)).toEqual(["art_slides"])
  expect([...(graph.downstream.get("art_data") ?? [])]).toEqual(["art_model", "art_slides"])
  expect([...(graph.upstream.get("art_slides") ?? [])]).toEqual(["art_model", "art_data"])
  expect(graph.handoffs).toHaveLength(1)
  expect(graph.handoffs[0]?.toNodeID).toBe("finance")
})

test("fetchDoctorChecks includes blackboard & artifact registry integrity diagnostics", async () => {
  const client = {
    config: { get: async () => [] },
    model: { list: async () => ({ data: [] }) },
    mcp: { list: async () => ({ data: [] }) },
    skill: { list: async () => ({ data: [] }) },
    plugin: { list: async () => ({ data: [] }) },
    experimental: {
      orchestration: {
        diagnostics: async () => ({
          data: {
            healthy: false,
            blackboardEntries: 4,
            artifacts: 3,
            checksumFailures: 1,
            brokenReferences: 0,
            staleArtifacts: 2,
            contradictions: 1,
          },
        }),
      },
    },
  } as unknown as Parameters<typeof fetchDoctorChecks>[0]
  const checks = await fetchDoctorChecks(client)

  const byId = Object.fromEntries(checks.map((c) => [c.id, c]))
  expect(byId["blackboard-registry"]?.status).toBe("warn")
  // A file edited since an agent made it is no fault of the harness.
  expect(byId["artifact-integrity"]?.status).toBe("ok")
  expect(byId["artifact-integrity"]?.detail).toContain("1 edited since")
})

test("/blackboard, /artifacts, /nexus Artifacts view, and /companion buttons render live data and support keyboard navigation", async () => {
  let verifyCalls = 0
  let regenCalls = 0
  await using setup = await createAppFixture({
    width: 110,
    height: 34,
    config: { animations: false },
    fetch: (url, init) => {
      if (url.pathname === "/api/experimental/orchestration/blackboard") {
        const kind = url.searchParams.get("kind")
        if (kind) {
          const filtered = sampleBlackboardResponse.data.items.filter((item) => item.kind === kind)
          return json({ data: { ...sampleBlackboardResponse.data, items: filtered, total: filtered.length } })
        }
        return json(sampleBlackboardResponse)
      }
      if (url.pathname === "/api/experimental/orchestration/blackboard/history") {
        return json({ data: [sampleBlackboardResponse.data.items[0]] })
      }
      if (url.pathname === "/api/experimental/orchestration/artifacts") {
        return json(sampleArtifactsResponse)
      }
      if (url.pathname === "/api/experimental/orchestration/artifact/art_model/verify" && init?.method === "POST") {
        verifyCalls += 1
        return json({
          data: {
            ok: false,
            status: "checksum_mismatch",
            artifactID: "art_model",
            expectedSha256: SAMPLE_SHA_2,
            actualSha256: "9".repeat(64),
            invalidatedDownstream: ["art_slides"],
          },
        })
      }
      if (url.pathname === "/api/experimental/orchestration/artifact/art_model/regenerate" && init?.method === "POST") {
        regenCalls += 1
        return json({
          data: {
            artifactID: "art_model",
            requested: true,
            affectedArtifactIDs: ["art_model", "art_slides"],
            reason: "Regeneration requested",
          },
        })
      }
      if (url.pathname === "/api/experimental/orchestration/artifact/art_data/preview") {
        return json({
          data: {
            handle: "artifact://market-data/v3",
            artifact: sampleArtifactsResponse.data.items[0],
            checksumValid: true,
            outdated: false,
            truncated: false,
            binary: false,
            totalBytes: 512,
            totalLines: 2,
            content: "company,revenue_lakh\nAcme,50",
            untrustedDataNotice: "UNTRUSTED ARTIFACT DATA",
          },
        })
      }
      if (url.pathname === "/api/experimental/orchestration/artifact/art_data/lineage") {
        return json({
          data: {
            artifact: sampleArtifactsResponse.data.items[0],
            upstream: [],
            directDownstream: [sampleArtifactsResponse.data.items[1]],
            transitiveDownstream: [sampleArtifactsResponse.data.items[1], sampleArtifactsResponse.data.items[2]],
            versions: [sampleArtifactsResponse.data.items[0]],
          },
        })
      }
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))

  // 1. Open /blackboard from Home
  await setup.mockInput.typeText("/blackboard")
  await setup.waitForFrame((frame) => frame.includes("/blackboard"))
  setup.mockInput.pressEnter()

  const bbFrame = await setup.waitForFrame(
    (frame) =>
      frame.includes("◆ BLACKBOARD") &&
      frame.includes("Annual revenue") &&
      frame.includes("Expected growth rate: 12%") &&
      frame.includes("Use conservative forecast"),
  )
  expect(bbFrame).toContain("Live")
  expect(bbFrame).toContain("Figure")
  expect(bbFrame).toContain("Assumption")

  // Cycle Tab filter to Facts
  setup.mockInput.pressTab()
  const factsOnly = await setup.waitForFrame(
    (frame) => frame.includes("Annual revenue") && !frame.includes("Expected growth rate: 12%"),
  )
  expect(factsOnly).toContain("Figure")

  // Inspect entry with Enter
  setup.mockInput.pressEnter()
  const inspectFrame = await setup.waitForFrame((frame) => frame.includes("evd_0001") && frame.includes("5000000"))
  expect(inspectFrame).toContain("blackboard://")

  // Esc closes inspector, second Esc returns to Home
  setup.mockInput.pressEscape()
  await setup.waitForFrame((frame) => frame.includes("◆ BLACKBOARD") && !frame.includes("5000000"))
  setup.mockInput.pressEscape()
  await setup.waitForFrame((frame) => frame.includes("commands") && !frame.includes("◆ BLACKBOARD"))

  // 2. Open /artifacts from Home
  await setup.mockInput.typeText("/artifacts")
  await setup.waitForFrame((frame) => frame.includes("/artifacts"))
  setup.mockInput.pressEnter()

  const artFrame = await setup.waitForFrame(
    (frame) =>
      frame.includes("ARTIFACT EXPLORER") &&
      frame.includes("market-data.csv") &&
      frame.includes("financial-model.xlsx") &&
      frame.includes("2 out of date"),
  )
  expect(artFrame).toContain("Checked")
  expect(artFrame).toContain("Out of date")

  // Move selection down to financial-model.xlsx -> verify outdated callout & trigger verify + regenerate
  setup.mockInput.pressArrow("down")
  await setup.waitForFrame((frame) => frame.includes("financial-model.xlsx requires regeneration"))
  setup.mockInput.pressKey("v")
  await setup.waitForFrame(() => verifyCalls === 1)
  setup.mockInput.pressKey("r")
  await setup.waitForFrame(() => regenCalls === 1)

  // Press 'd' to jump into Nexus Artifact Dependency Graph
  setup.mockInput.pressKey("d")
  const nexusGraph = await setup.waitForFrame(
    (frame) => frame.includes("Nexus · Artifacts") && frame.includes("market-data.csv") && frame.includes("presentation.pptx"),
  )
  expect(nexusGraph).toContain("financial-model.xlsx")

  setup.mockInput.pressEscape()
  await setup.waitForFrame((frame) => frame.includes("commands") && !frame.includes("Nexus ·"))

  // 3. Open /companion and confirm Blackboard, Artifacts, and Dep Graph buttons exist
  await setup.mockInput.typeText("/companion")
  await setup.waitForFrame((frame) => frame.includes("/companion"))
  setup.mockInput.pressEnter()

  const compFrame = await setup.waitForFrame(
    (frame) => frame.includes("Blackboard") && frame.includes("Artifacts") && frame.includes("Dep Graph"),
  )
  expect(compFrame).toContain("Bot")
  expect(compFrame).toContain("Stats")
  expect(compFrame).toContain("/blackboard shared notes")
}, 20_000)
