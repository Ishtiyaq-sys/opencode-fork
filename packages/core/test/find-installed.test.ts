import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { ExtensionManifest } from "@opencode/core/extension-manifest"
import type { FindAdapters } from "@opencode/core/find/adapters"
import { FindInstall } from "@opencode/core/find/install"
import { skillRepo } from "./lib/skill-repo"
import { FindInstalled } from "@opencode/core/find/installed"
import { FindUpdates } from "@opencode/core/find/updates"

let home: string
let config: string
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "installed-home-"))
  config = fs.mkdtempSync(path.join(os.tmpdir(), "installed-config-"))
  process.env.OPENCODE_HARNESS_HOME = home
})
afterEach(() => void delete process.env.OPENCODE_HARNESS_HOME)

const COMMIT = "a".repeat(40)
const NEWER = "b".repeat(40)
const reply =
  (routes: Record<string, string>): FindAdapters.Fetcher =>
  (url, headers) => {
    if (url.includes(`/git/trees/${COMMIT}`)) return skillRepo(COMMIT, { "SKILL.md": "# tools\nfine" })(url, headers)
    const hit = Object.entries(routes).find(([part]) => url.includes(part))
    return Effect.succeed({ status: hit ? 200 : 404, headers: {}, body: hit?.[1] ?? "" })
  }
const registry = (latest: string) => ({
  "/commits/": JSON.stringify({ sha: latest }),
  [`/${COMMIT}/SKILL.md`]: "# tools\nfine",
  "registry.npmjs.org/loose-mcp/2.0.0": JSON.stringify({ bin: "cli.js" }),
  "registry.npmjs.org/loose-mcp/latest": JSON.stringify({ version: "2.1.0" }),
})
const skill: FindAdapters.Candidate = {
  kind: "skill",
  name: "pdf-tools",
  description: "",
  source: "github",
  sourceUrl: "https://github.com/acme/pdf-tools",
  license: "MIT",
  archived: false,
  installSpec: "",
}
const server: FindAdapters.Candidate = {
  kind: "mcp",
  name: "a/loose",
  description: "",
  source: "mcp-registry",
  sourceUrl: "https://registry.example/x",
  archived: false,
  installSpec: "",
  mcp: { package: { type: "npm", identifier: "loose-mcp", version: "2.0.0" }, environment: ["API_KEY"] },
}
const run = <A>(effect: Effect.Effect<A, FindInstall.InstallError>) => Effect.runPromise(effect)
const install = async (candidate: FindAdapters.Candidate, secrets?: Record<string, string>) => {
  const card = await run(FindInstall.prepare(candidate, { fetcher: reply(registry(COMMIT)) }))
  return run(FindInstall.place(card.id, { by: "me", configDir: config, ...(secrets ? { secrets } : {}) }))
}

describe("F7: keys go to owner-only files, not the config", () => {
  test("the config points at a file, and the value is nowhere in the config text", async () => {
    const placed = await install(server, { API_KEY: "sk-secret-123" })
    const text = fs.readFileSync(placed.path, "utf8")
    expect(text).not.toContain("sk-secret-123")
    const secret = path.join(home, "secrets", "loose", "API_KEY")
    expect(text).toContain(`{file:${secret}}`)
    expect(fs.readFileSync(secret, "utf8")).toBe("sk-secret-123")
    expect(fs.statSync(secret).mode & 0o777).toBe(0o600)
  })

  test("a variable the server does not read, or an odd name, is refused before anything is written", async () => {
    const card = await run(FindInstall.prepare(server, { fetcher: reply(registry(COMMIT)) }))
    await expect(
      run(FindInstall.place(card.id, { by: "me", configDir: config, secrets: { OTHER: "x" } })),
    ).rejects.toThrow("not a variable")
    expect(fs.existsSync(path.join(config, "opencode.jsonc"))).toBe(false)
    expect(fs.existsSync(path.join(home, "secrets"))).toBe(false)
  })
})

describe("F10: uninstall removes only what find placed, and keeps it in the archive", () => {
  test("a skill folder moves to the archive and leaves the manifest", async () => {
    const placed = await install(skill)
    expect(FindInstalled.list().map((entry) => entry.name)).toEqual(["pdf-tools"])
    const { archive } = await run(FindInstalled.remove("skill", "pdf-tools", { by: "me", configDir: config }))
    expect(fs.existsSync(placed.path)).toBe(false)
    expect(fs.readFileSync(path.join(archive, "skill", "SKILL.md"), "utf8")).toBe("# tools\nfine")
    expect(ExtensionManifest.current().skill).toEqual([])
    expect(FindInstalled.list()).toEqual([])
    expect(fs.readFileSync(path.join(home, "find-installed.jsonl"), "utf8").trim().split("\n")).toHaveLength(2)
  })

  test("a server leaves the config with its other content kept, and its secrets move to the archive", async () => {
    fs.writeFileSync(path.join(config, "opencode.jsonc"), '{\n  // mine\n  "shell": "/bin/zsh"\n}\n')
    await install(server, { API_KEY: "sk-1" })
    const { archive } = await run(FindInstalled.remove("mcp", "loose", { by: "me", configDir: config }))
    const text = fs.readFileSync(path.join(config, "opencode.jsonc"), "utf8")
    expect(text).toContain("// mine")
    expect(text).not.toContain("loose")
    expect(fs.readFileSync(path.join(archive, "secrets", "API_KEY"), "utf8")).toBe("sk-1")
    expect(fs.readFileSync(path.join(archive, "config-before.jsonc"), "utf8")).toContain("loose")
    expect(fs.existsSync(path.join(home, "secrets", "loose"))).toBe(false)
    expect(ExtensionManifest.current().mcp).toEqual([])
  })

  test("something not placed through find is refused", async () => {
    await expect(run(FindInstalled.remove("skill", "mine", { by: "me", configDir: config }))).rejects.toThrow(
      "not installed through find",
    )
  })
})

describe("F9: the update report says what moved and changes nothing", () => {
  test("a skill behind its repository and a pinned package behind npm are reported newer", async () => {
    await install(skill)
    await install(server)
    const before = fs.readdirSync(config)
    const reports = await Effect.runPromise(FindUpdates.report({ fetcher: reply(registry(NEWER)) }))
    expect(reports.map((item) => [item.name, item.status])).toEqual([
      ["pdf-tools", "newer"],
      ["loose", "newer"],
    ])
    expect(reports[1]!.detail).toBe("loose-mcp@2.0.0 is behind 2.1.0")
    expect(fs.readdirSync(config)).toEqual(before)
  })

  test("a repository still at the placed commit is current, and a failed lookup is unknown, not current", async () => {
    await install(skill)
    expect((await Effect.runPromise(FindUpdates.report({ fetcher: reply(registry(COMMIT)) })))[0]).toMatchObject({
      status: "current",
    })
    expect((await Effect.runPromise(FindUpdates.report({ fetcher: reply({}) })))[0]).toMatchObject({
      status: "unknown",
    })
  })

  test("only a pinned npx command can be compared", () => {
    expect(FindUpdates.npmPackage(["npx", "-y", "@acme/x@1.2.3"])).toEqual({ name: "@acme/x", version: "1.2.3" })
    expect(FindUpdates.npmPackage(["npx", "-y", "loose"])).toBeUndefined()
    expect(FindUpdates.npmPackage(["uvx", "x==1"])).toBeUndefined()
  })
})
