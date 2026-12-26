import { expect, test } from "bun:test"
import type { ControlBackupInfo, ControlSystem, RuntimeStatus } from "@opencode/client"
import {
  bytes,
  COMMAND_SECTION,
  duration,
  indicator,
  newestComplete,
  SECTIONS,
} from "../../src/feature-plugins/system/system-center-view"

const backup = (patch: Partial<ControlBackupInfo> = {}): ControlBackupInfo =>
  ({
    id: "bk_1",
    kind: "manual",
    status: "complete",
    at: 10,
    files: 3,
    bytes: 1024,
    encrypted: true,
    parts: [],
    problems: [],
    ...patch,
  }) as ControlBackupInfo

const system = (patch: Partial<ControlSystem> = {}): ControlSystem => ({
  at: 1,
  roots: [{ category: "source", label: "harness source", path: "/opt/opencode", enforce: "both" }],
  denials: [],
  deniedTotal: 0,
  grants: [],
  confinedSessions: 0,
  sandbox: { available: true, detail: "ok" },
  resources: { rssBytes: 1, heapUsedBytes: 1, uptimeSeconds: 1, platform: "linux x64" },
  ...patch,
})

const runtime = (statuses: ReadonlyArray<string>): RuntimeStatus =>
  ({
    interactive: false,
    capacity: 1,
    classes: [],
    operations: statuses.map((status, index) => ({
      id: `op_${index}`,
      class: "backup",
      label: "x",
      status,
      timeCreated: 1,
    })),
  }) as unknown as RuntimeStatus

test("§9.9 every section starts unknown while it loads and is unavailable when its read failed", () => {
  for (const section of SECTIONS) {
    expect(indicator(section.id, {})).toBe(section.id === "doctor" ? "ready" : "unknown")
  }
  const failed = {
    health: null,
    system: null,
    runtime: null,
    backups: null,
    connectivity: null,
    halt: null,
    apps: null,
    diagnostics: null,
    tombstones: null,
  }
  for (const section of SECTIONS) {
    expect(indicator(section.id, failed)).toBe("unavailable")
  }
})

test("§9.9 indicators come from the enforcement, persistence and runtime facts behind each section", () => {
  const health = (statuses: ReadonlyArray<"ok" | "warning" | "problem">) => ({
    at: 1,
    items: statuses.map((status) => ({ area: "x", status, summary: "", details: [] })),
  })
  expect(indicator("health", { health: health(["ok", "ok"]) })).toBe("verified")
  expect(indicator("health", { health: health(["ok", "warning"]) })).toBe("degraded")
  expect(indicator("health", { health: health(["warning", "problem"]) })).toBe("failed")

  expect(indicator("policy", { system: system(), audit: { ok: true } })).toBe("verified")
  expect(indicator("policy", { system: system() })).toBe("pending")
  expect(
    indicator("policy", { system: system({ sandbox: { available: false, detail: "no bwrap" } }), audit: { ok: true } }),
  ).toBe("degraded")
  expect(indicator("policy", { system: system(), audit: { ok: false, problem: "entry 4" } })).toBe("failed")
  expect(indicator("protected", { system: system({ roots: [] }) })).toBe("degraded")

  expect(indicator("jobs", { runtime: runtime([]) })).toBe("verified")
  expect(indicator("jobs", { runtime: runtime(["done", "running"]) })).toBe("pending")
  expect(indicator("runtime", { runtime: runtime(["running", "interrupted"]) })).toBe("degraded")

  // The same work finishing later settles a failure; finishing earlier, or other work finishing, does not.
  const night = (status: string, timeCreated: number, label = "nightly backup") => ({
    ...runtime([status]).operations[0]!,
    timeCreated,
    label,
  })
  const ran = (...operations: ReadonlyArray<ReturnType<typeof night>>) => ({
    runtime: { ...runtime([]), operations: [...operations] },
  })
  expect(indicator("jobs", ran(night("done", 2), night("interrupted", 1)))).toBe("verified")
  expect(indicator("jobs", ran(night("failed", 2), night("done", 1)))).toBe("degraded")
  expect(indicator("jobs", ran(night("done", 2, "index"), night("interrupted", 1)))).toBe("degraded")
  // An interrupted evolve step is left to its mission; a failed one still needs a look.
  const evolve = (status: "failed" | "interrupted") => ({ ...night(status, 1), class: "evolution" as const })
  expect(indicator("jobs", ran(evolve("interrupted")))).toBe("verified")
  expect(indicator("jobs", ran(evolve("failed")))).toBe("degraded")

  expect(indicator("backups", { backups: [] })).toBe("pending")
  expect(indicator("backups", { backups: [backup({ status: "running", at: 20 }), backup()] })).toBe("pending")
  expect(indicator("backups", { backups: [backup({ status: "corrupt", at: 20 }), backup()] })).toBe("failed")
  expect(indicator("backups", { backups: [backup()] })).toBe("verified")
  expect(indicator("integrity", { backups: [backup()] })).toBe("pending")
  expect(
    indicator("integrity", { backups: [backup({ verifiedAt: 11, rehearsal: { ok: true, at: 12, details: [] } })] }),
  ).toBe("verified")
  expect(
    indicator("integrity", { backups: [backup({ verifiedAt: 11, rehearsal: { ok: false, at: 12, details: ["x"] } })] }),
  ).toBe("failed")
  expect(indicator("restore", { backups: [backup({ status: "failed" })] })).toBe("unavailable")
  expect(indicator("restore", { backups: [backup()] })).toBe("pending")
  expect(indicator("restore", { backups: [backup({ rehearsal: { ok: true, at: 12, details: [] } })] })).toBe("verified")
  expect(indicator("restore", { backups: [backup({ rehearsal: { ok: false, at: 12, details: ["x"] } })] })).toBe(
    "degraded",
  )

  const interrupted = (status: "ok" | "warning") => ({
    at: 1,
    items: [{ area: "interrupted", status, summary: "", details: [] }],
  })
  expect(indicator("transfer", { health: interrupted("ok") })).toBe("verified")
  expect(indicator("transfer", { health: interrupted("warning") })).toBe("degraded")
  expect(indicator("transfer", { health: health(["ok"]) })).toBe("unknown")
  expect(indicator("forget", { tombstones: [] })).toBe("verified")
  expect(indicator("apps", { apps: [], mcp: [{ status: { status: "connected" } }] })).toBe("verified")
  expect(indicator("apps", { apps: [], mcp: [{ status: { status: "needs_auth" } }] })).toBe("degraded")
  expect(indicator("apps", { apps: [], mcp: null })).toBe("degraded")

  const now = {
    online: true,
    offlineMode: false,
    ollama: { reachable: false, models: [], url: "u" },
    checkedAt: 1,
    blockers: [],
    deferred: [],
  }
  expect(indicator("offline", { connectivity: now })).toBe("verified")
  expect(indicator("offline", { connectivity: { ...now, offlineMode: true } })).toBe("degraded")
  const cloud =
    "cloud models, web search, web fetch, remote MCP servers and connector sync wait: the network does not answer"
  expect(
    indicator("offline", {
      connectivity: {
        ...now,
        online: false,
        blockers: [cloud, "no model can answer: start Ollama with a pulled model, or reconnect"],
      },
    }),
  ).toBe("failed")
  // A local model that still answers leaves it degraded, not failed.
  expect(
    indicator("offline", {
      connectivity: {
        ...now,
        online: false,
        blockers: [cloud, "mock on this computer still answers; it works offline if it runs its models itself"],
      },
    }),
  ).toBe("degraded")
  expect(indicator("emergency", { halt: { halted: true } })).toBe("degraded")
  expect(indicator("emergency", { halt: { halted: false } })).toBe("verified")
  expect(indicator("doctor", {})).toBe("ready")
  expect(indicator("doctor", { diagnostics: { path: "/d" } })).toBe("verified")
})

test("§9.9 the newest complete backup and the readable sizes", () => {
  expect(
    newestComplete([
      backup({ id: "old", at: 1 }),
      backup({ id: "new", at: 5 }),
      backup({ id: "bad", at: 9, status: "failed" }),
    ])?.id,
  ).toBe("new")
  expect(bytes(512)).toBe("512 B")
  expect(bytes(2048)).toBe("2 KB")
  expect(bytes(5 * 1024 ** 2)).toBe("5.0 MB")
  expect(duration(3725)).toBe("1h 2m")
  expect(duration(90061)).toBe("1d 1h")
})

test("§12.9 each System Center command opens a real section", () => {
  const ids = new Set<string>(SECTIONS.map((section) => section.id))
  for (const section of Object.values(COMMAND_SECTION)) expect(ids.has(section)).toBe(true)
})

test("a file left out for its size does not degrade a backup; another fault does, and a failed rehearsal fails it", () => {
  const reads = (patch: Partial<ControlBackupInfo>) => ({ backups: [backup(patch)] }) as unknown as Parameters<typeof indicator>[1]
  expect(indicator("integrity", reads({ problems: ["artifacts:big.dmg (over 512 MB)"] }))).toBe("pending")
  expect(indicator("integrity", reads({ problems: ["artifacts:a.txt (could not be read)"] }))).toBe("degraded")
  expect(indicator("integrity", reads({ rehearsal: { ok: false, at: 1, details: [] } }))).toBe("failed")
})
