import { describe, expect, test } from "bun:test"
import { EnvironmentScan } from "@opencode/core/integration/environment-scan"

const machine = (over: Partial<EnvironmentScan.Machine> = {}): EnvironmentScan.Machine => ({
  platform: "linux",
  arch: "x64",
  tools: [{ id: "git", found: true }, { id: "gh", found: true }, { id: "uv", found: false }],
  servers: [],
  keys: [],
  ...over,
})

describe("EnvironmentScan", () => {
  test("probes Ollama and LM Studio model lists; a closed port reads as down", async () => {
    const fetcher = async (url: string) => {
      if (url.endsWith("/api/tags")) return new Response(JSON.stringify({ models: [{ name: "llama3.2:3b" }, { name: "qwen3:8b" }] }))
      throw new Error("ECONNREFUSED")
    }
    const [ollama, lmstudio] = await EnvironmentScan.probeServers(fetcher)
    expect(ollama).toMatchObject({ id: "ollama", up: true, models: ["llama3.2:3b", "qwen3:8b"], baseURL: "http://127.0.0.1:11434/v1" })
    expect(lmstudio).toMatchObject({ id: "lmstudio", up: false, models: [] })
  })

  test("proposes the flag, a running local server not yet configured, and missing tools the project needs", () => {
    const servers = [{ id: "ollama" as const, name: "Ollama", baseURL: "http://127.0.0.1:11434/v1", up: true, models: ["qwen3:8b"] }]
    const proposals = EnvironmentScan.propose({
      machine: machine({ servers }),
      profile: { requirements: [{ tool: "uv" }, { tool: "git" }] as never, recommendations: [] },
      providers: [],
      workspaceIntel: false,
    })
    expect(proposals.map((p) => p.id)).toEqual(["flag:workspace_intel", "model:ollama", "tool:uv"])
    expect(proposals[2]!.command).toContain("astral.sh")
    // python is satisfied by python3 on PATH.
    expect(EnvironmentScan.propose({ machine: machine({ tools: [{ id: "python3", found: true }, { id: "gh", found: true }] }), profile: { requirements: [{ tool: "python" }] as never, recommendations: [] }, providers: [], workspaceIntel: true })).toEqual([])
    // Already configured / already on: nothing proposed.
    expect(EnvironmentScan.propose({ machine: machine({ servers }), providers: ["ollama"], workspaceIntel: true })).toEqual([])
  })

  test("merge deep-merges only the chosen patches into one write", () => {
    const proposals: EnvironmentScan.Proposal[] = [
      { id: "a", title: "A", reason: "", patch: { experimental: { workspace_intel: true } } },
      { id: "b", title: "B", reason: "", patch: { experimental: { orchestration: true }, providers: { x: { name: "X" } } } },
      { id: "c", title: "C", reason: "", command: "do it" },
      { id: "d", title: "D", reason: "", patch: { theme: "nord" } },
    ]
    expect(EnvironmentScan.merge(proposals, ["a", "b", "c"])).toEqual({ experimental: { workspace_intel: true, orchestration: true }, providers: { x: { name: "X" } } })
  })

  test("scan finds tools on this machine with versions and never reports key values", async () => {
    const m = await EnvironmentScan.scan(async () => { throw new Error("offline") })
    expect(m.tools.find((t) => t.id === "git")).toMatchObject({ found: true })
    expect(m.keys.every((k) => /^[A-Z_]+$/.test(k))).toBe(true)
  })
})

test("macOS install stubs with nothing behind them are not run", () => {
  const none = () => false
  expect(EnvironmentScan.macStub("git", "/usr/bin/git", "darwin", none)).toBe(true)
  expect(EnvironmentScan.macStub("python3", "/usr/bin/python3", "darwin", (p) => p.startsWith("/Library/Developer/CommandLineTools"))).toBe(false)
  expect(EnvironmentScan.macStub("git", "/opt/homebrew/bin/git", "darwin", none)).toBe(false)
  expect(EnvironmentScan.macStub("git", "/usr/bin/git", "linux", none)).toBe(false)
})
