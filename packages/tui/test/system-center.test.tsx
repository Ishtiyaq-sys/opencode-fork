import { expect, setDefaultTimeout, test } from "bun:test"
import { createAppFixture } from "./fixture/app"
import { json } from "./fixture/tui-client"

setDefaultTimeout(30_000)

const backup = {
  id: "bk_1",
  kind: "manual",
  status: "complete",
  at: 1700000000000,
  files: 12,
  bytes: 4096,
  encrypted: true,
  parts: ["database", "config"],
  problems: [],
}

const open = async (app: Awaited<ReturnType<typeof createAppFixture>>, command: string) => {
  await app.mockInput.typeText(command)
  await app.waitForFrame((frame) => frame.includes(command))
  app.mockInput.pressEnter()
}

test("§9.9 /system shows every section with a status from real reads; backing up, restoring and Stop-All are the person's trusted acts with typed confirmations", async () => {
  const calls: Array<{
    readonly path: string
    readonly body: Record<string, unknown>
    readonly client: string | null
  }> = []
  let halted = false
  await using app = await createAppFixture({
    width: 160,
    height: 50,
    fetch: async (url, req) => {
      const record = async () =>
        calls.push({
          path: url.pathname,
          body: (await req.json()) as Record<string, unknown>,
          client: req.headers.get("x-opencode-client"),
        })
      if (url.pathname === "/api/experimental/control/system")
        return json({
          data: {
            at: 1,
            roots: [{ category: "source", label: "harness source", path: "/opt/opencode", enforce: "both" }],
            denials: [
              {
                time: "2026-12-22T01:02:03.000Z",
                category: "source",
                operation: "write",
                path: "source:packages/core/src/x.ts",
                reason: "task-only authority",
                tool: "edit",
              },
            ],
            deniedTotal: 1,
            grants: [],
            confinedSessions: 2,
            sandbox: { available: false, detail: "bubblewrap (bwrap) is not installed: shell commands are refused" },
            resources: {
              rssBytes: 104857600,
              heapUsedBytes: 52428800,
              uptimeSeconds: 3725,
              databaseBytes: 2097152,
              platform: "linux x64",
            },
          },
        })
      if (url.pathname === "/api/experimental/control/backups") return json({ data: [backup] })
      if (url.pathname === "/api/experimental/control/backup/bk_1/restore-preview")
        return json({
          data: { id: "bk_1", at: backup.at, parts: ["database", "config"], tombstoned: [], pending: false },
        })
      if (url.pathname === "/api/experimental/control/backup" && req.method === "POST") {
        await record()
        return json({ data: { ...backup, id: "bk_2", status: "running" } })
      }
      if (url.pathname === "/api/experimental/control/backup/restore") {
        await record()
        const body = calls.at(-1)!.body
        if (body.confirmation !== "bk_1")
          return json({ name: "InvalidRequestError", message: "type the backup id to confirm" }, { status: 400 })
        return json({
          data: {
            id: "bk_1",
            at: backup.at,
            parts: ["database"],
            tombstoned: [],
            pending: true,
            safetyBackup: "bk_safety",
          },
        })
      }
      if (url.pathname === "/api/experimental/control/halt" && halted)
        return json({ data: { halted: true, since: 2, reason: "Stop-All from the System Center" } })
      if (url.pathname === "/api/experimental/control/stop") {
        await record()
        halted = true
        return json({
          data: {
            id: "stop_1",
            scope: "global",
            reason: "x",
            startedAt: 1,
            finishedAt: 2,
            halted: true,
            items: [{ kind: "session", id: "s", label: "s", outcome: "stopped", detail: "" }],
            residual: [],
          },
        })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await open(app, "/system")
  await app.waitForFrame(
    (frame) =>
      frame.includes("SYSTEM CENTER") && frame.includes("✓ Protected resources") && frame.includes("! Security policy"),
  )
  const first = app.captureCharFrame()
  for (const label of [
    "System health",
    "Runtime health",
    "Active grants",
    "App permissions",
    "Denied operations",
    "Backup history",
    "Backup integrity",
    "Restore",
    "Export / import",
    "Project forgetting",
    "Offline capabilities",
    "Resource usage",
    "Background jobs",
    "Emergency controls",
    "Doctor diagnostics",
  ])
    expect(first).toContain(label)
  // Backup integrity waits for a verification and a rehearsal; doctor is ready, not unknown, until it runs.
  expect(first).toContain("◐ Backup integrity")
  expect(first).toContain("· Doctor diagnostics")

  // Security policy: the sandbox state and confinement, from the firewall.
  app.mockInput.pressKey("j")
  app.mockInput.pressKey("j")
  await app.waitForFrame(
    (frame) => frame.includes("Security policy · degraded") && frame.includes("bwrap) is not installed"),
  )
  expect(app.captureCharFrame()).toContain("2 session(s) confined to their own folders")
  // Denied operations.
  for (const _ of [1, 2, 3, 4]) app.mockInput.pressKey("j")
  await app.waitForFrame(
    (frame) =>
      frame.includes("Denied operations · verified") && frame.includes("write source:packages/core/src/x.ts · edit"),
  )

  // Backup history: b backs up now from the trusted interface.
  app.mockInput.pressKey("j")
  await app.waitForFrame(
    (frame) => frame.includes("Backup history · verified") && frame.includes("bk_1 · manual · complete"),
  )
  app.mockInput.pressKey("b")
  await app.waitForFrame(() => calls.some((call) => call.path === "/api/experimental/control/backup"))
  expect(calls.find((call) => call.path === "/api/experimental/control/backup")).toEqual({
    path: "/api/experimental/control/backup",
    body: { kind: "manual" },
    client: "tui",
  })

  // Restore: the preview shows what comes back; only the typed backup id restores.
  app.mockInput.pressKey("j")
  app.mockInput.pressKey("j")
  await app.waitForFrame(
    (frame) => frame.includes("Restore · pending") && frame.includes("restoring bk_1 brings back: database, config"),
  )
  app.mockInput.pressKey("s")
  await app.waitForFrame((frame) => frame.includes("Type bk_1 to restore it"))
  await app.renderOnce()
  await app.mockInput.typeText("yes")
  app.mockInput.pressEnter()
  // The backend refuses the wrong confirmation and the prompt closes; nothing was restored.
  await app.waitForFrame((frame) => frame.includes("Not restored") && !frame.includes("Type bk_1 to restore it"))
  app.mockInput.pressKey("s")
  await app.waitForFrame((frame) => frame.includes("Type bk_1 to restore it"))
  await app.renderOnce()
  await app.mockInput.typeText("bk_1")
  app.mockInput.pressEnter()
  await app.waitForFrame(() => calls.filter((call) => call.path.endsWith("/restore")).length === 2)
  expect(
    calls.filter((call) => call.path.endsWith("/restore")).map((call) => [call.body.confirmation, call.client]),
  ).toEqual([
    ["yes", "tui"],
    ["bk_1", "tui"],
  ])

  // Emergency controls: Stop-All needs "stop all" typed.
  for (const _ of [1, 2, 3, 4, 5, 6]) app.mockInput.pressKey("j")
  await app.waitForFrame(
    (frame) => frame.includes("Emergency controls · verified") && frame.includes("no Stop-All is in effect"),
  )
  app.mockInput.pressKey("s", { shift: true })
  await app.waitForFrame((frame) => frame.includes("Type stop all to stop every session"))
  await app.renderOnce()
  await app.mockInput.typeText("stop")
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("nothing was stopped"))
  expect(calls.some((call) => call.path === "/api/experimental/control/stop")).toBe(false)
  app.mockInput.pressEscape()
  app.mockInput.pressKey("s", { shift: true })
  await app.waitForFrame((frame) => frame.includes("Type stop all to stop every session"))
  await app.renderOnce()
  await app.mockInput.typeText("stop all")
  app.mockInput.pressEnter()
  await app.waitForFrame(() => calls.some((call) => call.path === "/api/experimental/control/stop"))
  expect(calls.find((call) => call.path === "/api/experimental/control/stop")).toMatchObject({
    body: { scope: "global" },
    client: "tui",
  })
  // The section's own line follows the halt, as the header does.
  await app.waitForFrame((frame) => frame.includes("HALTED since") && !frame.includes("no Stop-All is in effect"))
})

test("§12.9 /security, /offline and /export at Home open their System Center sections; /evolve history opens the release history", async () => {
  await using app = await createAppFixture({ width: 140, height: 44, fetch: async () => undefined })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await open(app, "/security")
  await app.waitForFrame(
    (frame) =>
      frame.includes("Security policy · verified") && frame.includes("OS sandbox: bubblewrap at /usr/bin/bwrap"),
  )
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("SYSTEM CENTER"))
  await open(app, "/offline")
  await app.waitForFrame(
    (frame) =>
      frame.includes("Offline capabilities · verified") &&
      frame.includes("local models (Ollama at http://127.0.0.1:11434): not reachable"),
  )
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("SYSTEM CENTER"))
  await open(app, "/export")
  await app.waitForFrame((frame) => frame.includes("Export / import · verified"))
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("SYSTEM CENTER"))
  await app.mockInput.typeText("/evolve history")
  await app.waitForFrame((frame) => frame.includes("/evolve history"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("OPENCODE / EVOLVE") && frame.includes("No release yet"))
})

test("§9.9 repairs need a second press, a cancelled job reports what really happened, and connected applications show their state", async () => {
  const mcpAt: Array<string | null> = []
  const calls: Array<{ readonly path: string; readonly body: unknown; readonly client: string | null }> = []
  await using app = await createAppFixture({
    width: 160,
    height: 50,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/control/health/repair") {
        calls.push({ path: url.pathname, body: await req.json(), client: req.headers.get("x-opencode-client") })
        return json({
          data: { area: "orphans", status: "ok", summary: "no orphan rows", details: ["removed 2 row(s)"] },
        })
      }
      if (url.pathname === "/api/experimental/runtime/status")
        return json({
          data: {
            interactive: false,
            capacity: 2,
            classes: [],
            operations: [
              { id: "op_1", class: "knowledge", label: "index the project", status: "running", timeCreated: 1 },
            ],
          },
        })
      if (url.pathname === "/api/experimental/runtime/operation/op_1/cancel") {
        calls.push({ path: url.pathname, body: undefined, client: null })
        return json({ cancelled: false })
      }
      if (url.pathname === "/api/mcp") {
        mcpAt.push(url.searchParams.get("location[directory]"))
        return json({
          data: [
            { name: "github", status: { status: "needs_auth" } },
            { name: "files", status: { status: "connected" } },
          ],
        })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  mcpAt.length = 0
  await open(app, "/system")
  await app.waitForFrame((frame) => frame.includes("System health · verified") && frame.includes("◐ Background jobs"))
  app.mockInput.pressKey("o")
  await app.waitForFrame((frame) => frame.includes("Press o again to delete"))
  expect(calls).toHaveLength(0)
  app.mockInput.pressKey("o")
  await app.waitForFrame(() => calls.length === 1)
  expect(calls[0]).toEqual({
    path: "/api/experimental/control/health/repair",
    body: { area: "orphans" },
    client: "tui",
  })

  // The servers are this folder's, not the ones of the folder the server started in.
  expect(mcpAt.length).toBeGreaterThan(0)
  expect(new Set(mcpAt)).toEqual(new Set(["/tmp/opencode/packages/tui"]))
  // App permissions: a server waiting for a sign-in degrades the section.
  for (const _ of [1, 2, 3, 4, 5]) {
    app.mockInput.pressKey("j")
    await app.renderOnce()
  }
  await app.waitForFrame(
    (frame) => frame.includes("App permissions · degraded") && frame.includes("! github: needs auth"),
  )

  // Background jobs: the second x cancels, and a job that had already finished says so.
  // Up from System health wraps to the last section; one more up is Emergency controls, one more Background jobs.
  for (const _ of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    app.mockInput.pressKey("j")
    await app.renderOnce()
  }
  await app.waitForFrame(
    (frame) => frame.includes("Background jobs · pending") && frame.includes("▸ index the project"),
  )
  app.mockInput.pressKey("x")
  await app.waitForFrame((frame) => frame.includes("Press x again to cancel"))
  app.mockInput.pressKey("x")
  await app.waitForFrame(() => calls.some((call) => call.path.endsWith("/cancel")))
  await app.waitForFrame((frame) => frame.includes("had already finished"))
})

test("§9.9 Export / import says why it is degraded, and Delete or a click (twice) removes the import previews left behind", async () => {
  const calls: Array<{ readonly body: unknown; readonly client: string | null }> = []
  const left = {
    area: "interrupted",
    status: "warning",
    summary: "1 import, export or restore folder(s) left half-done; repair cleans them",
    details: ["half-done: import-staging/imp_a_b"],
  }
  const clean = { ...left, status: "ok", summary: "nothing was left half-done", details: ["removed imp_a_b"] }
  await using app = await createAppFixture({
    width: 160,
    height: 50,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/control/health/repair") {
        calls.push({ body: await req.json(), client: req.headers.get("x-opencode-client") })
        return json({ data: clean })
      }
      if (url.pathname === "/api/experimental/control/health")
        return json({ data: { at: 1, items: [calls.length > 0 ? { ...clean, details: [] } : left] } })
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await open(app, "/export")
  await app.waitForFrame(
    (frame) => frame.includes("Export / import · degraded") && frame.includes("half-done: import-staging/imp_a_b"),
  )
  // Without an x key: Delete does the same, and so does clicking the footer hint.
  app.mockInput.pressKey("DELETE")
  await app.waitForFrame((frame) => frame.includes("Press x or Delete again to remove"))
  expect(calls).toHaveLength(0)
  const rows = app.captureCharFrame().split("\n")
  const row = rows.findIndex((line) => line.includes("x/Del Clean half-done"))
  await app.mockMouse.click(rows[row]!.indexOf("Clean half-done") + 1, row)
  await app.waitForFrame((frame) => frame.includes("Export / import · verified"))
  expect(calls).toEqual([{ body: { area: "interrupted" }, client: "tui" }])
})
