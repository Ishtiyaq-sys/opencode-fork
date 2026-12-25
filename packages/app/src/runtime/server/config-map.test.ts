import { describe, expect, test } from "bun:test"
import type { ConfigEntry } from "@opencode/client/promise"
import { buildConfigUpdatePatch, mapConfigEntriesToWebConfig } from "./config-map"

describe("W2 config mapping", () => {
  test("maps the highest-precedence global document into the web Config view", () => {
    const entries: ConfigEntry[] = [
      {
        type: "document",
        info: { shell: "/bin/sh", username: "first", snapshots: false },
      },
      {
        type: "document",
        info: {
          shell: "/bin/zsh",
          default_agent: "build",
          update: "notify",
          share: "manual",
          username: "dev",
          timezone: "UTC",
          snapshots: true,
          model: { providerID: "anthropic", model: "claude-sonnet" },
          instructions: ["Keep diffs small"],
          experimental: { mcp_pin: true },
        },
      },
      {
        type: "directory",
        path: "/repo/.opencode",
      },
      {
        type: "document",
        info: { shell: "/bin/fish" },
      },
    ]

    expect(mapConfigEntriesToWebConfig(entries)).toEqual({
      shell: "/bin/zsh",
      default_agent: "build",
      update: "notify",
      share: "manual",
      username: "dev",
      timezone: "UTC",
      snapshots: true,
      model: "anthropic/claude-sonnet",
      instructions: ["Keep diffs small"],
      experimental: { mcp_pin: true },
    })
  })

  test("builds V2 patch payloads including null removals and names every unsupported field", () => {
    const ok = buildConfigUpdatePatch({
      shell: "/bin/zsh",
      // oxlint-disable-next-line anti-slop/no-chained-type-assertions, anti-slop/require-safety-comment-for-type-assertion -- null removes the setting, which the web type does not name
      default_agent: null as unknown as string,
      update: "auto",
      share: "disabled",
      username: "alice",
      timezone: "America/New_York",
      snapshots: true,
      experimental: { mcp_pin: true, skill_pin: null, admission: false, mission_state: true },
    })

    expect(ok.unsupported).toEqual([])
    expect(ok.patch).toEqual({
      shell: "/bin/zsh",
      default_agent: null,
      update: "auto",
      share: "disabled",
      username: "alice",
      timezone: "America/New_York",
      snapshots: true,
      experimental: { mcp_pin: true, skill_pin: null, admission: false, mission_state: true },
    })

    const bad = buildConfigUpdatePatch({
      shell: "/bin/bash",
      model: "anthropic/claude",
      mcp: { foo: {} },
      experimental: { mcp_pin: true, unknown_flag: true },
    })

    expect(bad.patch).toEqual({ shell: "/bin/bash", experimental: { mcp_pin: true } })
    expect(bad.unsupported).toEqual(["model", "mcp", "experimental.unknown_flag"])
  })
})
