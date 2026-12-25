import { expect } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { startServer } from "./fixture/server"

type Manifest = { hash: string; mcp: string[]; skill: string[]; plugin: string[] }

it.live("reads the manifest, admits an extension once, and records it in the ledger", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-admission-endpoint-")))
    const home = path.join(tmp.path, "harness-home")
    const previous = process.env.OPENCODE_HARNESS_HOME
    process.env.OPENCODE_HARNESS_HOME = home
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (previous === undefined) delete process.env.OPENCODE_HARNESS_HOME
        else process.env.OPENCODE_HARNESS_HOME = previous
      }),
    )
    const server = yield* startServer(tmp.path)
    const get = () =>
      Effect.promise(() => fetch(`${server.base}/api/experimental/admission`, { headers: server.headers })).pipe(
        Effect.flatMap((response) => Effect.promise(() => response.json() as Promise<Manifest>)),
      )
    const admit = (body: unknown) =>
      Effect.promise(() =>
        fetch(`${server.base}/api/experimental/admission`, {
          method: "POST",
          headers: { ...server.headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      )

    const empty = yield* get()
    expect([empty.mcp, empty.skill, empty.plugin]).toEqual([[], [], []])

    const first = yield* admit({ kind: "mcp", name: "git" })
    expect(first.status).toBe(200)
    const changed = (yield* Effect.promise(() => first.json())) as { before: string; after: string; admitted: boolean }
    expect(changed.admitted).toBe(true)
    expect(changed.before).toBe(empty.hash)
    expect(changed.before).not.toBe(changed.after)
    expect((yield* get()).mcp).toEqual(["git"])

    const again = yield* admit({ kind: "mcp", name: "git" })
    expect(((yield* Effect.promise(() => again.json())) as { admitted: boolean }).admitted).toBe(false)

    const ledger = fs.readFileSync(path.join(home, "extensions.ledger.jsonl"), "utf8").trim().split("\n")
    expect(ledger).toHaveLength(1)
    expect(JSON.parse(ledger[0]!)).toMatchObject({ kind: "mcp", name: "git", by: "terminal", manifest: changed.after })

    expect((yield* admit({ kind: "other", name: "x" })).status).toBe(400)
    expect((yield* admit({ kind: "mcp", name: "" })).status).toBe(400)
  }),
)
