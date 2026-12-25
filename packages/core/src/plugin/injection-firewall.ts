export * as InjectionFirewallPlugin from "./injection-firewall.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Stream } from "effect"
import { Bus } from "../bus.js"
import { SessionEvent } from "../session/event.js"
import { Flag } from "../flag.js"
import { McpTool } from "../tool/mcp.js"
import { Mcp } from "../mcp/index.js"
import { Untrusted } from "../policy/untrusted.js"
import { OrchestrationGuard } from "../orchestration/guard.js"
import { Provenance } from "../policy/provenance.js"
import { Tool } from "@opencode/schema/tool"

/**
 * `S5`: content is untrusted by its source (web tools and every MCP tool). Once a session has read some, its outbound or
 * irreversible actions are moved from allow to ask in the single policy point, including ones the user saved as "always
 * allow", and settle as deny when nobody is there to ask. The taint lives in this process and ends with it, like a run.
 */
const texts = (content: Tool.Result["content"]) =>
  typeof content === "string" ? [content] : (content ?? []).flatMap((item) => (item.type === "text" ? [item.text] : []))

const handoffMarked = (content: Tool.Result["content"]) => texts(content).some((text) => OrchestrationGuard.markers(text).length > 0)

/** Wraps each text part of a result (images and other parts pass through as they are). */
export const wrapContent = (content: Tool.Result["content"], source: string, kind: Provenance.Kind): Tool.Result["content"] => {
  const one = (text: string) => (Provenance.isWrapped(text) ? text : Provenance.wrap({ source, kind, text }))
  if (typeof content === "string") return one(content)
  if (content === undefined) return undefined
  return content.map((item) => (item.type === "text" ? { ...item, text: one(item.text) } : item))
}

export const Plugin = define({
  id: "opencode.policy.injection-firewall",
  effect: (ctx) =>
    Effect.gen(function* () {
      const flags = yield* Flag.Service
      const mcp = yield* Mcp.Service
      // The tool that first tainted each session.
      const tainted = new Map<string, string>()
      const names = mcp.tools().pipe(Effect.map((tools) => new Set(tools.map((tool) => McpTool.name(tool.server, tool.name)))))
      // `X10`: a session that continues a tainted one starts tainted; the handoff carries what the earlier part read.
      const bus = yield* Bus.Service
      yield* bus.subscribe(SessionEvent.Continued).pipe(
        Stream.runForEach((event) =>
          Effect.sync(() => {
            const source = tainted.get(event.data.from)
            if (source !== undefined) tainted.set(event.data.sessionID, source)
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )

      yield* ctx.tool.hook("execute.after", (event) =>
        Effect.gen(function* () {
          if (!(yield* flags.enabled("injection_firewall"))) return
          const mcpNames = yield* names
          const source = Untrusted.isSource(event.tool, mcpNames)
          // A source's error text is the outside server's words too.
          if (event.status === "error") {
            if (source) event.error = new Tool.Error({ message: Provenance.wrap({ source: event.tool, kind: mcpNames.has(event.tool) ? "mcp_result" : "tool_result", text: event.error.message }) })
            return
          }
          if (source && !tainted.has(event.sessionID)) tainted.set(event.sessionID, event.tool)
          // `§9.1`: outside content reaches the model inside a typed provenance boundary. A subagent's handoff is the
          // agent's own words unless it carries instruction-like text, which it may have copied from what it read.
          const kind: Provenance.Kind | undefined = source
            ? mcpNames.has(event.tool)
              ? "mcp_result"
              : event.tool === "websearch" || event.tool === "extension_search"
                ? "search_result"
                : "tool_result"
            : event.tool === "subagent" && handoffMarked(event.result.content)
              ? "agent_handoff"
              : undefined
          if (!kind) return
          const content = wrapContent(event.result.content, event.tool, kind)
          if (content !== event.result.content) event.result = { ...event.result, content }
        }),
      )
      yield* ctx.permission.hook("evaluate", (event) =>
        Effect.gen(function* () {
          const source = tainted.get(event.sessionID)
          if (event.effect !== "allow" || source === undefined) return
          if (!(yield* flags.enabled("injection_firewall"))) return
          if (!Untrusted.isOutbound(event.action, yield* names)) return
          event.effect = "ask"
          event.message = Untrusted.reason(source, event.action)
        }),
      )
    }),
})
