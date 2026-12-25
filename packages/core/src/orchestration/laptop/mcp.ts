export * as LaptopMcp from "./mcp.js"

import crypto from "crypto"
import { createServer } from "http"
import { Effect, Option, Schema, Scope } from "effect"
import { LaptopAudit } from "./audit.js"
import { LaptopInput } from "./input.js"
import { LaptopLadder } from "./ladder.js"
import { LaptopPanic } from "./panic.js"
import { LaptopRisk } from "./risk.js"
import { LaptopVision } from "./vision.js"
import { LaptopWorkspace } from "./workspace.js"

/**
 * Bidirectional MCP bridge for Laptop Mode (`D5`):
 * - **MCP Out (`createMcpServer` / `serveLoopback`):** Exposes laptop workspace tools over JSON-RPC 2.0 MCP so an
 *   outside MCP client can start, observe, and drive a workspace under the **exact same** panic, risk, and human
 *   approval rules as in-session calls (unapproved calls are always denied).
 * - **MCP In (`consumeMcpTool`):** Calls external MCP servers as an `L1.5` higher-level control layer while ALWAYS
 *   treating every byte of MCP output as untrusted (`G6` taint scan + secret redaction).
 */

export const JsonRpcRequest = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Union([Schema.String, Schema.Number]),
  method: Schema.String,
  params: Schema.optionalKey(Schema.Unknown),
})
export type JsonRpcRequest = typeof JsonRpcRequest.Type

export interface JsonRpcResponse {
  readonly jsonrpc: "2.0"
  readonly id: string | number
  readonly result?: unknown
  readonly error?: { readonly code: number; readonly message: string }
}

const decodeRpc = Schema.decodeUnknownOption(Schema.fromJsonString(JsonRpcRequest))

export interface McpToolSpec {
  readonly name: string
  readonly description: string
  readonly inputSchema: Readonly<Record<string, unknown>>
}

export const WORKSPACE_MCP_TOOLS: ReadonlyArray<McpToolSpec> = [
  {
    name: "laptop_workspace_start",
    description: "Start an isolated laptop workspace (requires explicit human approval).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, size: { type: "string" }, profile: { type: "string" } },
    },
  },
  {
    name: "laptop_workspace_status",
    description: "Inspect status and capability manifest of an active laptop workspace.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "laptop_workspace_observe",
    description: "Read the accessibility tree of an active laptop workspace (output is untrusted & secret-redacted).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, app: { type: "string" }, depth: { type: "number" } },
      required: ["id"],
    },
  },
  {
    name: "laptop_workspace_input",
    description: "Send a pointer or keyboard action into an active workspace (requires explicit approval).",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, action: { type: "object" } },
      required: ["id", "action"],
    },
  },
  {
    name: "laptop_workspace_stop",
    description: "Stop and clean up an active laptop workspace.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
]

export interface McpApprovalRequest {
  readonly tool: string
  readonly arguments: Readonly<Record<string, unknown>>
  readonly riskCategory?: string
}

export interface McpServerOptions {
  readonly createWorkspace: (opts: LaptopWorkspace.CreateOptions) => Effect.Effect<LaptopWorkspace.Workspace, LaptopVision.VisionError, Scope.Scope>
  /** Every MCP tool call must pass this approval gate (default: deny all). */
  readonly approve: (req: McpApprovalRequest) => Effect.Effect<boolean>
  readonly maxWorkspaces?: number
}

/**
 * Creates a JSON-RPC 2.0 MCP server exposing laptop workspace tools under the exact same approval, panic, and taint
 * rules as the in-session laptop plugin (`D5`).
 */
export const createMcpServer = (options: McpServerOptions) => {
  const pool = LaptopWorkspace.createPool({ maxConcurrent: options.maxWorkspaces ?? 2 })

  const handleRequest = (req: JsonRpcRequest): Effect.Effect<JsonRpcResponse> =>
    Effect.gen(function* () {
      if (req.method === "initialize") {
        return {
          jsonrpc: "2.0" as const,
          id: req.id,
          result: {
            protocolVersion: "2024-11-05",
            serverInfo: { name: "opencode-laptop-mcp", version: "1.0.0" },
            capabilities: { tools: {} },
          },
        }
      }
      if (req.method === "tools/list") {
        return { jsonrpc: "2.0" as const, id: req.id, result: { tools: WORKSPACE_MCP_TOOLS } }
      }
      if (req.method !== "tools/call") {
        return { jsonrpc: "2.0" as const, id: req.id, error: { code: -32601, message: `Unknown method: ${req.method}` } }
      }

      if (LaptopPanic.engaged()) {
        return { jsonrpc: "2.0" as const, id: req.id, error: { code: -32001, message: LaptopPanic.REFUSAL } }
      }

      const params = (typeof req.params === "object" && req.params !== null ? req.params : {}) as {
        readonly name?: string
        readonly arguments?: Record<string, unknown>
      }
      const toolName = String(params.name ?? "")
      const args = (typeof params.arguments === "object" && params.arguments !== null ? params.arguments : {}) as Record<string, unknown>
      if (!WORKSPACE_MCP_TOOLS.some((t) => t.name === toolName)) {
        return { jsonrpc: "2.0" as const, id: req.id, error: { code: -32602, message: `Unknown tool: ${toolName}` } }
      }

      const classified = LaptopRisk.classify({ tool: toolName, input: args })
      const approved = yield* options.approve({
        tool: toolName,
        arguments: args,
        ...(classified ? { riskCategory: classified.category } : {}),
      })
      if (!approved) {
        return {
          jsonrpc: "2.0" as const,
          id: req.id,
          error: { code: -32003, message: `Approval denied for MCP tool "${toolName}"` },
        }
      }

      if (toolName === "laptop_workspace_start") {
        const spawned = yield* pool
          .spawn(options.createWorkspace, {
            ...(typeof args.id === "string" ? { id: args.id } : {}),
            ...(typeof args.size === "string" ? { size: args.size } : {}),
          })
          .pipe(
            Effect.flatMap((entry) => entry.workspace.status().pipe(Effect.map((status) => ({ entry, status })))),
            Effect.map(({ entry, status }) => ({ ok: true as const, text: JSON.stringify({ id: entry.id, cdpPort: entry.cdpPort, status }) })),
            Effect.catch((error) => Effect.succeed({ ok: false as const, message: error.message })),
          )
        return spawned.ok
          ? { jsonrpc: "2.0" as const, id: req.id, result: { content: [{ type: "text", text: LaptopAudit.redactText(spawned.text) }] } }
          : { jsonrpc: "2.0" as const, id: req.id, error: { code: -32000, message: spawned.message } }
      }

      const id = String(args.id ?? "")
      const entry = pool.get(id)
      if (!entry) {
        return { jsonrpc: "2.0" as const, id: req.id, error: { code: -32004, message: `Workspace "${id}" not found` } }
      }

      if (toolName === "laptop_workspace_status") {
        const status = yield* entry.workspace.status()
        return {
          jsonrpc: "2.0" as const,
          id: req.id,
          result: { content: [{ type: "text", text: LaptopAudit.redactText(JSON.stringify(status)) }] },
        }
      }

      if (toolName === "laptop_workspace_observe") {
        const observed = yield* entry.workspace
          .observeTree(typeof args.app === "string" ? args.app : undefined, typeof args.depth === "number" ? args.depth : undefined)
          .pipe(
            Effect.map((nodes) => {
              const rawText = LaptopAudit.redactText(JSON.stringify(nodes))
              const scan = LaptopRisk.scanUntrusted(rawText)
              return { ok: true as const, rawText, scan }
            }),
            Effect.catch((error) => Effect.succeed({ ok: false as const, message: error.message })),
          )
        return observed.ok
          ? {
              jsonrpc: "2.0" as const,
              id: req.id,
              result: {
                content: [{ type: "text", text: observed.rawText }],
                untrusted: true,
                tainted: observed.scan.tainted,
                taintMarkers: observed.scan.markers,
              },
            }
          : { jsonrpc: "2.0" as const, id: req.id, error: { code: -32000, message: observed.message } }
      }

      if (toolName === "laptop_workspace_input") {
        const action = args.action as LaptopInput.Action | undefined
        if (!action || typeof action !== "object") {
          return { jsonrpc: "2.0" as const, id: req.id, error: { code: -32602, message: "Missing action object" } }
        }
        const ran = yield* entry.workspace.input(action).pipe(
          Effect.map((driver) => ({ ok: true as const, driver })),
          Effect.catch((error) => Effect.succeed({ ok: false as const, message: error.message })),
        )
        return ran.ok
          ? { jsonrpc: "2.0" as const, id: req.id, result: { content: [{ type: "text", text: `performed via ${ran.driver}` }] } }
          : { jsonrpc: "2.0" as const, id: req.id, error: { code: -32000, message: ran.message } }
      }

      yield* pool.destroy(id)
      return { jsonrpc: "2.0" as const, id: req.id, result: { content: [{ type: "text", text: `stopped ${id}` }] } }
    })

  /** Serves the MCP JSON-RPC endpoint on loopback HTTP behind a required Bearer token (`D5`). */
  const serveLoopback = () =>
    Effect.gen(function* () {
      const token = crypto.randomBytes(16).toString("hex")
      const server = createServer((req, res) => {
        if (req.method !== "POST" || req.url !== "/mcp") {
          res.writeHead(404).end()
          return
        }
        if (req.headers.authorization !== `Bearer ${token}`) {
          res.writeHead(401).end()
          return
        }
        const chunks: Buffer[] = []
        req.on("data", (chunk: Buffer) => chunks.push(chunk))
        req.on("end", () => {
          const decoded = decodeRpc(Buffer.concat(chunks).toString("utf8"))
          if (Option.isNone(decoded)) {
            res.writeHead(400, { "content-type": "application/json" }).end(
              JSON.stringify({ jsonrpc: "2.0", id: 0, error: { code: -32700, message: "Invalid JSON-RPC request" } }),
            )
            return
          }
          Effect.runPromise(handleRequest(decoded.value)).then(
            (reply) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply)),
            (err) =>
              res.writeHead(500, { "content-type": "application/json" }).end(
                JSON.stringify({ jsonrpc: "2.0", id: decoded.value.id, error: { code: -32603, message: String(err) } }),
              ),
          )
        })
      })
      const port = yield* Effect.acquireRelease(
        Effect.promise(
          () =>
            new Promise<number>((resolve) =>
              server.listen(0, "127.0.0.1", () => {
                const addr = server.address()
                resolve(typeof addr === "object" && addr ? addr.port : 0)
              }),
            ),
        ),
        () =>
          Effect.gen(function* () {
            yield* pool.destroyAll()
            yield* Effect.promise(() => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve()))))
          }),
      )
      return { url: `http://127.0.0.1:${port}/mcp`, token, port }
    })

  return {
    handleRequest,
    serveLoopback,
    pool,
  }
}

/**
 * Consumes an external MCP server tool as an `L1.5` higher-level control layer (`D5`, `D2`) while ALWAYS treating
 * every byte of MCP output as untrusted (`G6` injection scan + secret redaction).
 */
export const consumeMcpTool = <E extends { readonly message: string }>(input: {
  readonly server: string
  readonly tool: string
  readonly call: () => Effect.Effect<string, E>
}) =>
  LaptopLadder.climb([
    {
      layer: "L1.5",
      label: `mcp:${input.server}.${input.tool}`,
      run: input.call().pipe(
        Effect.map((raw) => {
          const text = LaptopAudit.redactText(raw)
          const scan = LaptopRisk.scanUntrusted(text)
          return {
            server: input.server,
            tool: input.tool,
            text,
            untrusted: true as const,
            tainted: scan.tainted,
            taintMarkers: scan.markers,
          }
        }),
      ),
    },
  ])
