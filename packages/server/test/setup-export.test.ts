import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

it.live("X5 and E7: a setup exports without credentials and imports its memory once", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-setup-endpoint-")))
    const server = yield* startServer(tmp.path)
    const call = (route: string, init?: RequestInit) =>
      Effect.promise(() => fetch(`${server.base}${route}`, { ...init, headers: { ...server.headers, "content-type": "application/json" } }))
    const json = (response: Response) => Effect.promise(() => response.json() as Promise<Record<string, unknown>>)

    const exported = yield* json(yield* call("/api/experimental/setup/export"))
    expect(exported.credentialsIncluded).toBe(false)
    const bundle = {
      ...exported,
      config: { model: "x/y", provider: { x: { options: { apiKey: "sk-secret-value-123456" } } } },
      skills: [{ name: "pdf", sha256: "abc" }],
      memoryNotes: [{ key: "editor", scope: "laptop:memory", content: "helix" }],
    }
    const first = yield* json(yield* call("/api/experimental/setup/import", { method: "POST", body: JSON.stringify(bundle) }))
    expect(first.memoryAdded).toBe(1)
    expect(first.skillsToScan).toEqual([{ name: "pdf", sha256: "abc", installed: false }])
    expect(JSON.stringify(first.config)).not.toContain("sk-secret")
    expect((yield* json(yield* call("/api/experimental/setup/import", { method: "POST", body: JSON.stringify(bundle) }))).memoryAdded).toBe(0)
    const memory = (yield* json(yield* call("/api/experimental/memory?scope=laptop:memory"))).data as ReadonlyArray<{ key: string; value: string; source: string }>
    expect(memory.map((row) => `${row.key}=${row.value}:${row.source}`)).toEqual(["editor=helix:import"])
  }),
)
