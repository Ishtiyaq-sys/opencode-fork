import { describe, expect, test } from "bun:test"
import { ArchiveBundle } from "../src/archive-bundle"

describe("ArchiveBundle export/import (E7)", () => {
  test("strips credentials and secret tokens from config, recipes, and notes on export", () => {
    const bundle = ArchiveBundle.exportBundle({
      config: {
        shell: "/bin/zsh",
        api_key: "sk-supersecretkeyvalue12345",
        mcp: {
          homeassistant: {
            url: "http://ha.local:8123/mcp_server/sse",
            headers: { Authorization: "Bearer live-secret-token" },
            note: "uses ghp_abcdefghijklmnopqrstuvwxyz1234",
          },
        },
      },
      skills: [{ name: "apprise-notify", sha256: "abc123" }],
      recipes: [{ name: "release", markdown: "Run checks without Bearer secret123" }],
      memoryNotes: [{ key: "pref", scope: "user", content: "Prefers concise diffs" }],
    })

    expect(bundle.credentialsIncluded).toBe(false)
    expect(bundle.config.api_key).toBeUndefined()
    const mcp = bundle.config.mcp as Record<string, Record<string, unknown>>
    expect(mcp.homeassistant!.headers).toEqual({})
    expect(mcp.homeassistant!.note).toBe("[REDACTED]")
    expect(bundle.recipes[0]!.markdown).toBe("[REDACTED]")
  })

  test("planImportBundle validates JSON and marks every imported skill for mandatory re-scanning", () => {
    const exported = ArchiveBundle.exportBundle({
      config: { shell: "/bin/bash", experimental: { mcp_pin: true } },
      skills: [
        { name: "pdf", sha256: "deadbeef", sourceUrl: "https://example.com/pdf" },
        { name: "apprise-notify", sha256: "cafebabe" },
      ],
      recipes: [{ name: "smoke", markdown: "---\ndescription: smoke\n---\nRun tests" }],
      memoryNotes: [{ key: "style", scope: "project", content: "No else statements" }],
    })

    const plan = ArchiveBundle.planImportBundle(JSON.stringify(exported))
    expect(plan.config).toEqual({ shell: "/bin/bash", experimental: { mcp_pin: true } })
    expect(plan.skillsToScan).toEqual([
      { name: "pdf", sourceUrl: "https://example.com/pdf", sha256: "deadbeef", needsScan: true },
      { name: "apprise-notify", sha256: "cafebabe", needsScan: true },
    ])
    expect(plan.recipes.length).toBe(1)
    expect(plan.memoryNotes.length).toBe(1)

    expect(() => ArchiveBundle.planImportBundle('{"version": 999}')).toThrow()
  })
})
