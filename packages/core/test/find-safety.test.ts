import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import type { FindAdapters } from "@opencode/core/find/adapters"
import { FindSafety } from "@opencode/core/find/safety"

const NOW = Date.parse("2026-12-10T00:00:00Z")
const base: FindAdapters.Candidate = {
  kind: "mcp",
  name: "a/x",
  description: "",
  source: "mcp-registry",
  sourceUrl: "https://x",
  archived: false,
  installSpec: "",
}
const npm = (version: string | undefined): FindAdapters.Candidate => ({
  ...base,
  mcp: { package: { type: "npm", identifier: "@acme/x", ...(version ? { version } : {}) }, environment: [] },
})
const registry =
  (body: unknown, status = 200): FindAdapters.Fetcher =>
  (url) =>
    Effect.succeed({ status, headers: {}, body: typeof body === "string" ? body : JSON.stringify(body) }).pipe(
      Effect.tap(() => Effect.sync(() => expect(url).toBe("https://registry.npmjs.org/%40acme%2Fx/1.0.0"))),
    )
const run = (candidate: FindAdapters.Candidate, fetcher: FindAdapters.Fetcher) =>
  Effect.runPromise(FindSafety.check(candidate, { fetcher, now: NOW }))
const kinds = (flags: ReadonlyArray<FindSafety.Flag>) => flags.map((flag) => flag.kind)

describe("F11: supply-chain flags", () => {
  test("a pinned npm package with no scripts and a listing in good standing raises nothing", async () => {
    expect(await run(npm("1.0.0"), registry({ bin: "x.js", scripts: { test: "bun test" } }))).toEqual([])
  })

  test("an install script and a deprecation notice come from the registry's record of that exact version", async () => {
    const flags = await run(
      npm("1.0.0"),
      registry({ bin: "x.js", deprecated: "use @acme/y", scripts: { postinstall: "node setup.js" } }),
    )
    expect(kinds(flags)).toEqual(["deprecated", "install-script"])
    expect(flags[1]!.detail).toContain("postinstall: node setup.js")
  })

  test("an npm server without a command blocks, and one listed only on npm says its keys are unknown", async () => {
    expect(await run(npm("1.0.0"), registry({}))).toMatchObject([{ severity: "block", kind: "not-runnable" }])
    expect(kinds(await run({ ...npm("1.0.0"), source: "npm" }, registry({ bin: "x.js" })))).toEqual(["unchecked"])
  })

  test("a package with no version blocks, and is not looked up", async () => {
    const flags = await run(npm(undefined), () => Effect.die("must not be called"))
    expect(flags).toMatchObject([{ severity: "block", kind: "unpinned" }])
  })

  test("a registry that does not answer is a flag, never a clean result", async () => {
    expect(kinds(await run(npm("1.0.0"), registry("", 503)))).toEqual(["unchecked"])
    expect(kinds(await run(npm("1.0.0"), () => Effect.fail({ message: "offline" } as never)))).toEqual(["unchecked"])
    expect(kinds(await run(npm("1.0.0"), registry("not json")))).toEqual(["unchecked"])
  })

  test("archived, long-idle and unlicensed GitHub listings are flagged from the listing alone", async () => {
    const flags = await run(
      { ...base, kind: "skill", source: "github", archived: true, lastPush: "2023-01-01T00:00:00Z" },
      () => Effect.die("no lookup"),
    )
    expect(kinds(flags)).toEqual(["archived", "stale", "no-license"])
    expect(
      await run({ ...base, kind: "skill", source: "github", license: "MIT", lastPush: "2026-11-01T00:00:00Z" }, () =>
        Effect.die("no lookup"),
      ),
    ).toEqual([])
  })
})
