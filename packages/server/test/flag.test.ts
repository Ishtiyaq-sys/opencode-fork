import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Flag } from "@opencode/core/flag"
import { ConfigFlag } from "@opencode/schema/config/flag"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

/** Requests the flags of a fresh location, written with `project` as its opencode.json, on a server of `channel`. */
const request = (input: { channel: "dev" | "latest"; overrides?: string; project?: object; path?: string }) =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-flag-endpoint-")))
    const global = path.join(tmp.path, "global")
    const project = path.join(tmp.path, "project")
    yield* Effect.promise(() => fs.mkdir(global))
    yield* Effect.promise(() => fs.mkdir(project))
    if (input.project)
      yield* Effect.promise(() => Bun.write(path.join(project, "opencode.json"), JSON.stringify(input.project)))
    const handler = yield* ServerFetch.make({
      app: { channel: input.channel, version: "test" },
      database: { path: ":memory:" },
      config: { directory: global, claude: false },
      fs: { filewatcher: false },
      models: { fetch: false },
    }).pipe(Effect.provideService(Flag.Overrides, input.overrides))
    const url = new URL(input.path ?? "/api/experimental/flag", "http://opencode.local")
    url.searchParams.set("location[directory]", project)
    const response = yield* Effect.promise(() => handler(new Request(url)))
    return { status: response.status, body: yield* Effect.promise(() => response.json()), project }
  })

it.live("reports full_codemode on by default in dev builds", () =>
  Effect.gen(function* () {
    const result = yield* request({ channel: "dev" })
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      location: expect.objectContaining({ directory: result.project }),
      data: {
        full_codemode: true,
        mcp_apps: true,
        env_secrets: false,
        sidebar_multi_select: true,
      },
    })
  }),
)

it.live("reports full_codemode off by default in releases", () =>
  Effect.gen(function* () {
    const result = yield* request({ channel: "latest" })
    expect(result.body.data).toMatchObject({
      full_codemode: false,
      mcp_apps: false,
      env_secrets: false,
      sidebar_multi_select: false,
    })
  }),
)

it.live("follows the project's opencode.json", () =>
  Effect.gen(function* () {
    const on = yield* request({ channel: "latest", project: { experimental: { full_codemode: true } } })
    const off = yield* request({ channel: "dev", project: { experimental: { full_codemode: false } } })
    expect(on.body.data).toMatchObject({
      full_codemode: true,
      mcp_apps: false,
      env_secrets: false,
      sidebar_multi_select: false,
    })
    expect(off.body.data).toMatchObject({
      full_codemode: false,
      mcp_apps: true,
      env_secrets: false,
      sidebar_multi_select: true,
    })
  }),
)

it.live("lets OPENCODE_FLAGS override config", () =>
  Effect.gen(function* () {
    const on = yield* request({
      channel: "latest",
      overrides: "full_codemode",
      project: { experimental: { full_codemode: false } },
    })
    const off = yield* request({ channel: "dev", overrides: "-full_codemode" })
    expect(on.body.data).toMatchObject({
      full_codemode: true,
      mcp_apps: false,
      env_secrets: false,
      sidebar_multi_select: false,
    })
    expect(off.body.data).toMatchObject({
      full_codemode: false,
      mcp_apps: true,
      env_secrets: false,
      sidebar_multi_select: true,
    })
  }),
)

it.live("only reports allowlisted flags", () =>
  Effect.gen(function* () {
    const result = yield* request({ channel: "dev", overrides: "all" })
    expect(Object.keys(result.body.data)).toEqual([...ConfigFlag.ui])
  }),
)

it.live("reports what each switch needs, and what decided it", () =>
  Effect.gen(function* () {
    // In a release build Team mode is off, so a switch that needs it reads as off whatever its own setting says.
    const result = yield* request({ channel: "latest", overrides: "safe_undo", path: "/api/experimental/flag/state" })
    expect(Object.keys(result.body.data)).toEqual(expect.arrayContaining(["orchestration", "safe_undo", "capability_cards"]))
    expect(result.body.data.orchestration).toEqual({ enabled: false, source: "default", requires: [] })
    expect(result.body.data.safe_undo).toEqual({ enabled: false, source: "requires", requires: ["orchestration"] })
  }),
)
