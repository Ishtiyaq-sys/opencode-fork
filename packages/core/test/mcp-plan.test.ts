import { describe, expect, test } from "bun:test"
import { FindAdapters } from "@opencode/core/find/adapters"
import { McpPlan } from "@opencode/core/find/mcp-plan"

const page = (server: unknown) => FindAdapters.parseMcpRegistryPage({ servers: [{ server }] }).candidates[0]!

describe("I3: a registry entry becomes a planned config entry, and nothing is written", () => {
  test("an npm package runs through npx at its pinned version, and its variables are listed without values", () => {
    const planned = McpPlan.plan(
      page({
        name: "io.github.acme/Sqlite Server",
        packages: [{ registryType: "npm", identifier: "@acme/sqlite-mcp", version: "1.2.3", environmentVariables: [{ name: "DB_PATH" }] }],
      }),
    )
    expect(planned).toEqual({ ok: true, name: "sqlite-server", config: { type: "local", command: ["npx", "-y", "@acme/sqlite-mcp@1.2.3"] }, environment: ["DB_PATH"] })
  })

  test("a pypi package uses uvx, and a remote entry needs https", () => {
    expect(McpPlan.plan(page({ name: "a/py", packages: [{ registryType: "pypi", identifier: "py-mcp", version: "0.4" }] }))).toMatchObject({
      ok: true,
      config: { command: ["uvx", "py-mcp==0.4"] },
    })
    expect(McpPlan.plan(page({ name: "a/remote", remotes: [{ type: "streamable-http", url: "https://mcp.example.com/mcp" }] }))).toMatchObject({
      ok: true,
      config: { type: "remote", url: "https://mcp.example.com/mcp" },
    })
    expect(McpPlan.plan(page({ name: "a/plain", remotes: [{ type: "sse", url: "http://insecure.example.com" }] }))).toMatchObject({ ok: false })
  })

  test("a container image or an entry with nothing to run is reported, not guessed", () => {
    expect(McpPlan.plan(page({ name: "a/img", packages: [{ registryType: "oci", identifier: "ghcr.io/a/img" }] }))).toMatchObject({
      ok: false,
      reason: 'Packages of type "oci" are not installed automatically.',
    })
    expect(McpPlan.plan(page({ name: "a/none" }))).toMatchObject({ ok: false })
  })
})
