import { describe, expect, test } from "bun:test"
import { McpPresets } from "../src/mcp/presets"

describe("McpPresets (I8 Activepieces & I9 Home Assistant)", () => {
  test("builds schema-valid Activepieces remote MCP entry with OAuth default or env bearer token", () => {
    const oauthEntry = McpPresets.activepiecesMcpConfig({ baseUrl: "https://flows.example.com" })
    expect(oauthEntry.type).toBe("remote")
    expect(oauthEntry.url).toBe("https://flows.example.com/api/v1/mcp/sse")
    expect(oauthEntry.oauth).toEqual({})
    expect(oauthEntry.codemode).toBe(true)

    const tokenEntry = McpPresets.activepiecesMcpConfig({
      baseUrl: "https://flows.example.com/custom/mcp",
      tokenEnvVar: "ACTIVEPIECES_TOKEN",
    })
    expect(tokenEntry.url).toBe("https://flows.example.com/custom/mcp")
    expect(tokenEntry.headers).toEqual({ Authorization: "Bearer {env:ACTIVEPIECES_TOKEN}" })
    expect(tokenEntry.oauth).toBe(false)
  })

  test("builds schema-valid Home Assistant remote MCP entry with default /mcp_server/sse path and token ref", () => {
    const ha = McpPresets.homeAssistantMcpConfig({ baseUrl: "http://homeassistant.local:8123" })
    expect(ha.type).toBe("remote")
    expect(ha.url).toBe("http://homeassistant.local:8123/mcp_server/sse")
    expect(ha.headers).toEqual({ Authorization: "Bearer {env:HOME_ASSISTANT_TOKEN}" })
    expect(ha.oauth).toBe(false)
    expect(ha.protocol).toBe("auto")
  })

  test("rejects invalid URLs and non-HTTP schemes", () => {
    expect(() => McpPresets.activepiecesMcpConfig({ baseUrl: "not-a-url" })).toThrow()
    expect(() => McpPresets.homeAssistantMcpConfig({ baseUrl: "file:///etc/passwd" })).toThrow()
  })

  test("catalog documents both Activepieces and Home Assistant (Zigbee/MQTT + device_rules)", () => {
    expect(McpPresets.CATALOG.map((item) => item.id)).toEqual(["activepieces", "homeassistant", "graphiti"])
    const haInfo = McpPresets.CATALOG.find((item) => item.id === "homeassistant")!
    expect(haInfo.notes.join(" ")).toContain("Zigbee")
    expect(haInfo.notes.join(" ")).toContain("MQTT")
    expect(haInfo.notes.join(" ")).toContain("device_rules")
  })

  test("Graphiti is only an optional external MCP preset with no sign-in, reached through the generic preset config", () => {
    const info = McpPresets.CATALOG.find((item) => item.id === "graphiti")!
    expect(info.authMode).toBe("none")
    expect(info.notes.join(" ")).toContain("Optional")
    expect(McpPresets.presetConfig("graphiti", "http://localhost:8000")).toMatchObject({ type: "remote", url: "http://localhost:8000/mcp/", oauth: false })
    expect(McpPresets.presetConfig("graphiti", "http://localhost:8000/sse")).toMatchObject({ url: "http://localhost:8000/sse" })
    expect(McpPresets.presetConfig("homeassistant", "http://ha.local:8123")).toEqual(McpPresets.homeAssistantMcpConfig({ baseUrl: "http://ha.local:8123" }))
  })
})
