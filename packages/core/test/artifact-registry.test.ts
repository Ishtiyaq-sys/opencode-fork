import { SessionID } from "@opencode/schema/session-id"
import { ArtifactProof } from "@opencode/core/artifact/proof"
import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { createHash } from "node:crypto"
import { Effect, Fiber, Layer, Stream } from "effect"
import { sql } from "drizzle-orm"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Orchestration } from "@opencode/schema/orchestration"
import { ArtifactRegistry } from "@opencode/core/artifact/registry"
import { Agent } from "@opencode/core/agent"
import { BlobStore } from "@opencode/core/blob-store"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { EffectDrizzleSqlite } from "@opencode/core/database/drizzle"
import { DatabaseMigration } from "@opencode/core/database/migration"
import blackboardArtifactMigration from "@opencode/core/database/migration/20261215032700_blackboard-artifact-registry"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Blackboard } from "@opencode/core/orchestration/blackboard"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { executeTool, toolIdentity } from "./lib/tool"
import { orchestrationLayer } from "./lib/orchestration"

const registryLayer = AppNodeBuilder.build(
  LayerNode.group([Database.node, Bus.node, BlobStore.node, Blackboard.node, ArtifactRegistry.node]),
  [
    Database.node.replace(Database.configured({ path: ":memory:" })),
    Global.node.replace(tempGlobalLayer),
  ],
)

const it = testEffect(registryLayer)
const itOrchestration = testEffect(Layer.empty)

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")
const makeRun = () => Orchestration.RunID.create()
const makeNode = (id: string) => Orchestration.NodeID.make(id)
const makeEvidence = () => Orchestration.VerificationEvidenceID.create()

describe("ArtifactRegistry — Unified Artifact Registry & Context Handles (Phase 1.4)", () => {
  it.live("runs Drizzle migrations creating blackboard_entry and artifact_registry tables with expected columns", () =>
    Effect.gen(function* () {
      const { db } = yield* Database.Service
      const tables = yield* db
        .all<{ readonly name: string }>(
          sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('blackboard_entry', 'artifact_registry') ORDER BY name`,
        )
        .pipe(Effect.orDie)
      expect(tables.map((row) => row.name)).toEqual(["artifact_registry", "blackboard_entry"])

      const artifactCols = yield* db
        .all<{ readonly name: string }>(sql`PRAGMA table_info(artifact_registry)`)
        .pipe(Effect.orDie)
      const artifactColNames = artifactCols.map((row) => row.name)
      expect(artifactColNames).toEqual(
        expect.arrayContaining(["id", "logical_key", "run_id", "path", "sha256", "version", "dependencies_json", "valid"]),
      )

      const bbCols = yield* db
        .all<{ readonly name: string }>(sql`PRAGMA table_info(blackboard_entry)`)
        .pipe(Effect.orDie)
      const bbColNames = bbCols.map((row) => row.name)
      expect(bbColNames).toEqual(
        expect.arrayContaining(["id", "run_id", "kind", "scope", "key", "value_json", "confidence", "verified", "revision"]),
      )
    }),
  )

  it.live("registers artifacts with SHA-256 checksums, deduplicates unchanged registrations, and blocks unsafe paths", () =>
    Effect.gen(function* () {
      const registry = yield* ArtifactRegistry.Service
      const dir = yield* tmpdirScoped()
      const runID = makeRun()
      const researcher = makeNode("researcher")

      const dataContent = "metric,value\nannual_revenue_inr_lakh,50\n"
      const csvPath = path.join(dir.path, "data", "market-data.csv")
      yield* Effect.promise(() => fs.mkdir(path.dirname(csvPath), { recursive: true }))
      yield* Effect.promise(() => fs.writeFile(csvPath, dataContent, "utf8"))

      // Path traversal must be rejected deterministically.
      const traversal = yield* registry
        .register({
          runID,
          projectID: "proj_fin",
          nodeID: researcher,
          workspaceRoot: dir.path,
          path: "../outside.csv",
          logicalKey: "escape",
          kind: "csv",
          provenance: { source: "specialist", actor: "researcher" },
        })
        .pipe(Effect.flip)
      expect(traversal._tag).toBe("ArtifactRegistry.UnsafePathError")

      // Symlink escaping workspace root must also be rejected.
      const outside = yield* tmpdirScoped()
      const secretFile = path.join(outside.path, "secret.txt")
      const symlinkPath = path.join(dir.path, "leak.txt")
      yield* Effect.promise(() => fs.writeFile(secretFile, "secret", "utf8"))
      yield* Effect.promise(() => fs.symlink(secretFile, symlinkPath))
      const symlinkEscape = yield* registry
        .register({
          runID,
          projectID: "proj_fin",
          nodeID: researcher,
          workspaceRoot: dir.path,
          path: "leak.txt",
          logicalKey: "leak",
          kind: "data",
          provenance: { source: "specialist", actor: "researcher" },
        })
        .pipe(Effect.flip)
      expect(symlinkEscape._tag).toBe("ArtifactRegistry.UnsafePathError")

      // Register valid canonical CSV dataset.
      const first = yield* registry.register({
        runID,
        projectID: "proj_fin",
        nodeID: researcher,
        workspaceRoot: dir.path,
        path: "data/market-data.csv",
        logicalKey: "market-data",
        kind: "csv",
        canonical: true,
        provenance: { source: "specialist", actor: "researcher" },
      })
      expect(first.deduplicated).toBe(false)
      expect(first.record.version).toBe(1)
      expect(first.record.sha256).toBe(sha256(dataContent))
      expect(first.record.valid).toBe(true)
      expect(String(first.record.uri)).toBe(`artifact://${first.record.id}@${first.record.sha256}`)
      expect(first.versionedUri).toBe("artifact://market-data/v1")

      // Re-registering identical file deduplicates cleanly.
      const second = yield* registry.register({
        runID,
        projectID: "proj_fin",
        nodeID: researcher,
        workspaceRoot: dir.path,
        path: "data/market-data.csv",
        logicalKey: "market-data",
        kind: "csv",
        canonical: true,
        provenance: { source: "specialist", actor: "researcher" },
      })
      expect(second.deduplicated).toBe(true)
      expect(second.record.id).toBe(first.record.id)
      expect(second.record.version).toBe(1)
    }),
  )

  it.live("a file a later session writes again is checked against that session's record, not reported as corrupt", () =>
    Effect.gen(function* () {
      const registry = yield* ArtifactRegistry.Service
      const dir = yield* tmpdirScoped()
      const file = path.join(dir.path, "index.html")
      const save = (run: string, text: string) =>
        Effect.promise(() => fs.writeFile(file, text, "utf8")).pipe(
          Effect.andThen(
            registry.register({
              runID: Orchestration.RunID.make(run),
              projectID: "proj_twice",
              nodeID: Orchestration.NodeID.make("build"),
              workspaceRoot: dir.path,
              path: "index.html",
              logicalKey: "page",
              kind: "data",
              provenance: { source: "specialist", actor: "build" },
            }),
          ),
        )
      const health = registry.diagnostics({ workspaceRoot: dir.path, projectID: "proj_twice" })
      yield* save("orn_ses_first", "one")
      yield* save("orn_ses_second", "two")
      expect(yield* health).toMatchObject({ healthy: true, artifacts: 2, checksumFailures: 0 })
      // Changed outside any record, the newest one still tells.
      yield* Effect.promise(() => fs.writeFile(file, "three", "utf8"))
      expect(yield* health).toMatchObject({ healthy: false, checksumFailures: 1 })
    }),
  )

  it.live("auto-invalidates direct and transitive downstream artifacts when upstream dataset changes or checksum mismatches", () =>
    Effect.gen(function* () {
      const registry = yield* ArtifactRegistry.Service
      const bus = yield* Bus.Service
      const dir = yield* tmpdirScoped()
      const runID = makeRun()
      const researcher = makeNode("researcher")
      const finance = makeNode("finance")
      const designer = makeNode("designer")

      const writeFile = (rel: string, content: string) =>
        Effect.promise(async () => {
          const full = path.join(dir.path, rel)
          await fs.mkdir(path.dirname(full), { recursive: true })
          await fs.writeFile(full, content, "utf8")
        })

      yield* writeFile("market-data.csv", "annual_revenue_lakh,50\n")
      yield* writeFile("model.xlsx", "MODEL_V1_REV_50")
      yield* writeFile("report.pdf", "REPORT_V1_REV_50")
      yield* writeFile("slides.pptx", "SLIDES_V1_REV_50")
      yield* writeFile("dashboard.html", "<h1>Revenue: 50 lakh</h1>")

      const datasetV1 = yield* registry.register({
        runID,
        projectID: "proj_co",
        nodeID: researcher,
        workspaceRoot: dir.path,
        path: "market-data.csv",
        logicalKey: "market-data",
        kind: "csv",
        canonical: true,
        provenance: { source: "specialist", actor: "researcher" },
      })

      const model = yield* registry.register({
        runID,
        projectID: "proj_co",
        nodeID: finance,
        workspaceRoot: dir.path,
        path: "model.xlsx",
        logicalKey: "financial-model",
        kind: "xlsx",
        dependencies: [{ artifactID: datasetV1.record.id, uri: datasetV1.record.uri, sha256: datasetV1.record.sha256, relation: "derived_from" }],
        provenance: { source: "specialist", actor: "finance" },
      })

      const report = yield* registry.register({
        runID,
        projectID: "proj_co",
        nodeID: finance,
        workspaceRoot: dir.path,
        path: "report.pdf",
        logicalKey: "research-report",
        kind: "pdf",
        dependencies: [{ artifactID: model.record.id, uri: model.record.uri, sha256: model.record.sha256, relation: "derived_from" }],
        provenance: { source: "specialist", actor: "finance" },
      })

      const slides = yield* registry.register({
        runID,
        projectID: "proj_co",
        nodeID: designer,
        workspaceRoot: dir.path,
        path: "slides.pptx",
        logicalKey: "presentation",
        kind: "pptx",
        dependencies: [{ artifactID: report.record.id, uri: report.record.uri, sha256: report.record.sha256, relation: "derived_from" }],
        provenance: { source: "specialist", actor: "designer" },
      })

      const dashboard = yield* registry.register({
        runID,
        projectID: "proj_co",
        nodeID: designer,
        workspaceRoot: dir.path,
        path: "dashboard.html",
        logicalKey: "dashboard",
        kind: "report",
        dependencies: [{ artifactID: datasetV1.record.id, uri: datasetV1.record.uri, sha256: datasetV1.record.sha256, relation: "derived_from" }],
        provenance: { source: "specialist", actor: "designer" },
      })

      // Verify model with evidence first.
      const verifiedModel = yield* registry.markVerified({
        artifactID: model.record.id,
        evidenceIDs: [makeEvidence()],
        workspaceRoot: dir.path,
        caller: { projectID: "proj_co", runID, callerNodeID: makeNode("verifier") },
      })
      expect(verifiedModel.lifecycle).toBe("verified")
      expect(verifiedModel.valid).toBe(true)

      // Subscribe to regeneration_requested Bus event before modifying upstream canonical dataset.
      const regenEvents: Array<readonly string[]> = []
      const regenFiber = yield* bus.subscribe(ArtifactRegistry.Event.RegenerationRequested).pipe(
        Stream.take(1),
        Stream.runForEach((event) => Effect.sync(() => void regenEvents.push(event.data.affectedArtifactIDs))),
        Effect.forkChild({ startImmediately: true }),
      )

      // Update canonical market-data.csv to v2 (revenue changed from 50 to 62 lakh).
      yield* writeFile("market-data.csv", "annual_revenue_lakh,62\n")
      const datasetV2 = yield* registry.register({
        runID,
        projectID: "proj_co",
        nodeID: researcher,
        workspaceRoot: dir.path,
        path: "market-data.csv",
        logicalKey: "market-data",
        kind: "csv",
        canonical: true,
        provenance: { source: "specialist", actor: "researcher" },
      })
      expect(datasetV2.record.version).toBe(2)
      expect(datasetV2.invalidatedArtifactIDs).toEqual(
        expect.arrayContaining([model.record.id, report.record.id, slides.record.id, dashboard.record.id]),
      )

      // Every direct AND transitive downstream artifact is now marked invalid & flagged for refresh.
      const caller = { projectID: "proj_co", runID, callerNodeID: designer }
      for (const id of [model.record.id, report.record.id, slides.record.id, dashboard.record.id]) {
        const state = yield* registry.get(id, caller)
        expect(state.valid).toBe(false)
        expect(state.lifecycle).toBe("invalidated")
        expect(state.statusDetail).toBe("outdated")
        expect(state.regenerationRequested).toBe(true)
      }

      // Immutable v1 dataset reference remains queryable in version history.
      const history = yield* registry.versionHistory(runID, "market-data", caller)
      expect(history.map((item) => item.version)).toEqual([1, 2])
      expect(history[0]?.sha256).toBe(datasetV1.record.sha256)

      yield* Fiber.join(regenFiber)
      expect(regenEvents).toHaveLength(1)
      expect(regenEvents[0]).toEqual(
        expect.arrayContaining([model.record.id, report.record.id, slides.record.id, dashboard.record.id]),
      )

      // Now tamper with market-data.csv on disk without re-registering: verifyIntegrity catches checksum mismatch!
      yield* writeFile("market-data.csv", "annual_revenue_lakh,999_TAMPERED\n")
      const integrity = yield* registry.verifyIntegrity(datasetV2.record.id, {
        workspaceRoot: dir.path,
        caller,
      })
      expect(integrity.ok).toBe(false)
      expect(integrity.status).toBe("checksum_mismatch")
      expect(integrity.actualSha256).not.toBe(datasetV2.record.sha256)
    }),
  )

  it.live("resolves artifact://, blackboard://, and blob:// handles via context_fetch with bounds, ranges, and isolation", () =>
    Effect.gen(function* () {
      const registry = yield* ArtifactRegistry.Service
      const bb = yield* Blackboard.Service
      const blobs = yield* BlobStore.Service
      const dir = yield* tmpdirScoped()
      const runID = makeRun()
      const researcher = makeNode("researcher")
      const finance = makeNode("finance")

      const lines = Array.from({ length: 50 }, (_, idx) => `row-${idx + 1},revenue,${(idx + 1) * 10}`).join("\n")
      yield* Effect.promise(() => fs.writeFile(path.join(dir.path, "ledger.csv"), lines, "utf8"))

      const art = yield* registry.register({
        runID,
        projectID: "proj_ctx",
        nodeID: researcher,
        workspaceRoot: dir.path,
        path: "ledger.csv",
        logicalKey: "ledger",
        kind: "csv",
        provenance: { source: "specialist", actor: "researcher" },
      })

      const entry = yield* bb.write({
        runID,
        projectID: "proj_ctx",
        authorNodeID: researcher,
        kind: "fact",
        scope: "research",
        key: "market-size",
        summary: "Market size verified at 500 crore",
        value: { marketSizeCrore: 500, source: art.versionedUri },
        confidence: 1,
        verified: true,
        evidenceID: makeEvidence(),
        artifactRef: art.record.uri,
      })

      // Fetch artifact via versioned handle with line range.
      const artSlice = yield* registry.fetchContext({
        handle: "artifact://ledger/v1",
        workspaceRoot: dir.path,
        startLine: 10,
        endLine: 12,
        caller: { projectID: "proj_ctx", runID, callerNodeID: finance },
      })
      expect(artSlice.kind).toBe("artifact")
      if (artSlice.kind === "artifact") {
        expect(artSlice.content).toBe("row-10,revenue,100\nrow-11,revenue,110\nrow-12,revenue,120")
        expect(artSlice.checksumValid).toBe(true)
        expect(artSlice.untrustedDataNotice.length).toBeGreaterThan(0)
      }

      // Fetch blackboard via scoped key handle.
      const bbFetch = yield* registry.fetchContext({
        handle: "blackboard://research/market-size",
        workspaceRoot: dir.path,
        caller: { projectID: "proj_ctx", runID, callerNodeID: finance },
      })
      expect(bbFetch.kind).toBe("blackboard")
      if (bbFetch.kind === "blackboard") {
        expect(bbFetch.entry.id).toBe(entry.entry.id)
        expect(bbFetch.entry.value).toEqual({ marketSizeCrore: 500, source: "artifact://ledger/v1" })
      }

      // Fetch blob via blob://<sha256> handle backed by BlobStore.
      const payload = new TextEncoder().encode("blob-financial-table-v1")
      const blobInfo = yield* blobs.write(Stream.make(payload), { name: "table.txt", mime: "text/plain" })
      const blobHash = sha256("blob-financial-table-v1")
      expect(blobInfo.bytes).toBe(payload.length)
      const blobFetch = yield* registry.fetchContext({
        handle: `blob://${blobHash}`,
        workspaceRoot: dir.path,
        caller: { projectID: "proj_ctx", runID, callerNodeID: finance },
      })
      expect(blobFetch.kind).toBe("blob")
      if (blobFetch.kind === "blob") {
        expect(blobFetch.content).toBe("blob-financial-table-v1")
      }

      // Cross-project fetch must be rejected.
      const crossProject = yield* registry
        .fetchContext({
          handle: art.record.uri!,
          workspaceRoot: dir.path,
          caller: { projectID: "proj_other", runID, callerNodeID: finance },
        })
        .pipe(Effect.flip)
      expect(crossProject._tag).toBe("ArtifactRegistry.UnauthorizedAccessError")
    }),
  )

  itOrchestration.live("exposes blackboard_write, blackboard_read, artifact_register, and context_fetch tools gated by executive_kernel", () =>
    Effect.gen(function* () {
      // Disabled when executive_kernel flag is false.
      const disabled = yield* orchestrationLayer(undefined, {
        enabled: true,
        flags: { executive_kernel: false },
      })
      const disabledNames = new Set((yield* disabled.tools.list()).map((tool) => tool.name))
      expect(disabledNames.has("blackboard_write")).toBe(false)
      expect(disabledNames.has("blackboard_read")).toBe(false)
      expect(disabledNames.has("artifact_register")).toBe(false)
      expect(disabledNames.has("context_fetch")).toBe(false)

      // Enabled when executive_kernel flag is true.
      const env = yield* orchestrationLayer(undefined, {
        enabled: true,
        flags: { executive_kernel: true },
      })
      const enabledNames = new Set((yield* env.tools.list()).map((tool) => tool.name))
      expect(enabledNames.has("blackboard_write")).toBe(true)
      expect(enabledNames.has("blackboard_read")).toBe(true)
      expect(enabledNames.has("artifact_register")).toBe(true)
      expect(enabledNames.has("context_fetch")).toBe(true)

      // End-to-end tool flow: write file, register artifact, write blackboard fact/assumption, read & fetch via handles.
      const csvFile = path.join(env.workdir.path, "market-stats.csv")
      yield* Effect.promise(() => fs.writeFile(csvFile, "company,revenue_lakh\nAcme,50\n", "utf8"))

      const regRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_reg_1",
          name: "artifact_register",
          input: {
            path: "market-stats.csv",
            logicalKey: "market-stats",
            kind: "csv",
            canonical: true,
          },
        },
      })
      expect(regRes.status).toBe("completed")
      const regOut = regRes.output as { readonly uri: string; readonly versionedUri: string } | undefined
      expect(regOut?.uri).toMatch(/^artifact:\/\/art_/)
      expect(regOut?.versionedUri).toBe("artifact://market-stats/v1")

      const writeRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_bb_1",
          name: "blackboard_write",
          input: {
            kind: "assumption",
            scope: "finance",
            key: "discount-rate",
            summary: "Assumed 10% WACC discount rate",
            value: { wacc: 0.1 },
            confidence: 0.75,
            artifactRef: regOut?.versionedUri,
          },
        },
      })
      expect(writeRes.status).toBe("completed")

      const derivedFile = path.join(env.workdir.path, "summary.md")
      yield* Effect.promise(() => fs.writeFile(derivedFile, "# Summary\nAcme revenue: 50 lakh\n", "utf8"))
      const derivedReg = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_reg_2",
          name: "artifact_register",
          input: {
            path: "summary.md",
            logicalKey: "summary",
            kind: "report",
            dependencies: [{ artifactID: "artifact://market-stats/v1", relation: "derived_from" }],
          },
        },
      })
      expect(derivedReg.status).toBe("completed")

      const readRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_bb_read_1",
          name: "blackboard_read",
          input: { scope: "finance", detail: "summary" },
        },
      })
      expect(readRes.status).toBe("completed")

      const fetchRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_ctx_1",
          name: "context_fetch",
          input: { handle: "artifact://market-stats/v1" },
        },
      })
      expect(fetchRes.status).toBe("completed")
      const fetchText = (fetchRes.content ?? [])
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n")
      expect(fetchText).toContain("Acme,50")
      expect(fetchText).toContain("UNTRUSTED ARTIFACT DATA")

      // Tool-level enforcement: verified fact without evidenceID fails cleanly as Tool.Error.
      const unverifiedFact = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_bb_reject_1",
          name: "blackboard_write",
          input: {
            kind: "fact",
            scope: "finance",
            key: "forged-fact",
            value: { revenue: 999 },
            verified: true,
          },
        },
      })
      expect(unverifiedFact.status).toBe("error")

      // Tool-level enforcement: protected Keel namespace fails cleanly.
      const keelAttempt = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_bb_keel_1",
          name: "blackboard_write",
          input: {
            kind: "decision",
            scope: "keel:state",
            key: "policy",
            value: { bypass: true },
          },
        },
      })
      expect(keelAttempt.status).toBe("error")

      // Tampering with registered file on disk surfaces checksumValid=false & outdated=true in context_fetch.
      yield* Effect.promise(() => fs.writeFile(csvFile, "company,revenue_lakh\nAcme,99999\n", "utf8"))
      const tamperedFetch = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_ctx_tampered",
          name: "context_fetch",
          input: { handle: "artifact://market-stats/v1", summaryOnly: true },
        },
      })
      expect(tamperedFetch.status).toBe("completed")
      const tamperedOut = tamperedFetch.output as { readonly checksumValid?: boolean; readonly outdated?: boolean }
      expect(tamperedOut.checksumValid).toBe(false)
      expect(tamperedOut.outdated).toBe(true)

      // Full model-access tool coverage: list_artifacts, lineage, verify, request_regeneration, revise, history, handoffs, contradictions, and verifier-gated promote / mark_verified.
      const listArtifactsRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_ctx_list_1",
          name: "context_fetch",
          input: { action: "list_artifacts", canonicalOnly: true },
        },
      })
      expect(listArtifactsRes.status).toBe("completed")
      const listData = (listArtifactsRes.output as { readonly data?: ReadonlyArray<{ readonly logicalKey: string }> }).data ?? []
      expect(listData.map((row) => row.logicalKey)).toContain("market-stats")

      const lineageRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_ctx_lineage_1",
          name: "context_fetch",
          input: { action: "lineage", handle: "artifact://summary/v1" },
        },
      })
      expect(lineageRes.status).toBe("completed")

      const verifyRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_ctx_verify_1",
          name: "context_fetch",
          input: { action: "verify", handle: "artifact://market-stats/v1" },
        },
      })
      expect(verifyRes.status).toBe("completed")
      expect((verifyRes.output as { readonly checksumValid?: boolean }).checksumValid).toBe(false)

      const regenRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_ctx_regen_1",
          name: "context_fetch",
          input: { action: "request_regeneration", handle: "artifact://summary/v1", reason: "Dataset changed" },
        },
      })
      expect(regenRes.status).toBe("completed")

      const writeOut = writeRes.output as { readonly id: string }
      const reviseRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_bb_revise_1",
          name: "blackboard_write",
          input: {
            action: "revise",
            entryID: writeOut.id,
            expectedRevision: 1,
            value: { wacc: 0.11 },
            summary: "Revised WACC assumption to 11%",
            handoffToNodeID: "orchestration-verifier",
          },
        },
      })
      expect(reviseRes.status).toBe("completed")
      const revisedID = (reviseRes.output as { readonly id: string }).id

      const historyRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_bb_history_1",
          name: "blackboard_read",
          input: { mode: "history", scope: "finance", key: "discount-rate" },
        },
      })
      expect(historyRes.status).toBe("completed")
      expect((historyRes.output as { readonly total: number }).total).toBe(2)

      const handoffRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_bb_handoff_1",
          name: "blackboard_read",
          input: { mode: "handoffs", targetNodeID: "orchestration-verifier" },
        },
      })
      expect(handoffRes.status).toBe("completed")
      expect((handoffRes.output as { readonly total: number }).total).toBe(1)

      const contradictionsRes = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_bb_contra_1",
          name: "blackboard_read",
          input: { mode: "contradictions" },
        },
      })
      expect(contradictionsRes.status).toBe("completed")

      // Non-verifier cannot promote or mark_verified.
      const evID = Orchestration.VerificationEvidenceID.create()
      const nonVerifierPromote = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_bb_promote_deny",
          name: "blackboard_write",
          input: { action: "promote", entryID: revisedID, evidenceID: evID },
        },
      })
      expect(nonVerifierPromote.status).toBe("error")

      const nonVerifierCertify = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_ctx_cert_deny",
          name: "context_fetch",
          input: { action: "mark_verified", handle: "artifact://summary/v1", evidenceIDs: [evID] },
        },
      })
      expect(nonVerifierCertify.status).toBe("error")

      // Verifier CAN promote assumption to verified fact and certify clean artifacts.
      const verifierIdentity = { ...toolIdentity, agent: Agent.ID.make("orchestration-verifier") }
      const verifierPromote = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...verifierIdentity,
        call: {
          type: "tool-call",
          id: "call_bb_promote_ok",
          name: "blackboard_write",
          input: { action: "promote", entryID: revisedID, evidenceID: evID },
        },
      })
      expect(verifierPromote.status).toBe("completed")
      expect((verifierPromote.output as { readonly verified: boolean }).verified).toBe(true)

      // Restore csvFile & re-register v2 + clean derived file so verifier can certify it.
      yield* Effect.promise(() => fs.writeFile(csvFile, "company,revenue_lakh\nAcme,50\n", "utf8"))
      const cleanReg = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...toolIdentity,
        call: {
          type: "tool-call",
          id: "call_reg_clean",
          name: "artifact_register",
          input: { path: "market-stats.csv", logicalKey: "market-stats-clean", kind: "csv", canonical: true },
        },
      })
      expect(cleanReg.status).toBe("completed")
      const verifierCertify = yield* executeTool(env.tools, {
        sessionID: env.caller.id,
        ...verifierIdentity,
        call: {
          type: "tool-call",
          id: "call_ctx_cert_ok",
          name: "context_fetch",
          input: { action: "mark_verified", handle: "artifact://market-stats-clean/v1", evidenceIDs: [evID] },
        },
      })
      expect(verifierCertify.status).toBe("completed")
    }),
  )

  it.live("rejects dependency cycles, missing dependencies, handles file deletion, cleans ephemeral artifacts, and supports concurrent hashing", () =>
    Effect.gen(function* () {
      const registry = yield* ArtifactRegistry.Service
      const dir = yield* tmpdirScoped()
      const runID = makeRun()
      const node = makeNode("engineer")
      const caller = { projectID: "proj_dag", runID, callerNodeID: node }

      const writeFile = (rel: string, body: string) =>
        Effect.promise(() => fs.writeFile(path.join(dir.path, rel), body, "utf8"))

      yield* writeFile("a.txt", "A v1")
      yield* writeFile("b.txt", "B v1")
      yield* writeFile("c.txt", "C v1")
      yield* writeFile("temp.tmp", "scratch")

      // Unknown dependency fails with DependencyMissingError.
      const missingDep = yield* registry
        .register({
          runID,
          projectID: "proj_dag",
          nodeID: node,
          workspaceRoot: dir.path,
          path: "a.txt",
          logicalKey: "art-a",
          dependencies: [{ artifactID: Orchestration.ArtifactRecordID.create(), relation: "derived_from" }],
          provenance: { source: "specialist", actor: "engineer" },
        })
        .pipe(Effect.flip)
      expect(missingDep._tag).toBe("ArtifactRegistry.DependencyMissingError")

      const a = yield* registry.register({
        runID,
        projectID: "proj_dag",
        nodeID: node,
        workspaceRoot: dir.path,
        path: "a.txt",
        logicalKey: "art-a",
        canonical: true,
        provenance: { source: "specialist", actor: "engineer" },
      })
      const b = yield* registry.register({
        runID,
        projectID: "proj_dag",
        nodeID: node,
        workspaceRoot: dir.path,
        path: "b.txt",
        logicalKey: "art-b",
        dependencies: [{ artifactID: a.record.id, relation: "derived_from" }],
        provenance: { source: "specialist", actor: "engineer" },
      })
      const c = yield* registry.register({
        runID,
        projectID: "proj_dag",
        nodeID: node,
        workspaceRoot: dir.path,
        path: "c.txt",
        logicalKey: "art-c",
        dependencies: [{ artifactID: b.record.id, relation: "derived_from" }],
        provenance: { source: "specialist", actor: "engineer" },
      })

      // Multi-hop cycle (art-a v2 depending on art-c which depends on art-b -> art-a) must fail with DependencyCycleError.
      yield* writeFile("a.txt", "A v2 cyclic")
      const cycleErr = yield* registry
        .register({
          runID,
          projectID: "proj_dag",
          nodeID: node,
          workspaceRoot: dir.path,
          path: "a.txt",
          logicalKey: "art-a",
          dependencies: [{ artifactID: c.record.id, relation: "derived_from" }],
          provenance: { source: "specialist", actor: "engineer" },
        })
        .pipe(Effect.flip)
      expect(cycleErr._tag).toBe("ArtifactRegistry.DependencyCycleError")

      // Lineage inspection returns upstream and direct/transitive downstream sets.
      const lin = yield* registry.lineage(a.record.id, caller)
      expect(lin.directDownstream.map((item) => item.id)).toEqual([b.record.id])
      expect(lin.transitiveDownstream.map((item) => item.id)).toEqual([b.record.id, c.record.id])

      // Ephemeral artifact cleanup removes unverified temporary items and keeps canonical items.
      yield* registry.register({
        runID,
        projectID: "proj_dag",
        nodeID: node,
        workspaceRoot: dir.path,
        path: "temp.tmp",
        logicalKey: "scratch-temp",
        ephemeral: true,
        provenance: { source: "specialist", actor: "engineer" },
      })
      const removedCount = yield* registry.cleanupEphemeral(runID, caller)
      expect(removedCount).toBe(1)
      const remaining = yield* registry.list({ runID }, caller)
      expect(remaining.some((item) => item.logicalKey === "art-a")).toBe(true)
      expect(remaining.some((item) => item.logicalKey === "scratch-temp")).toBe(false)

      // Deleting upstream file triggers unavailable status & transitive downstream invalidation.
      yield* Effect.promise(() => fs.unlink(path.join(dir.path, "a.txt")))
      const deletedCheck = yield* registry.verifyIntegrity(a.record.id, { workspaceRoot: dir.path, caller })
      expect(deletedCheck.ok).toBe(false)
      expect(deletedCheck.status).toBe("unavailable")
      expect(deletedCheck.invalidatedDownstream).toEqual([b.record.id, c.record.id])

      // Concurrent registration of 6 files exceeds bounded hashing semaphore (4) and completes cleanly.
      const parallelFiles = Array.from({ length: 6 }, (_, i) => `batch-${i}.txt`)
      yield* Effect.forEach(parallelFiles, (name) => writeFile(name, `payload-${name}-${"z".repeat(4096)}`), {
        concurrency: 6,
      })
      const registered = yield* Effect.forEach(
        parallelFiles,
        (name) =>
          registry.register({
            runID,
            projectID: "proj_dag",
            nodeID: node,
            workspaceRoot: dir.path,
            path: name,
            logicalKey: name,
            provenance: { source: "specialist", actor: "engineer" },
          }),
        { concurrency: 6 },
      )
      expect(registered).toHaveLength(6)
    }),
  )

  it.live("blocks symlink targeting protected .git state and deduplicates identical dependencies omitting sha256", () =>
    Effect.gen(function* () {
      const registry = yield* ArtifactRegistry.Service
      const bb = yield* Blackboard.Service
      const dir = yield* tmpdirScoped()
      const runID = makeRun()
      const node = makeNode("engineer")

      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(dir.path, ".git"), { recursive: true })
        await fs.writeFile(path.join(dir.path, ".git", "config"), "[core]\n", "utf8")
        await fs.symlink(path.join(dir.path, ".git", "config"), path.join(dir.path, "safe-alias.txt"))
        await fs.writeFile(path.join(dir.path, "base.csv"), "a,1\n", "utf8")
        await fs.writeFile(path.join(dir.path, "derived.csv"), "a,2\n", "utf8")
      })

      const symlinkErr = yield* registry
        .register({
          runID,
          projectID: "proj_sec",
          nodeID: node,
          workspaceRoot: dir.path,
          path: "safe-alias.txt",
          logicalKey: "leak",
          provenance: { source: "specialist", actor: "engineer" },
        })
        .pipe(Effect.flip)
      expect(symlinkErr._tag).toBe("ArtifactRegistry.UnsafePathError")

      const base = yield* registry.register({
        runID,
        projectID: "proj_sec",
        nodeID: node,
        workspaceRoot: dir.path,
        path: "base.csv",
        logicalKey: "base",
        provenance: { source: "specialist", actor: "engineer" },
      })
      const firstDerived = yield* registry.register({
        runID,
        projectID: "proj_sec",
        nodeID: node,
        workspaceRoot: dir.path,
        path: "derived.csv",
        logicalKey: "derived",
        dependencies: [{ artifactID: base.record.id, relation: "derived_from" }],
        provenance: { source: "specialist", actor: "engineer" },
      })
      const secondDerived = yield* registry.register({
        runID,
        projectID: "proj_sec",
        nodeID: node,
        workspaceRoot: dir.path,
        path: "derived.csv",
        logicalKey: "derived",
        dependencies: [{ artifactID: base.record.id, relation: "derived_from" }],
        provenance: { source: "specialist", actor: "engineer" },
      })
      expect(secondDerived.deduplicated).toBe(true)
      expect(secondDerived.record.id).toBe(firstDerived.record.id)
      expect(secondDerived.record.version).toBe(1)

      // Verified facts cannot be downgraded to unverified via revise().
      const evID = Orchestration.VerificationEvidenceID.create()
      const fact = yield* bb.write({
        runID,
        projectID: "proj_sec",
        authorNodeID: node,
        kind: "fact",
        scope: "finance",
        key: "rev",
        value: 50,
        verified: true,
        evidenceID: evID,
      })
      const downgradeErr = yield* bb
        .revise({
          entryID: fact.entry.id,
          expectedRevision: 1,
          authorNodeID: node,
          caller: { projectID: "proj_sec", runID, callerNodeID: node },
          value: 40,
          verified: false,
        })
        .pipe(Effect.flip)
      expect(downgradeErr._tag).toBe("Blackboard.VerifiedFactProtectedError")
    }),
  )

  itOrchestration.live("applies incremental Drizzle migration 20261215032700_blackboard-artifact-registry cleanly", () =>
    Effect.gen(function* () {
      const db = yield* EffectDrizzleSqlite.makeWithDefaults()
      yield* DatabaseMigration.applyOnly(db, [blackboardArtifactMigration])

      const applied = yield* db.all<{ readonly id: string }>(sql`SELECT id FROM migration`).pipe(Effect.orDie)
      expect(applied.map((row) => row.id)).toEqual(["20261215032700_blackboard-artifact-registry"])

      const indexes = yield* db
        .all<{ readonly name: string }>(
          sql`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('blackboard_entry', 'artifact_registry') ORDER BY name`,
        )
        .pipe(Effect.orDie)
      expect(indexes.map((row) => row.name)).toEqual(
        expect.arrayContaining([
          "artifact_registry_logical_version_uidx",
          "artifact_registry_run_idx",
          "artifact_registry_sha256_idx",
          "blackboard_entry_run_scope_key_idx",
          "blackboard_entry_content_hash_idx",
        ]),
      )
    }).pipe(
      Effect.provide(SqliteClient.layer({ filename: ":memory:", disableWAL: true })),
      Effect.provide(tempGlobalLayer),
    ),
  )
})

it.live("a verifier's pass marks the files of the proven session, and one changed since is left alone", () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const registry = yield* ArtifactRegistry.Service
    const own = SessionID.make("ses_proven")
    const add = (file: string, sessionID: SessionID) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => Bun.write(path.join(dir.path, file), file))
        return yield* registry.register({ runID: Orchestration.RunID.make(`orn_${sessionID}`), sessionID, projectID: "proj_proof", nodeID: Orchestration.NodeID.make("build"), workspaceRoot: dir.path, path: file, logicalKey: file, kind: "report", provenance: { source: "specialist", actor: "build" } })
      })
    yield* add("report.md", own)
    yield* add("edited.md", own)
    yield* add("other.md", SessionID.make("ses_other"))
    yield* Effect.promise(() => Bun.write(path.join(dir.path, "edited.md"), "changed by hand"))
    const marked = yield* ArtifactProof.settle(registry, { projectID: "proj_proof", sessionIDs: new Set([own]), evidenceID: Orchestration.VerificationEvidenceID.create(), workspaceRoot: dir.path })
    expect(marked).toBe(1)
    const listed = (yield* registry.listProject({ projectID: "proj_proof", status: "verified" })).items
    expect(listed.map((item) => item.path)).toEqual(["report.md"])
  }),
)

it.live("a file two agents of one run recorded is listed and counted once", () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const registry = yield* ArtifactRegistry.Service
    const runID = Orchestration.RunID.make("orn_ses_twice")
    yield* Effect.promise(() => Bun.write(path.join(dir.path, "notes.md"), "notes"))
    yield* Effect.forEach(["general", "build"], (node) =>
      registry.register({ runID, projectID: "proj_twice", nodeID: Orchestration.NodeID.make(node), workspaceRoot: dir.path, path: "notes.md", logicalKey: `${node}/notes.md`, kind: "report", provenance: { source: "specialist", actor: node } }),
    )
    const listed = yield* registry.listProject({ projectID: "proj_twice" })
    expect(listed.items.map((item) => item.path)).toEqual(["notes.md"])
    expect(listed).toMatchObject({ total: 1, counts: { generated: 1 } })
  }),
)

it.live("removing a file from the list keeps it; deleting it needs the file the agent left, or a second yes", () =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const registry = yield* ArtifactRegistry.Service
    const runID = Orchestration.RunID.make("orn_ses_remove")
    const caller = { projectID: "proj_remove", allowCrossRun: true, allowAllReaders: true } as Parameters<typeof registry.remove>[1]["caller"]
    const file = (name: string) => path.join(dir.path, name)
    const add = (name: string, dependencies: ReadonlyArray<{ readonly artifactID: Orchestration.ArtifactRecordID; readonly relation: string }> = []) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => Bun.write(file(name), name))
        return yield* registry.register({ runID, projectID: "proj_remove", nodeID: Orchestration.NodeID.make("build"), workspaceRoot: dir.path, path: name, logicalKey: name, kind: "report", ...(dependencies.length > 0 ? { dependencies } : {}), provenance: { source: "specialist", actor: "build" } } as Parameters<typeof registry.register>[0])
      })
    const listed = registry.listProject({ projectID: "proj_remove" }).pipe(Effect.map((result) => result.items.map((item) => item.path).toSorted()))
    const base = { caller, workspaceRoot: dir.path }
    const data = yield* add("data.csv")
    const report = yield* add("report.md", [{ artifactID: data.record.id, relation: "derived_from" }])
    const edited = yield* add("edited.md")
    yield* add("other.md")

    expect(yield* registry.remove(data.record.id, { ...base, deleteFile: true })).toMatchObject({ fileDeleted: true, usedBy: ["report.md"] })
    expect(yield* Effect.promise(() => Bun.file(file("data.csv")).exists())).toBe(false)
    expect(yield* registry.remove(report.record.id, { ...base, deleteFile: false })).toMatchObject({ fileDeleted: false })
    expect(yield* Effect.promise(() => Bun.file(file("report.md")).exists())).toBe(true)

    yield* Effect.promise(() => Bun.write(file("edited.md"), "my own words"))
    expect(yield* registry.remove(edited.record.id, { ...base, deleteFile: true })).toMatchObject({ fileDeleted: false, refused: "changed" })
    expect(yield* listed).toEqual(["edited.md", "other.md"])
    expect(yield* registry.remove(edited.record.id, { ...base, deleteFile: true, evenIfChanged: true })).toMatchObject({ fileDeleted: true })
    expect(yield* listed).toEqual(["other.md"])
    const own = (yield* registry.listProject({ projectID: "proj_remove" })).items[0]!
    yield* Effect.promise(() => Bun.$`git init -q && git add other.md`.cwd(dir.path).quiet())
    expect(yield* registry.remove(own.id, { ...base, deleteFile: true })).toMatchObject({ fileDeleted: false, refused: "tracked" })
    expect(yield* registry.remove(own.id, { ...base, deleteFile: false })).toMatchObject({ fileDeleted: false })
    expect(yield* registry.diagnostics({ projectID: "proj_remove", workspaceRoot: dir.path })).toMatchObject({ healthy: true, brokenReferences: 0 })
  }),
)
