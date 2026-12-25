import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { OpenCode } from "@opencode/client"
import { ArtifactRegistry } from "@opencode/core/artifact/registry"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Blackboard } from "@opencode/core/orchestration/blackboard"
import { OrchestrationExecutive } from "@opencode/core/orchestration/executive"
import { ContextIntelligence } from "@opencode/core/session/context-intelligence"
import { Orchestration } from "@opencode/schema/orchestration"
import { SessionID } from "@opencode/schema/session-id"
import { AbsolutePath } from "@opencode/schema/schema"
import { Global } from "@opencode/util/global"
import { Context, Effect } from "effect"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdir, tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"
import { serveRoutes } from "./fixture/routes"

const FIXTURE = path.resolve(import.meta.dir, "../../core/test/fixture/orchestration/routing")

/** Sends GET requests to the experimental orchestration routes of an in-process server. */
const server = Effect.gen(function* () {
  const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-orchestration-endpoint-")))
  const global = path.join(tmp.path, "global")
  yield* Effect.promise(() => fs.mkdir(global))
  // An object turns the flag on in every build channel and names the registry directory, independent of process env.
  yield* Effect.promise(() =>
    Bun.write(
      path.join(global, "opencode.json"),
      JSON.stringify({ experimental: { orchestration: { directory: FIXTURE } } }),
    ),
  )
  const handler = yield* ServerFetch.make({
    database: { path: ":memory:" },
    config: { directory: global },
    fs: { filewatcher: false },
    models: { fetch: false },
  })
  return (route: string, query: Record<string, string> = {}) =>
    Effect.gen(function* () {
      const url = new URL(route, "http://opencode.local")
      url.searchParams.set("location[directory]", tmp.path)
      Object.entries(query).forEach((entry) => url.searchParams.set(entry[0], entry[1]))
      const response = yield* Effect.promise(() => handler(new Request(url)))
      return { status: response.status, body: yield* Effect.promise(() => response.json()) }
    })
})

it.live("serves registry nodes, an empty run list and null for unknown runs", () =>
  Effect.gen(function* () {
    const get = yield* server
    const node = yield* get("/api/experimental/orchestration/node/47-2152.00")
    expect(node.status).toBe(200)
    expect(node.body.data.name).toBe("Plumbers, Pipefitters, and Steamfitters")
    expect(node.body.data.template).toBe("worker")

    const unknown = yield* get("/api/experimental/orchestration/node/99-9999.99")
    expect(unknown.body.data).toBeNull()

    const runs = yield* get("/api/experimental/orchestration/runs", { sessionID: "ses_unknown" })
    expect(runs.status).toBe(200)
    expect(runs.body.data).toEqual([])

    const run = yield* get("/api/experimental/orchestration/run/orn_missing")
    expect(run.status).toBe(200)
    expect(run.body.data).toBeNull()

    const svg = yield* get("/api/experimental/orchestration/run/orn_missing/svg")
    expect(svg.body.data).toBeNull()

    // `3.2` recovery read model: an unknown run has no timeline or steps; the process-wide parts are still served.
    const insight = yield* get("/api/experimental/orchestration/run/orn_missing/recovery/insight")
    expect(insight.status).toBe(200)
    expect(insight.body.data).toEqual({
      runID: "orn_missing",
      timeline: [],
      steps: [],
      effectiveness: [],
      providers: [],
      tools: [],
      locks: [],
      issues: [],
    })
  }),
)

it.live("serves blackboard, artifact registry, lineage, preview, verification, regeneration, and diagnostics", () =>
  Effect.gen(function* () {
    const dir = (yield* tmpdirScoped("opencode-orchestration-blackboard-")).path
    const global = path.join(dir, "global")
    const workspace = path.join(dir, "workspace")
    yield* Effect.promise(async () => {
      await fs.mkdir(global, { recursive: true })
      await fs.mkdir(workspace, { recursive: true })
      await Bun.write(path.join(global, "opencode.json"), JSON.stringify({ experimental: { executive_kernel: true } }))
      await Bun.write(
        path.join(workspace, "market-data.csv"),
        "metric,value\nrevenue_inr_lakh,50\nebitda_inr_lakh,14\n",
      )
      await Bun.write(path.join(workspace, "financial-model.csv"), "metric,value\nrevenue_inr_lakh,50\ngrowth_pct,12\n")
    })

    const server = yield* serveRoutes(
      {
        app: { version: "test" },
        database: { path: path.join(dir, "opencode.db") },
        config: { directory: global, project: true, claude: false },
        fs: { filewatcher: false },
        models: { fetch: false },
      },
      [Global.node.replace(tempGlobalLayer)],
    )

    const location = Location.Ref.make({ directory: AbsolutePath.make(workspace) })
    const locationLayer = Context.get(server.context, LocationServiceMap.Service).get(location)

    const seeded = yield* Effect.gen(function* () {
      const loc = yield* Location.Service
      const projectID = loc.project.id as string
      const blackboard = yield* Blackboard.Service
      const registry = yield* ArtifactRegistry.Service
      const runID = Orchestration.RunID.make("orn_http_test")
      const researcher = Orchestration.NodeID.make("researcher")
      const finance = Orchestration.NodeID.make("finance-agent")
      const provenance = (actor: string) =>
        Orchestration.Provenance.make({
          source: "specialist",
          actor,
        })

      const dataset = yield* registry.register({
        runID,
        projectID,
        nodeID: researcher,
        workspaceRoot: workspace,
        path: "market-data.csv",
        kind: "csv",
        canonical: true,
        provenance: provenance("researcher"),
      })
      const model = yield* registry.register({
        runID,
        projectID,
        nodeID: finance,
        workspaceRoot: workspace,
        path: "financial-model.csv",
        kind: "csv",
        dependencies: [{ artifactID: dataset.record.id, sha256: dataset.record.sha256, relation: "derived_from" }],
        provenance: provenance("finance-agent"),
      })
      const fact = yield* blackboard.write({
        runID,
        projectID,
        authorNodeID: researcher,
        scope: "financials",
        key: "annual_revenue",
        kind: "fact",
        value: { amount: 5000000, currency: "INR" },
        summary: "Annual revenue: 50,00,000 INR",
        verified: true,
        evidenceID: Orchestration.VerificationEvidenceID.create(),
        evidenceRefs: [dataset.uri],
      })
      yield* blackboard.write({
        runID,
        projectID,
        authorNodeID: finance,
        scope: "financials",
        key: "growth_rate",
        kind: "assumption",
        value: 0.12,
        summary: "Expected growth rate: 12%",
      })
      // Unrelated project entry must never leak into this location's HTTP read projection.
      yield* blackboard.write({
        runID,
        projectID: "other_project_secret",
        authorNodeID: finance,
        scope: "financials",
        key: "secret_margin",
        kind: "assumption",
        value: 0.99,
        summary: "Other project secret",
      })
      return { dataset: dataset.record, model: model.record, fact: fact.entry }
    }).pipe(Effect.provide(locationLayer))

    const api = OpenCode.make({
      baseUrl: "http://opencode.local",
      fetch: Object.assign(
        (input: string | URL | Request, init?: RequestInit) => server.handler(new Request(input, init)),
        {
          preconnect: fetch.preconnect,
        },
      ),
    })

    const listed = yield* Effect.promise(() =>
      api.experimental.orchestration.blackboard({
        location: { directory: workspace },
        runID: "orn_http_test",
      }),
    )
    expect(listed.data.items.length).toBe(2)
    expect(listed.data.counts.fact).toBe(1)
    expect(listed.data.counts.assumption).toBe(1)

    const history = yield* Effect.promise(() =>
      api.experimental.orchestration.blackboardHistory({
        location: { directory: workspace },
        runID: "orn_http_test",
        scope: "financials",
        key: "annual_revenue",
      }),
    )
    expect(history.data.length).toBe(1)
    expect(history.data[0]?.id).toBe(seeded.fact.id)

    const artifacts = yield* Effect.promise(() =>
      api.experimental.orchestration.artifacts({
        location: { directory: workspace },
        runID: "orn_http_test",
      }),
    )
    expect(artifacts.data.items.length).toBe(2)
    expect(artifacts.data.counts.outdated).toBe(0)

    const lineage = yield* Effect.promise(() =>
      api.experimental.orchestration.artifactLineage({
        location: { directory: workspace },
        artifactID: seeded.model.id,
      }),
    )
    expect(lineage.data?.upstream.map((item) => item.id)).toEqual([seeded.dataset.id])

    const preview = yield* Effect.promise(() =>
      api.experimental.orchestration.artifactPreview({
        location: { directory: workspace },
        artifactID: seeded.dataset.id,
        startLine: 1,
        endLine: 2,
      }),
    )
    expect(preview.data?.content).toContain("revenue_inr_lakh,50")
    expect(preview.data?.checksumValid).toBe(true)

    const verifiedClean = yield* Effect.promise(() =>
      api.experimental.orchestration.artifactVerify({
        location: { directory: workspace },
        artifactID: seeded.dataset.id,
      }),
    )
    expect(verifiedClean.data?.ok).toBe(true)

    // Mutate file on disk and verify checksum mismatch detection + diagnostics reporting
    yield* Effect.promise(() =>
      Bun.write(path.join(workspace, "market-data.csv"), "metric,value\nrevenue_inr_lakh,62\n"),
    )
    const verifiedTampered = yield* Effect.promise(() =>
      api.experimental.orchestration.artifactVerify({
        location: { directory: workspace },
        artifactID: seeded.dataset.id,
      }),
    )
    expect(verifiedTampered.data?.ok).toBe(false)
    expect(verifiedTampered.data?.status).toBe("checksum_mismatch")

    const regen = yield* Effect.promise(() =>
      api.experimental.orchestration.artifactRegenerate({
        location: { directory: workspace },
        artifactID: seeded.model.id,
        reason: "Upstream dataset mutated",
      }),
    )
    expect(regen.data?.requested).toBe(true)

    const diagnostics = yield* Effect.promise(() =>
      api.experimental.orchestration.diagnostics({
        location: { directory: workspace },
      }),
    )
    expect(diagnostics.data.healthy).toBe(false)
    expect(diagnostics.data.checksumFailures).toBe(1)
    expect(diagnostics.data.staleArtifacts).toBeGreaterThanOrEqual(1)
  }),
)

const TRUSTED = { headers: { "x-opencode-client": "tui" } }

it.live(
  "serves /why, validated live /steer (including stale revision rejection), /context, and /memory via generated SDK client",
  () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped("opencode-orchestration-why-")).path
      const global = path.join(dir, "global")
      const workspace = path.join(dir, "workspace")
      yield* Effect.promise(async () => {
        await fs.mkdir(global, { recursive: true })
        await fs.mkdir(workspace, { recursive: true })
        await Bun.write(
          path.join(global, "opencode.json"),
          JSON.stringify({ experimental: { executive_kernel: true } }),
        )
      })

      const server = yield* serveRoutes(
        {
          app: { version: "test" },
          database: { path: path.join(dir, "opencode.db") },
          config: { directory: global, project: true, claude: false },
          fs: { filewatcher: false },
          models: { fetch: false },
        },
        [Global.node.replace(tempGlobalLayer)],
      )

      const sid = SessionID.make("ses_why_e2e")
      ContextIntelligence.clearSessionStates()
      const location = Location.Ref.make({ directory: AbsolutePath.make(workspace) })
      const locationLayer = Context.get(server.context, LocationServiceMap.Service).get(location)
      const projectID = yield* Location.Service.pipe(
        Effect.map((loc) => loc.project.id as string),
        Effect.provide(locationLayer),
      )
      const plan = OrchestrationExecutive.plan({ prompt: "fix my finances", sessionID: sid })
      ContextIntelligence.recordDecision({ sessionID: sid, projectID, decision: plan.decision })

      const api = OpenCode.make({
        baseUrl: "http://opencode.local",
        fetch: Object.assign(
          (input: string | URL | Request, init?: RequestInit) => server.handler(new Request(input, init)),
          {
            preconnect: fetch.preconnect,
          },
        ),
      })

      const whyRes = yield* Effect.promise(() =>
        api.experimental.orchestration.why({
          location: { directory: workspace },
          sessionID: sid,
        }),
      )
      expect(whyRes.data?.modeNumber).toBe(2)
      expect(whyRes.data?.revision).toBe(1)
      expect(whyRes.data?.explanation.assumptions.length).toBeGreaterThanOrEqual(2)

      // Steering changes the person's contract: a script or an unmarked caller is refused before anything is read.
      const scripted = yield* Effect.promise(() =>
        api.experimental.orchestration
          .steer(
            { location: { directory: workspace }, sessionID: sid, expectedRevision: 1, amendment: "From a script" },
            { headers: { "x-opencode-origin": "codemode" } },
          )
          .then(
            () => "accepted",
            () => "refused",
          ),
      )
      expect(scripted).toBe("refused")

      const staleSteer = yield* Effect.promise(() =>
        api.experimental.orchestration.steer(
          {
            location: { directory: workspace },
            sessionID: sid,
            expectedRevision: 99,
            amendment: "Stale update",
          },
          TRUSTED,
        ),
      )
      expect(staleSteer.data.ok).toBe(false)
      expect(staleSteer.data.conflictReason).toContain("Stale contract revision")

      yield* Effect.promise(() => api.session.create({ id: sid, location: { directory: workspace } }))
      const validSteer = yield* Effect.promise(() =>
        api.experimental.orchestration.steer(
          {
            location: { directory: workspace },
            sessionID: sid,
            expectedRevision: 1,
            amendment: "Escalate to Mode 3 for multi-artifact report",
            modeOverride: "orchestrated",
          },
          TRUSTED,
        ),
      )
      expect(validSteer.data.ok).toBe(true)
      expect(validSteer.data.revision).toBe(2)
      expect(validSteer.data.decision.mode).toBe("orchestrated")
      // The session hears the change too (the refused ones above left nothing), so its next step or prompt acts on it.
      const heard = yield* Effect.promise(() => api.session.inbox.list({ sessionID: sid }))
      expect(JSON.stringify(heard)).toContain("contract revision 2): Escalate to Mode 3")
      expect(JSON.stringify(heard)).not.toContain("Stale update")
      // Telling the session leaves the steered contract as it is.
      const after = yield* Effect.promise(() => api.experimental.orchestration.why({ location: { directory: workspace }, sessionID: sid }))
      expect(after.data?.revision).toBe(2)
      expect(after.data?.decision?.mode).toBe("orchestrated")

      const memRes = yield* Effect.promise(() =>
        api.experimental.orchestration.memory({
          location: { directory: workspace },
          sessionID: sid,
        }),
      )
      expect(Array.isArray(memRes.data.items)).toBe(true)
      expect(Array.isArray(memRes.data.conflicts)).toBe(true)
    }),
)
