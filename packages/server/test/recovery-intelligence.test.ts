import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Context, Effect } from "effect"
import { KnowledgeIndex } from "@opencode/core/knowledge/index"
import { Database } from "@opencode/core/database/database"
import { ExecutiveKernel } from "@opencode/core/orchestration/kernel"
import { OrchestrationRunTable } from "@opencode/core/orchestration/sql"
import { Orchestration } from "@opencode/schema/orchestration"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

const TUI = { "x-opencode-client": "tui" }
const SCRIPT = { "x-opencode-origin": "codemode" }

const setup = (experimental: Record<string, boolean>) =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-recovery-intel-")))
    const global = path.join(tmp.path, "global")
    const project = path.join(tmp.path, "project")
    yield* Effect.promise(async () => {
      await fs.mkdir(global)
      await fs.mkdir(project)
      await fs.mkdir(path.join(tmp.path, "other"))
      await Bun.write(path.join(global, "opencode.json"), JSON.stringify({ experimental }))
      await Bun.write(
        path.join(project, "notes.md"),
        "# Notes\nThe OSPREY rollout starts in March.\n\n## Risks\nOSPREY depends on the new billing service.\n",
      )
    })
    const { handler, context } = yield* ServerFetch.makeWithContext({
      database: { path: ":memory:" },
      config: { directory: global },
      fs: { filewatcher: false },
      models: { fetch: false },
    })
    const call = (
      method: string,
      route: string,
      options: {
        query?: Record<string, string>
        body?: unknown
        headers?: Record<string, string>
        directory?: string
      } = {},
    ) =>
      Effect.promise(async () => {
        const url = new URL(route, "http://opencode.local")
        url.searchParams.set("location[directory]", options.directory ?? project)
        Object.entries(options.query ?? {}).forEach((entry) => url.searchParams.set(entry[0], entry[1]))
        const response = await handler(
          new Request(url, {
            method,
            headers: { ...(options.headers ?? {}), ...(options.body ? { "content-type": "application/json" } : {}) },
            ...(options.body ? { body: JSON.stringify(options.body) } : {}),
          }),
        )
        return { status: response.status, body: await response.json() }
      })
    return { call, context, project, other: path.join(tmp.path, "other") }
  })

it.live(
  "Agent Manager and Recovery: a run's Kernel tasks with dependencies and history; cancelling one is the person's alone and keeps its sibling; recovery history answers",
  () =>
    Effect.gen(function* () {
      const server = yield* setup({ executive_kernel: true })
      // The Kernel keeps its tasks in the server's database; a second instance over the same database writes them.
      const database = Context.make(Database.Service, Context.get(server.context, Database.Service))
      const withKernel = <A, E>(run: (kernel: ExecutiveKernel.Interface) => Effect.Effect<A, E>) =>
        ExecutiveKernel.Service.pipe(
          Effect.flatMap(run),
          Effect.provide(ExecutiveKernel.layer),
          Effect.provideContext(database),
        )
      const runID = Orchestration.RunID.create()
      // A run belongs to the project of the session that called it.
      const session = yield* server.call("POST", "/api/session", { body: { location: { directory: server.project } } })
      expect(session.status).toBe(200)
      yield* Context.get(server.context, Database.Service)
        .db.insert(OrchestrationRunTable)
        .values({ id: runID, caller_session_id: session.body.data.id, mission: "Ship invoicing", route: "hierarchy" })
        .run()
        .pipe(Effect.orDie)
      const first = Orchestration.TaskID.create()
      const second = Orchestration.TaskID.create()
      const contract = (goal: string): Orchestration.Contract => ({
        version: 1,
        nodeID: Orchestration.NodeID.make("15-1252.00"),
        mission: "Ship invoicing",
        goal,
        acceptance: ["Tests pass"],
        writeScope: ["src/*"],
        forbidden: [],
        amendments: [],
      })
      yield* withKernel((kernel) =>
        kernel.enqueueTask({
          taskID: first,
          runID,
          nodeID: Orchestration.NodeID.make("15-1252.00"),
          mode: "orchestrated",
          contract: contract("Write the exporter"),
          dependencies: [],
          idempotencyKey: Orchestration.IdempotencyKey.make("e1"),
        }),
      )
      yield* withKernel((kernel) =>
        kernel.enqueueTask({
          taskID: second,
          runID,
          nodeID: Orchestration.NodeID.make("15-1252.00"),
          mode: "orchestrated",
          contract: contract("Test the exporter"),
          dependencies: [first],
          idempotencyKey: Orchestration.IdempotencyKey.make("e2"),
        }),
      )

      const tasks = yield* server.call("GET", `/api/experimental/orchestration/run/${runID}/tasks`)
      expect(tasks.status).toBe(200)
      const byGoal = new Map(tasks.body.data.map((task: { goal: string }) => [task.goal, task]))
      expect(byGoal.get("Test the exporter")).toMatchObject({ state: "queued", dependencies: [first], attempt: 1 })
      expect((byGoal.get("Write the exporter") as { history: unknown[] }).history.length).toBeGreaterThan(0)
      expect((yield* server.call("GET", "/api/experimental/orchestration/run/orn_unknown/tasks")).body.data).toEqual([])
      // Another project sees none of this run's tasks and cannot cancel them: they read as unknown.
      const elsewhere = yield* server.call("GET", `/api/experimental/orchestration/run/${runID}/tasks`, {
        directory: server.other,
      })
      expect(elsewhere.body.data).toEqual([])
      // The recovery reads beside it are scoped the same way: another project learns nothing of this run.
      const foreignRecovery = yield* server.call("GET", `/api/experimental/orchestration/run/${runID}/recovery`, {
        directory: server.other,
      })
      expect(foreignRecovery.body.data).toEqual([])
      const foreignInsight = yield* server.call(
        "GET",
        `/api/experimental/orchestration/run/${runID}/recovery/insight`,
        {
          directory: server.other,
        },
      )
      expect(foreignInsight.body.data).toMatchObject({ timeline: [], steps: [], issues: [] })
      expect(foreignInsight.body.data.locks.tasks ?? []).toEqual([])
      const foreign = yield* server.call("POST", "/api/experimental/orchestration/task/cancel", {
        body: { taskID: second, reason: "x" },
        headers: TUI,
        directory: server.other,
      })
      expect(foreign.status).toBe(400)
      expect(JSON.stringify(foreign.body)).toContain(`no task ${second}`)

      const scripted = yield* server.call("POST", "/api/experimental/orchestration/task/cancel", {
        body: { taskID: second, reason: "not needed" },
        headers: SCRIPT,
      })
      expect(scripted.status).toBe(400)
      const cancelled = yield* server.call("POST", "/api/experimental/orchestration/task/cancel", {
        body: { taskID: second, reason: "not needed" },
        headers: TUI,
      })
      expect(cancelled.status).toBe(200)
      expect(cancelled.body.data).toMatchObject({ taskID: second, state: "cancelled" })
      const again = yield* server.call("POST", "/api/experimental/orchestration/task/cancel", {
        body: { taskID: second, reason: "again" },
        headers: TUI,
      })
      expect(again.status).toBe(400)
      expect(JSON.stringify(again.body)).toContain("already been cancelled")
      const after = yield* server.call("GET", `/api/experimental/orchestration/run/${runID}/tasks`)
      expect(after.body.data.find((task: { taskID: string }) => task.taskID === first).state).toBe("queued")

      const history = yield* server.call("GET", "/api/experimental/orchestration/recovery/history")
      expect(history.status).toBe(200)
      expect(history.body.data).toEqual({ failures: [], issues: [] })
    }),
  30_000,
)

it.live(
  "Intelligence Studio: a search hit reads back from its source; reindexing, pausing and forgetting are the person's alone",
  () =>
    Effect.gen(function* () {
      const server = yield* setup({ knowledge_index: true })
      yield* Effect.forkScoped(Context.get(server.context, KnowledgeIndex.Service).run)
      const deadline = Date.now() + 20_000
      let search = yield* server.call("GET", "/api/experimental/knowledge/search", { query: { query: "OSPREY" } })
      while ((search.body.data?.hits ?? []).length === 0 && Date.now() < deadline) {
        yield* Effect.sleep("20 millis")
        search = yield* server.call("GET", "/api/experimental/knowledge/search", { query: { query: "OSPREY" } })
      }
      const hit = search.body.data.hits[0]
      expect(hit.path).toBe("notes.md")

      const read = yield* server.call("GET", "/api/experimental/knowledge/read", { query: { handle: hit.handle } })
      expect(read.status).toBe(200)
      expect(read.body.data).toMatchObject({ path: "notes.md", changed: false })
      expect(read.body.data.content).toContain("OSPREY")
      expect((yield* server.call("GET", "/api/experimental/knowledge/read")).status).toBe(400)

      const status = yield* server.call("GET", "/api/experimental/knowledge/status")
      const source = status.body.data.sources.find((item: { kind: string }) => item.kind === "directory")
      expect(
        (yield* server.call("POST", "/api/experimental/knowledge/source", {
          body: { sourceID: source.id, action: "reindex" },
          headers: SCRIPT,
        })).status,
      ).toBe(400)
      const paused = yield* server.call("POST", "/api/experimental/knowledge/source", {
        body: { sourceID: source.id, action: "pause" },
        headers: TUI,
      })
      expect(paused.status).toBe(200)
      expect(paused.body.data.some((item: { id: string }) => item.id === source.id)).toBe(true)
      expect(
        (yield* server.call("POST", "/api/experimental/knowledge/source", {
          body: { sourceID: "src_other", action: "revoke" },
          headers: TUI,
        })).status,
      ).toBe(400)

      expect(
        (yield* server.call("POST", "/api/experimental/knowledge/forget", {
          body: { documentID: hit.documentID, reason: "r" },
        })).status,
      ).toBe(400)
      const forgot = yield* server.call("POST", "/api/experimental/knowledge/forget", {
        body: { documentID: hit.documentID, reason: "out of date" },
        headers: TUI,
      })
      expect(forgot.status).toBe(200)
      expect(forgot.body.data.removed).toBeGreaterThan(0)
      const gone = yield* server.call("GET", "/api/experimental/knowledge/search", { query: { query: "OSPREY" } })
      expect(gone.body.data.hits).toEqual([])
    }),
  30_000,
)
