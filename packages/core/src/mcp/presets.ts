export * as McpPresets from "./presets.js"

import { Mcp } from "@opencode/schema/mcp"
import { Schema } from "effect"

/**
 * Remote MCP server presets (`I8` Activepieces, `I9` Home Assistant).
 *
 * - Activepieces (`I8`): self-hosted `activepieces/activepieces` exposes hundreds of SaaS/mail
 *   integrations behind one remote MCP URL with OAuth or bearer auth.
 * - Home Assistant (`I9`): official Home Assistant MCP Server integration exposes lights,
 *   locks, covers, alarms, and Zigbee/MQTT devices behind `/mcp_server/sse`. Physical and
 *   irreversible calls are guarded by the `device_rules` policy hook (`Y11`/`I5`).
 * - Graphiti (`3.3`): getzep/graphiti's MCP server, for people who want temporal entity graphs.
 *   Optional and external: nothing in core reads it, it is off until added from /apps, and once
 *   added it is an ordinary MCP server under the MCP registry, capability registry, Keel and
 *   permission rules. Nothing is copied into it automatically.
 */

const decodeRemote = Schema.decodeUnknownSync(Mcp.RemoteConfig)

export interface PresetInfo {
  readonly id: "activepieces" | "homeassistant" | "graphiti"
  readonly name: string
  readonly description: string
  readonly defaultPath: string
  readonly authMode: "oauth" | "bearer" | "key" | "none"
  readonly docsUrl: string
  readonly notes: readonly string[]
}

export const CATALOG: readonly PresetInfo[] = [
  {
    id: "activepieces",
    name: "Activepieces",
    description: "Connect hundreds of apps (mail, calendar, CRM, spreadsheets) through one self-hosted MCP server",
    defaultPath: "/api/v1/mcp/sse",
    authMode: "oauth",
    docsUrl: "https://www.activepieces.com/docs/install/overview",
    notes: [
      "Self-host activepieces/activepieces (Docker Compose) and enable its MCP endpoint.",
      "Supports OAuth sign-in via OpenCode's remote MCP OAuth flow or a scoped bearer token.",
    ],
  },
  {
    id: "homeassistant",
    name: "Home Assistant",
    description: "Control home and IoT devices (including Zigbee and MQTT) via the official MCP Server integration",
    defaultPath: "/mcp_server/sse",
    authMode: "bearer",
    docsUrl: "https://www.home-assistant.io/integrations/mcp_server/",
    notes: [
      "Enable the official Model Context Protocol Server integration in Home Assistant.",
      "Zigbee2MQTT, ZHA, and MQTT entities are automatically exposed through Home Assistant.",
      "Enable experimental.device_rules so physical/irreversible calls (locks, covers, alarms) always ask.",
    ],
  },
  {
    id: "graphiti",
    name: "Graphiti",
    description: "Optional temporal knowledge graph of entities and relationships through your own Graphiti MCP server",
    defaultPath: "/mcp/",
    authMode: "none",
    docsUrl: "https://github.com/getzep/graphiti/tree/main/mcp_server",
    notes: [
      "Run getzep/graphiti's mcp_server yourself (it needs its own graph database and model key).",
      "Optional: search, memory, learning and offline work never need it; nothing is sent to it unless a tool call does.",
      "Older servers serve SSE at /sse; give that address instead.",
    ],
  },
]

function normalizeBaseUrl(raw: string, defaultPath: string): string {
  const trimmed = raw.trim()
  if (!URL.canParse(trimmed)) throw new Error(`Invalid MCP server URL: ${raw}`)
  const parsed = new URL(trimmed)
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`MCP server URL must use http:// or https://: ${raw}`)
  }
  if (parsed.pathname === "/" || parsed.pathname === "") {
    parsed.pathname = defaultPath
  }
  return parsed.toString()
}

export function activepiecesMcpConfig(input: {
  readonly baseUrl: string
  readonly tokenEnvVar?: string
  readonly oauth?: {
    readonly client_id?: string
    readonly scope?: string
  }
}): Mcp.RemoteConfig {
  const url = normalizeBaseUrl(input.baseUrl, "/api/v1/mcp/sse")
  const headers = input.tokenEnvVar
    ? { Authorization: `Bearer {env:${input.tokenEnvVar}}` }
    : undefined
  return decodeRemote({
    type: "remote",
    url,
    ...(headers ? { headers, oauth: false as const } : { oauth: input.oauth ?? {} }),
    codemode: true,
    protocol: "auto",
  })
}

export function graphitiMcpConfig(input: { readonly baseUrl: string }): Mcp.RemoteConfig {
  return decodeRemote({
    type: "remote",
    url: normalizeBaseUrl(input.baseUrl, "/mcp/"),
    oauth: false,
    codemode: true,
    protocol: "auto",
  })
}

/** The server config a preset produces for an address. */
export function presetConfig(id: PresetInfo["id"], baseUrl: string): Mcp.RemoteConfig {
  if (id === "activepieces") return activepiecesMcpConfig({ baseUrl })
  if (id === "graphiti") return graphitiMcpConfig({ baseUrl })
  return homeAssistantMcpConfig({ baseUrl })
}

export function homeAssistantMcpConfig(input: {
  readonly baseUrl: string
  readonly tokenEnvVar?: string
}): Mcp.RemoteConfig {
  const url = normalizeBaseUrl(input.baseUrl, "/mcp_server/sse")
  const envName = input.tokenEnvVar?.trim() || "HOME_ASSISTANT_TOKEN"
  return decodeRemote({
    type: "remote",
    url,
    headers: { Authorization: `Bearer {env:${envName}}` },
    oauth: false,
    codemode: true,
    protocol: "auto",
  })
}
