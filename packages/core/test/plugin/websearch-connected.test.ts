import { expect, test } from "bun:test"
import { WebSearchConnected } from "@opencode/core/plugin/websearch/connected"

const tool = (server: string, name: string, description: string, field = "query") => WebSearchConnected.searchesWeb({ server, name, description, inputSchema: { type: "object", properties: { [field]: {} } } })

test("a web search is told from a search of something else", () => {
  expect([tool("unlimited-search", "search_web", "Live web search"), tool("tavily", "tavily_search", "Search the web")]).toEqual([true, true])
  expect([tool("mail", "search_threads", "Search mail"), tool("chrome", "web_click", "Click"), tool("docs", "search_docs", "Search the docs"), tool("x", "web_search", "Search", "q")]).toEqual([false, false, false, false])
})

test("markdown links and JSON rows are read, and a sentence is no result", () => {
  expect(WebSearchConnected.parse("### [One](https://a.example/1)\nFirst text\n\n### [Two](https://b.example/2)\nSecond")).toEqual([
    { url: "https://a.example/1", title: "One", content: "First text", time: {} },
    { url: "https://b.example/2", title: "Two", content: "Second", time: {} },
  ])
  expect(WebSearchConnected.parse('{"results":[{"link":"https://c.example","title":"Three","snippet":"S"},{"title":"no address"}]}')).toEqual([{ url: "https://c.example", title: "Three", content: "S", time: {} }])
  expect(WebSearchConnected.parse("No results found for query: 'x'")).toEqual([])
})
