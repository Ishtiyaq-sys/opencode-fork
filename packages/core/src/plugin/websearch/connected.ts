export * as WebSearchConnected from "./connected.js"

import { define } from "@opencode/plugin/effect/plugin"
import { isRecord } from "@opencode/util/record"
import { Effect } from "effect"
import { Mcp } from "../../mcp/index.js"
import { WebSearch } from "../../websearch.js"
import { WebSearchMcp } from "./mcp.js"

/** An MCP tool that searches the web by a `query`; a search of code, documents or mail is something else. */
export const searchesWeb = (tool: { readonly server: string; readonly name: string; readonly description?: string; readonly inputSchema?: unknown }) => {
  const properties = isRecord(tool.inputSchema) && isRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : {}
  return "query" in properties && /search/i.test(tool.name) && /\b(?:web|internet)\b/i.test(`${tool.server} ${tool.name} ${tool.description ?? ""}`.replace(/[_-]/g, " "))
}

const field = (row: Readonly<Record<string, unknown>>, ...names: ReadonlyArray<string>) => names.map((name) => row[name]).find((value): value is string => typeof value === "string" && value !== "")

/** Search servers answer with JSON rows or with markdown links, each followed by its snippet. */
export const parse = (text: string): ReadonlyArray<WebSearch.Result> => {
  const json = (() => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return undefined
    }
  })()
  const rows = Array.isArray(json) ? json : isRecord(json) && Array.isArray(json.results) ? json.results : undefined
  if (rows)
    return rows.filter(isRecord).flatMap((row) => {
      const url = field(row, "url", "link", "href")
      const title = field(row, "title", "name")
      const content = field(row, "content", "snippet", "description", "text")
      return url && URL.canParse(url) ? [{ url, ...(title ? { title } : {}), ...(content ? { content } : {}), time: {} }] : []
    })
  const links = [...text.matchAll(/\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)]+)\)/g)]
  return links.map((link, index) => {
    const content = text.slice(link.index + link[0].length, links[index + 1]?.index).replace(/[#\s]+$/, "").trim()
    return { url: link[2]!, title: link[1]!, ...(content ? { content } : {}), time: {} }
  })
}

export const Plugin = define({
  id: "opencode.websearch.connected",
  effect: Effect.fn("WebSearch.connected")(function* () {
    const mcp = yield* Mcp.Service
    const websearch = yield* WebSearch.Service
    yield* websearch.transform((editor) =>
      editor.add({
        id: WebSearch.Connected,
        name: "Connected search",
        standby: true,
        execute: (input) =>
          Effect.gen(function* () {
            const said: string[] = []
            for (const tool of (yield* mcp.tools()).filter(searchesWeb)) {
              const answer = yield* mcp.callTool({ server: tool.server, name: tool.name, args: { query: input.query } }).pipe(Effect.timeout("25 seconds"), Effect.result)
              if (answer._tag === "Failure") {
                said.push(`${tool.server}: ${String(answer.failure)}`)
                continue
              }
              const text = answer.success.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")
              const results = answer.success.isError ? [] : parse(text)
              if (results.length > 0) return results
              said.push(`${tool.server}: ${text.slice(0, 200)}`)
            }
            return yield* new WebSearchMcp.ToolError({ message: said.join("; ") || "No connected MCP server searches the web" })
          }),
      }),
    )
  }),
})
