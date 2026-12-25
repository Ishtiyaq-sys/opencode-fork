import { OpenCode, type OpenCodeEvent } from "@opencode/client"

export const worktree = "/tmp/opencode"
export const directory = `${worktree}/packages/tui`

export function json(data: unknown, init?: ResponseInit) {
  const headers = new Headers(init?.headers)
  if (!headers.has("content-type")) headers.set("content-type", "application/json")
  return new Response(JSON.stringify(data), {
    ...init,
    headers,
  })
}

export function createEventStream() {
  const encoder = new TextEncoder()
  const v2 = new Set<ReadableStreamDefaultController<Uint8Array>>()
  const pending: Uint8Array[] = []
  const response = (
    controllers: Set<ReadableStreamDefaultController<Uint8Array>>,
    queued: Uint8Array[],
    initial?: unknown,
  ) => {
    let current: ReadableStreamDefaultController<Uint8Array> | undefined
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          current = controller
          controllers.add(controller)
          if (initial) controller.enqueue(encoder.encode(`data: ${JSON.stringify(initial)}\n\n`))
          for (const chunk of queued.splice(0)) controller.enqueue(chunk)
        },
        cancel() {
          if (current) controllers.delete(current)
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    )
  }
  const send = (
    controllers: Set<ReadableStreamDefaultController<Uint8Array>>,
    queued: Uint8Array[],
    event: unknown,
  ) => {
    const chunk = encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
    if (controllers.size === 0) {
      queued.push(chunk)
      return
    }
    for (const controller of controllers) controller.enqueue(chunk)
  }

  return {
    emit(event: OpenCodeEvent) {
      send(v2, pending, event)
    },
    v2() {
      return response(v2, pending, { id: "evt_connected", type: "server.connected", data: {} })
    },
    disconnect() {
      for (const controller of v2) controller.close()
      v2.clear()
    },
  }
}

export type FetchHandler = (url: URL, request: Request) => Response | undefined | Promise<Response | undefined>

export function createFetch(override?: FetchHandler, events?: ReturnType<typeof createEventStream>) {
  const session = [] as URL[]
  async function fetch(input: RequestInfo | URL, init?: RequestInit) {
    const request = input instanceof Request ? input : new Request(input, init)
    const url = new URL(request.url)
    if (url.pathname === "/session") session.push(url)
    const overridden = await override?.(url, request)
    if (overridden) return overridden
    if (url.pathname === "/api/event" && events) return events.v2()

    if (
      [
        "/agent",
        "/command",
        "/experimental/workspace",
        "/experimental/workspace/status",
        "/formatter",
        "/lsp",
      ].includes(url.pathname)
    )
      return json([])
    if (["/config", "/experimental/resource", "/mcp", "/provider/auth", "/session/status"].includes(url.pathname))
      return json({})
    if (url.pathname === "/config/providers") return json({ providers: {}, default: {} })
    if (url.pathname === "/experimental/console") return json({ consoleManagedProviders: [], switchableOrgCount: 0 })
    if (url.pathname === "/experimental/capabilities") return json({ backgroundSubagents: true })
    if (url.pathname === "/path") return json({ home: "", state: "", config: "", worktree, directory })
    if (url.pathname === "/api/info")
      return json({ version: "test", pid: 0, urls: [], paths: { tmp: "/tmp" }, capabilities: { persistentPty: true } })
    if (url.pathname === "/api/location")
      return json({ directory, project: { id: "proj_test", directory: worktree, canonical: worktree } })
    if (url.pathname === "/api/plugin")
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: [],
      })
    if (url.pathname === "/api/vcs")
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: { branch: { current: "main", default: "main" } },
      })
    if (url.pathname === "/api/fs/list")
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: [],
      })
    if (url.pathname === "/api/project") return json([])
    if (url.pathname === "/api/worktree") {
      if (request.method === "GET") return json([{ directory: worktree }])
      if (request.method === "POST") return json({ directory: `${worktree}/created` })
      return new Response(null, { status: 204 })
    }
    if (url.pathname === "/api/worktree/refresh") return new Response(null, { status: 204 })
    if (url.pathname === "/api/shell")
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: [],
      })
    if (url.pathname === "/api/mcp")
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: [],
      })
    if (url.pathname === "/api/mcp/resource")
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: { resources: [], templates: [] },
      })
    if (url.pathname === "/api/session") return json({ data: [], cursor: {} })
    if (url.pathname === "/api/config") return json([])
    if (url.pathname === "/api/session/active") return json({ data: {} })
    if (request.method === "POST" && /^\/api\/session\/[^/]+\/model$/.test(url.pathname))
      return new Response(null, { status: 204 })
    if (url.pathname === "/api/permission/request")
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: [],
      })
    if (url.pathname === "/api/form")
      return json({ location: { directory, project: { id: "proj_test", directory: worktree } }, data: [] })
    if (/^\/api\/session\/[^/]+\/permission$/.test(url.pathname)) return json({ data: [] })
    if (/^\/api\/session\/[^/]+\/form$/.test(url.pathname)) return json({ data: [] })
    if (/^\/api\/experimental\/session\/[^/]+\/terminal$/.test(url.pathname)) return json({ data: [] })
    if (
      ["/api/agent", "/api/model", "/api/provider", "/api/integration", "/api/command", "/api/skill"].includes(
        url.pathname,
      )
    )
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: [],
      })
    if (url.pathname === "/api/reference")
      return json({ location: { directory, project: { id: "proj_test", directory, canonical: directory } }, data: [] })
    if (url.pathname === "/api/experimental/usage/limits")
      return json({
        location: { directory, project: { id: "proj_test", directory, canonical: directory } },
        data: null,
      })
    if (url.pathname === "/api/experimental/gateway")
      return json({
        data: { state: "missing", url: "http://127.0.0.1:20128", tested: "0", managed: false, kept: false, exposed: false, keySaved: false, manageable: false, accounts: [], connectable: [], models: 0 },
      })
    if (url.pathname === "/api/experimental/harness/asks")
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: [],
      })
    if (url.pathname === "/api/experimental/flag/state")
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: {},
      })
    if (url.pathname === "/api/experimental/flag")
      return json({
        location: { directory, project: { id: "proj_test", directory: worktree, canonical: worktree } },
        data: {},
      })
    if (url.pathname === "/api/websearch/provider") {
      return json({ location: { directory, project: { id: "proj_test", directory, canonical: directory } }, data: [] })
    }
    if (url.pathname === "/provider") return json({ all: [], default: {}, connected: [] })
    if (url.pathname === "/session") return json([])
    if (url.pathname === "/vcs") return json({ branch: "main" })
    if (url.pathname === "/api/experimental/job") return json({ data: [] })
    if (url.pathname === "/api/experimental/migration/v1") return json({ status: "completed" })
    // The orchestration sidebar lists a session's runs; no fixture has any.
    if (url.pathname === "/api/experimental/orchestration/runs") return json({ data: [] })
    // The harness sidebar counts calls waiting for a person; no fixture has any.
    if (url.pathname === "/api/experimental/block") return json([])
    // The prompt footer shows the session's harness snapshot; a fixture session has had no events, so revision 0 shows nothing.
    if (url.pathname === "/api/experimental/harness/snapshot")
      return json({
        data: {
          sessionID: url.searchParams.get("sessionID"),
          revision: 0,
          updated: 0,
          status: "idle",
          activity: { steps: 0 },
          children: [],
          progress: { open: 0, satisfied: 0, waived: 0, parts: [] },
          context: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          cost: { usd: 0 },
          asks: [],
        },
      })
    // The companion reads this month's words for its stage; a fixture has used none.
    if (url.pathname === "/api/experimental/session/stats")
      return json({
        data: {
          range: { from: 0, to: 0 },
          sessions: 0,
          subagents: 0,
          prompts: 0,
          steps: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          cost: 0,
          tools: { calls: 0, failed: 0, items: [] },
          activeDays: 0,
          streak: 0,
          activity: [],
          models: [],
        },
      })
    // The prompt footer reads the routed session's goal from the goal plugin's RPC; no fixture sets one.
    if (url.pathname === "/api/rpc/opencode.goal/get") return json({ output: null })
    // Blackboard, artifact registry, and doctor diagnostics default to empty/healthy in fixtures unless overridden.
    if (url.pathname === "/api/experimental/orchestration/blackboard")
      return json({
        data: {
          items: [],
          total: 0,
          counts: { fact: 0, assumption: 0, finding: 0, decision: 0, artifact_ref: 0, contradictions: 0 },
        },
      })
    if (url.pathname === "/api/experimental/orchestration/artifacts")
      return json({
        data: {
          items: [],
          total: 0,
          counts: { verified: 0, outdated: 0, invalid: 0, unavailable: 0, generated: 0, canonical: 0 },
        },
      })
    if (url.pathname === "/api/experimental/orchestration/diagnostics")
      return json({
        data: {
          healthy: true,
          blackboardEntries: 0,
          artifacts: 0,
          checksumFailures: 0,
          brokenReferences: 0,
          staleArtifacts: 0,
          contradictions: 0,
        },
      })
    if (url.pathname === "/api/experimental/orchestration/why") return json({ data: null })
    if (url.pathname === "/api/experimental/orchestration/context") return json({ data: null })
    if (url.pathname === "/api/experimental/orchestration/capabilities") return json({ data: [] })
    if (url.pathname === "/api/experimental/orchestration/memory")
      return json({ data: { items: [], conflicts: [], total: 0 } })
    // Home and the session inspector read these; a fixture has no context files, procedures, missions or problems.
    if (url.pathname === "/api/experimental/context/inspector")
      return json({
        data: {
          sessionID: "",
          scope: "session",
          revision: 0,
          files: [],
          loaded: [],
          referenced: [],
          available: [],
          outdated: [],
          pinned: [],
          unauthorized: [],
          fetch: [],
        },
      })
    if (url.pathname === "/api/experimental/learning/procedures") return json({ data: [] })
    if (url.pathname === "/api/experimental/orchestration/recovery/history")
      return json({ data: { failures: [], issues: [] } })
    if (url.pathname === "/api/experimental/evolve/missions") return json({ data: [] })
    // `§12.6` Evolution Studio panes: stable version status and the selected candidate's summary reads.
    if (url.pathname === "/api/experimental/versions-status") return json({ running: "v0-test" })
    if (url.pathname === "/api/experimental/versions") return json({ data: [] })
    if (url.pathname === "/api/experimental/evolve/history") return json({ data: [] })
    const evolve = url.pathname.match(
      /^\/api\/experimental\/evolve\/mission\/([^/]+)\/(runtime|verification|release-preview|releases)$/,
    )
    if (evolve?.[2] === "runtime") return json({ data: { state: "not_launched", log: "" } })
    if (evolve?.[2] === "verification") return json({ data: null })
    if (evolve?.[2] === "releases") return json({ data: [] })
    if (evolve)
      return json({
        data: {
          missionID: evolve[1],
          candidateCommit: "",
          candidateTree: "",
          targetBranch: "dev-merge",
          expectedBase: "",
          migrationPlan: [],
          changedFiles: [],
          refusals: ["the candidate has not been verified"],
        },
      })
    // `§9.9` System Center reads: an empty, healthy harness.
    if (url.pathname === "/api/experimental/control/system")
      return json({
        data: {
          at: 1,
          roots: [{ category: "source", label: "harness source", path: "/opt/opencode", enforce: "both" }],
          denials: [],
          deniedTotal: 0,
          grants: [],
          confinedSessions: 0,
          sandbox: { available: true, detail: "bubblewrap at /usr/bin/bwrap confines shells" },
          resources: {
            rssBytes: 104857600,
            heapUsedBytes: 52428800,
            uptimeSeconds: 3725,
            databaseBytes: 2097152,
            platform: "linux x64",
          },
        },
      })
    if (url.pathname === "/api/experimental/control/backups") return json({ data: [] })
    if (url.pathname === "/api/experimental/control/tombstones") return json({ data: [] })
    const forget = url.pathname.match(/^\/api\/experimental\/control\/forget\/([^/]+)$/)
    if (forget) return json({ data: { projectID: forget[1], tables: [], files: [], indexes: [], kept: [] } })
    if (url.pathname === "/api/experimental/control/stops") return json({ data: [] })
    if (url.pathname === "/api/experimental/control/halt") return json({ data: { halted: false } })
    if (url.pathname === "/api/experimental/control/audit/verify") return json({ data: { ok: true, entries: 0 } })
    if (url.pathname === "/api/experimental/control/connectivity")
      return json({
        data: {
          online: true,
          offlineMode: false,
          ollama: { reachable: false, models: [], url: "http://127.0.0.1:11434" },
          checkedAt: 1,
          blockers: [],
          deferred: [],
        },
      })
    if (url.pathname === "/api/experimental/runtime/status")
      return json({ data: { interactive: false, capacity: 2, classes: [], operations: [] } })
    if (url.pathname === "/api/permission/saved") return json({ data: [] })
    if (url.pathname === "/api/experimental/control/health")
      return json({
        data: {
          at: 1,
          items: [
            { area: "database", status: "ok", summary: "integrity and foreign keys hold", details: [] },
            { area: "interrupted", status: "ok", summary: "no half-done import, export or restore", details: [] },
          ],
        },
      })
    // `§10` session view state: a fresh session has none saved; saves are accepted and echoed.
    const view = url.pathname.match(/^\/api\/experimental\/session\/([^/]+)\/view$/)
    if (view && request.method === "PUT") {
      const body = (await request.json()) as { state: unknown; revision: number }
      return json({
        data: { saved: true, record: { sessionID: view[1], state: body.state, revision: body.revision + 1 } },
      })
    }
    if (view) return json({ data: { sessionID: view[1], state: {}, revision: 0 } })
    throw new Error(`unexpected request: ${url.pathname}`)
  }
  fetch.preconnect = () => {}
  return { fetch, session }
}

export function createApi(fetch: typeof globalThis.fetch) {
  return OpenCode.make({ baseUrl: "http://test", fetch })
}
