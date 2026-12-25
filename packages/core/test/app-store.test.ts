import fs from "node:fs/promises"
import path from "node:path"
import { describe, expect, test } from "bun:test"
import { ActivepiecesRuntime } from "@opencode/core/integration/activepieces-runtime"
import { AppStore } from "@opencode/core/integration/app-store"

describe("AppStore.connectionsReply", () => {
  test("reads ap_list_connections' structured reply and turns a tool error into the message", () => {
    const connections = [{ externalId: "x1", pieceName: "@activepieces/piece-gmail", status: "ACTIVE" }]
    expect(AppStore.connectionsReply({ isError: false, structured: { connections, count: 1 }, content: [] })).toEqual(connections)
    expect(AppStore.connectionsReply({ isError: false, content: [{ type: "text", text: "no structure" }] })).toEqual([])
    expect(() => AppStore.connectionsReply({ isError: true, content: [{ type: "text", text: "Failed to list connections" }] })).toThrow("Failed to list connections")
  })
})

describe("ActivepiecesRuntime.install", () => {
  test("keeps secrets owner-only and fronts the app with a proxy that passes the real host and port", async () => {
    const dir = await fs.mkdtemp(path.join(process.env.TMPDIR ?? "/tmp", "ap-"))
    try {
      await ActivepiecesRuntime.install(dir)
      const home = ActivepiecesRuntime.directory(dir)
      expect((await fs.stat(ActivepiecesRuntime.secretsFile(dir))).mode & 0o777).toBe(0o600)
      expect((await fs.stat(path.join(home, ".env"))).mode & 0o777).toBe(0o600)
      const compose = await Bun.file(path.join(home, "compose.yaml")).text()
      expect(compose).toContain(`"127.0.0.1:${ActivepiecesRuntime.DEFAULT_PORT}:8080"`)
      // Only the proxy publishes a port: the app itself would advertise OAuth links without it.
      expect(compose.match(/ports:/g)?.length).toBe(1)
      expect(await Bun.file(path.join(home, "proxy.conf")).text()).toContain("X-Forwarded-Host $http_host")
      const again = await ActivepiecesRuntime.install(dir)
      expect(again.encryptionKey).toBe((await ActivepiecesRuntime.secrets(dir)).encryptionKey)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
