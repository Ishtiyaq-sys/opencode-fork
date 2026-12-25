import { expect } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"
import { ControlHalt } from "@opencode/core/control/halt"

it.live("the control endpoints read freely, refuse Code Mode a stop, and change state only from the person's interface", () =>
  Effect.gen(function* () {
    const previous = process.env.OPENCODE_HARNESS_HOME
    process.env.OPENCODE_HARNESS_HOME = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-control-server-"))
    // The connectivity probe stays on this machine in a test.
    process.env.OPENCODE_CONNECTIVITY_URL = "http://127.0.0.1:9/"
    process.env.OLLAMA_HOST = "127.0.0.1:9"
    const handler = yield* ServerFetch.make({ app: { version: "test" }, database: { path: ":memory:" }, fs: { filewatcher: false }, models: { fetch: false } })
    const request = (route: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(`http://opencode.local${route}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }),
        )
        return { status: response.status, body: (await response.json()) as Record<string, unknown> }
      })
    const health = yield* request("/api/experimental/control/health", "GET")
    expect(health.status).toBe(200)
    expect(JSON.stringify(health.body)).toContain("database")
    expect((yield* request("/api/experimental/control/audit/verify", "GET")).status).toBe(200)
    // `§9.9`: the System Center's security and resource state comes from the firewall and the process itself; not for Code Mode.
    expect((yield* request("/api/experimental/control/system", "GET", undefined, { "x-opencode-origin": "codemode" })).status).toBe(400)
    const system = yield* request("/api/experimental/control/system", "GET", undefined, { "x-opencode-client": "tui" })
    expect(system.status).toBe(200)
    const state = system.body.data as { roots: Array<{ label: string; path: string }>; sandbox: { available: boolean; detail: string }; resources: { rssBytes: number; platform: string }; deniedTotal: number }
    expect(state.roots.length).toBeGreaterThan(0)
    expect(state.roots.every((root) => root.label.length > 0 && root.path.startsWith("/"))).toBe(true)
    expect(typeof state.sandbox.available).toBe("boolean")
    expect(state.sandbox.detail.length).toBeGreaterThan(0)
    expect(state.resources.rssBytes).toBeGreaterThan(0)
    expect(state.resources.platform).toContain(process.platform)
    expect(state.deniedTotal).toBeGreaterThanOrEqual(0)
    // A script cannot stop the person's work; the person's interface can.
    expect((yield* request("/api/experimental/control/stop", "POST", { scope: "global" }, { "x-opencode-origin": "codemode" })).status).toBe(400)
    // Verifying and rehearsing write status and decrypt whole backups: not a script's to start.
    expect((yield* request("/api/experimental/control/backup/verify", "POST", { id: "bkp_x" }, { "x-opencode-origin": "codemode" })).status).toBe(400)
    expect((yield* request("/api/experimental/control/backup/rehearse", "POST", { id: "bkp_x" }, { "x-opencode-origin": "codemode" })).status).toBe(400)
    const stopped = yield* request("/api/experimental/control/stop", "POST", { scope: "global", reason: "test" }, { "x-opencode-client": "tui" })
    expect(stopped.status).toBe(200)
    expect(ControlHalt.halted()).toBe(true)
    // Only the trusted interface resumes, restores, forgets or imports.
    expect((yield* request("/api/experimental/control/resume", "POST")).status).toBe(400)
    expect((yield* request("/api/experimental/control/forget", "POST", { projectID: "prj_x", confirmation: "prj_x" })).status).toBe(400)
    expect((yield* request("/api/experimental/control/resume", "POST", undefined, { "x-opencode-client": "tui" })).status).toBe(200)
    expect(ControlHalt.halted()).toBe(false)
    if (previous === undefined) delete process.env.OPENCODE_HARNESS_HOME
    if (previous !== undefined) process.env.OPENCODE_HARNESS_HOME = previous
  }),
)
