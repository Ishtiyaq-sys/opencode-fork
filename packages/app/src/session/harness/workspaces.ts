import type { ServerSDK } from "@/runtime/server/client"
import { mapOrchestrationManifests } from "./events"

type Api = ServerSDK["api"]

type Data<T> = T extends Promise<{ data: infer D }> ? D : never

type Asks = Data<ReturnType<Api["experimental"]["harness"]["asks"]>>

type Snapshot = Data<ReturnType<Api["experimental"]["harness"]["snapshot"]>>

type Health = Data<ReturnType<Api["experimental"]["control"]["health"]>>

type Packs = Awaited<ReturnType<Api["experimental"]["server.packs"]["list"]>>

type Pool = Awaited<ReturnType<Api["experimental"]["server.skillpool"]["list"]>>

export type WorkspaceTone = "good" | "warn" | "bad" | "plain"

export interface WorkspaceRow {
  readonly title: string
  readonly status: string
  readonly tone: WorkspaceTone
  readonly details: readonly string[]
}

export interface WorkspaceView {
  readonly rows: readonly WorkspaceRow[]
  /** An SVG drawing of the run, shown above the rows. */
  readonly graph?: string
}

/** The terminal's harness screens that the web app shows too, read-only, under the same slash names. */
export const HARNESS_WORKSPACES = [
  {
    id: "needs-you",
    title: "Needs you",
    description: "Every question waiting for your answer, in all sessions",
    empty: "Nothing is waiting for you.",
  },
  {
    id: "doctor",
    title: "Doctor",
    description: "Health of the database, config, policy, backups and connections",
    empty: "The server reported no health checks.",
  },
  {
    id: "nexus",
    title: "Nexus",
    description: "This session's latest run as a graph of its agents",
    empty: "No run yet. Start an orchestrated task in this session to see its agents here.",
  },
  {
    id: "companion",
    title: "Companion",
    description: "What this session is doing, its progress and its spend",
    empty: "No activity yet.",
  },
  {
    id: "packs",
    title: "Packs",
    description: "Bundles of skills and servers for one kind of work",
    empty: "No packs are installed.",
  },
  {
    id: "pool",
    title: "Skill pool",
    description: "Every known skill, its state and its verified results",
    empty: "The skill pool is empty.",
  },
] as const

export type HarnessWorkspace = (typeof HARNESS_WORKSPACES)[number]

const HEALTH_TONE = { ok: "good", warning: "warn", problem: "bad" } as const

const NODE_TONE = { running: "plain", passed: "good", failed: "bad", escalated: "warn", finished: "plain", stopped: "plain" } as const

const STATUS_TONE = { idle: "plain", busy: "good", retry: "warn", error: "bad" } as const

export function asksView(asks: Asks): WorkspaceView {
  return {
    rows: asks.map((ask) => ({
      title: ask.question,
      status: ask.kind,
      tone: "warn",
      details: [...(ask.consequence ? [ask.consequence] : []), `Answer it in session ${ask.sessionID}`],
    })),
  }
}

export function healthView(health: Health): WorkspaceView {
  return {
    rows: health.items.map((item) => ({
      title: item.area,
      status: item.status,
      tone: HEALTH_TONE[item.status],
      details: [item.summary, ...item.details],
    })),
  }
}

export function companionView(snapshot: Snapshot): WorkspaceView {
  const unpriced = snapshot.cost.unpricedTokens ?? 0

  return {
    rows: [
      {
        title: "Session",
        status: snapshot.status,
        tone: STATUS_TONE[snapshot.status],
        details: [
          `${snapshot.activity.steps} steps`,
          ...(snapshot.activity.lastError ? [snapshot.activity.lastError] : []),
        ],
      },
      ...(snapshot.progress.parts.length > 0
        ? [
            {
              title: "Progress",
              status: `${snapshot.progress.satisfied} of ${snapshot.progress.satisfied + snapshot.progress.open} done`,
              tone: "plain" as const,
              details: snapshot.progress.parts.map((part) => `${part.text ?? part.id}: ${part.status}`),
            },
          ]
        : []),
      {
        title: "Spend",
        status: `$${snapshot.cost.usd.toFixed(2)}`,
        tone: "plain",
        details: unpriced > 0 ? [`${unpriced} tokens on models with no known price are not included`] : [],
      },
      ...snapshot.children.map((child) => ({
        title: `${child.role} ${child.nodeID}`,
        status: child.state,
        tone: NODE_TONE[child.state],
        details: [],
      })),
    ],
  }
}

export function packsView(packs: Packs): WorkspaceView {
  return {
    rows: packs.map((pack) => {
      const absent = pack.skills.filter((skill) => skill.standing !== "active").map((skill) => skill.name)

      return {
        title: pack.name,
        status: pack.ready ? "ready" : "not ready",
        tone: pack.ready ? "good" : "warn",
        details: [pack.description, ...(absent.length > 0 ? [`Not active: ${absent.join(", ")}`] : [])],
      }
    }),
  }
}

export function poolView(pool: Pool): WorkspaceView {
  return {
    rows: pool
      .filter((skill) => skill.chosen)
      .map((skill) => ({
        title: skill.name,
        status: skill.state,
        tone: skill.conflicts.length > 0 ? "warn" : skill.state === "active" ? "good" : "plain",
        details: [
          skill.judged > 0 ? `${skill.passed} of ${skill.judged} judged uses passed` : "No judged use yet",
          ...(skill.conflicts.length > 0 ? [`Conflicts with ${skill.conflicts.join(", ")}`] : []),
        ],
      })),
  }
}

export async function loadWorkspace(api: Api, id: HarnessWorkspace["id"], sessionID: string, directory?: string) {
  const location = directory ? { directory } : undefined

  switch (id) {
    case "needs-you":
      return asksView((await api.experimental.harness.asks({ location })).data)
    case "doctor":
      return healthView((await api.experimental.control.health({ location })).data)
    case "companion":
      return companionView((await api.experimental.harness.snapshot({ location, sessionID })).data)
    case "packs":
      return packsView(await api.experimental["server.packs"].list())
    case "pool":
      return poolView(await api.experimental["server.skillpool"].list())
    case "nexus":
      return loadNexus(api, sessionID, location)
  }
}

async function loadNexus(api: Api, sessionID: string, location?: { directory: string }): Promise<WorkspaceView> {
  const run = mapOrchestrationManifests((await api.experimental.orchestration.runs({ location, sessionID })).data)[0]

  if (!run) return { rows: [] }

  const graph = (await api.experimental.orchestration.svg({ location, runID: run.runID })).data?.svg

  return {
    graph,
    rows: run.nodes.map((node) => ({
      title: `${node.nodeID} (${node.template})`,
      status: node.outcome ?? "running",
      tone: NODE_TONE[node.outcome ?? "running"],
      details: [],
    })),
  }
}
