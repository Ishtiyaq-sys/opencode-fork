export * as EnvironmentScan from "./environment-scan.js"

import fs from "node:fs"
import type { ProjectDetect } from "./project-detect.js"

/**
 * Items `2.5A` setup and `2.5B` models: what this machine has (tools on PATH with versions, local model servers and
 * the models they serve, which provider keys are set: names only, never values), and the setup proposals that follow
 * from it and the project profile. A proposal either carries a config patch (applied together in one config write,
 * so a setup either lands whole or not at all) or a command the person runs. Nothing here installs or writes.
 */

export interface Tool {
  readonly id: string
  readonly found: boolean
  readonly version?: string
  readonly path?: string
}

export interface ModelServer {
  readonly id: "ollama" | "lmstudio"
  readonly name: string
  readonly baseURL: string
  readonly up: boolean
  readonly models: ReadonlyArray<string>
  /** Round trip of the model list call, as a rough liveness probe. */
  readonly latencyMs?: number
}

export interface Machine {
  readonly platform: string
  readonly arch: string
  readonly tools: ReadonlyArray<Tool>
  readonly servers: ReadonlyArray<ModelServer>
  /** Provider key variables that are set (names only). */
  readonly keys: ReadonlyArray<string>
}

export interface Proposal {
  readonly id: string
  readonly title: string
  readonly reason: string
  /** A config patch; proposals with patches are merged into one config write. */
  readonly patch?: Record<string, unknown>
  /** A command the person runs themselves (installs are never run for them). */
  readonly command?: string
}

const TOOLS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["git", ["--version"]], ["gh", ["--version"]], ["node", ["--version"]], ["bun", ["--version"]], ["python3", ["--version"]],
  ["uv", ["--version"]], ["docker", ["--version"]], ["podman", ["--version"]], ["ffmpeg", ["-version"]], ["typst", ["--version"]],
  ["pandoc", ["--version"]], ["playwright", ["--version"]], ["cargo", ["--version"]], ["go", ["version"]], ["java", ["-version"]],
]
const KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "MISTRAL_API_KEY", "COMPOSIO_API_KEY", "GH_TOKEN", "GITHUB_TOKEN"]

const version = (text: string) => text.match(/\d+\.\d+(?:\.\d+)?/)?.[0]

/**
 * macOS ships stubs in /usr/bin that open an install dialog when run. A stub with nothing installed behind it counts as
 * missing and is never run. shortcut: checks the default install folders only; widen if a custom Xcode path shows up.
 */
export function macStub(id: string, where: string, platform: string = process.platform, exists = (p: string) => fs.existsSync(p)): boolean {
  if (platform !== "darwin" || where !== `/usr/bin/${id}`) return false
  if (id === "java") return !exists("/Library/Java/JavaVirtualMachines") || fs.readdirSync("/Library/Java/JavaVirtualMachines").length === 0
  if (id === "git" || id === "python3") return !exists(`/Library/Developer/CommandLineTools/usr/bin/${id}`) && !exists("/Applications/Xcode.app")
  return false
}

async function probeTool(id: string, args: ReadonlyArray<string>): Promise<Tool> {
  const where = Bun.which(id)
  if (!where || macStub(id, where)) return { id, found: false }
  try {
    const proc = Bun.spawn([where, ...args], { env: process.env, stdout: "pipe", stderr: "pipe", stdin: "ignore" })
    const timer = setTimeout(() => proc.kill(), 5_000)
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    clearTimeout(timer)
    const v = version(out || err)
    return { id, found: true, path: where, ...(v ? { version: v } : {}) }
  } catch {
    return { id, found: true, path: where }
  }
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export async function probeServers(fetcher: Fetch = fetch): Promise<ModelServer[]> {
  const one = async (id: ModelServer["id"], name: string, baseURL: string, list: string, pick: (data: any) => string[]): Promise<ModelServer> => {
    const t = Date.now()
    try {
      const res = await fetcher(list, { signal: AbortSignal.timeout(1_500) })
      if (!res.ok) return { id, name, baseURL, up: false, models: [] }
      return { id, name, baseURL, up: true, models: pick(await res.json()), latencyMs: Date.now() - t }
    } catch {
      return { id, name, baseURL, up: false, models: [] }
    }
  }
  const ollama = process.env.OLLAMA_HOST ? `http://${process.env.OLLAMA_HOST.replace(/^https?:\/\//, "")}` : "http://127.0.0.1:11434"
  return Promise.all([
    one("ollama", "Ollama", `${ollama}/v1`, `${ollama}/api/tags`, (d) => (d?.models ?? []).map((m: { name: string }) => m.name)),
    one("lmstudio", "LM Studio", "http://127.0.0.1:1234/v1", "http://127.0.0.1:1234/v1/models", (d) => (d?.data ?? []).map((m: { id: string }) => m.id)),
  ])
}

export async function scan(fetcher?: Fetch): Promise<Machine> {
  const [tools, servers] = await Promise.all([Promise.all(TOOLS.map(([id, args]) => probeTool(id, args))), probeServers(fetcher)])
  return { platform: process.platform, arch: process.arch, tools, servers, keys: KEYS.filter((k) => !!process.env[k]) }
}

const INSTALL: Record<string, string> = {
  gh: "https://cli.github.com (then gh auth login)",
  uv: "curl -LsSf https://astral.sh/uv/install.sh | sh",
  bun: "curl -fsSL https://bun.sh/install | bash",
  pandoc: "install pandoc from your package manager",
  typst: "install typst from your package manager",
  ffmpeg: "install ffmpeg from your package manager",
  playwright: "bunx playwright install chromium",
  openpyxl: "uv pip install openpyxl",
}

export function propose(input: {
  readonly machine: Machine
  readonly profile?: Pick<ProjectDetect.Profile, "requirements" | "recommendations">
  /** Provider ids already in config, so a local server already set up is not proposed again. */
  readonly providers: ReadonlyArray<string>
  /** Whether `workspace_intel` is already on. */
  readonly workspaceIntel: boolean
}): Proposal[] {
  const out: Proposal[] = []
  if (!input.workspaceIntel)
    out.push({
      id: "flag:workspace_intel",
      title: "Tell the model about this project's stack",
      reason: "Turns on the workspace prompt entry from the local manifest scan (no network, no secrets).",
      patch: { experimental: { workspace_intel: true } },
    })
  for (const server of input.machine.servers) {
    if (!server.up || !server.models.length || input.providers.includes(server.id)) continue
    out.push({
      id: `model:${server.id}`,
      title: `Use ${server.name}'s local models`,
      reason: `${server.name} is running with ${server.models.length} model${server.models.length === 1 ? "" : "s"} (${server.models.slice(0, 3).join(", ")}${server.models.length > 3 ? ", ..." : ""}).`,
      patch: {
        providers: {
          [server.id]: {
            name: server.name,
            package: "aisdk:@ai-sdk/openai-compatible",
            settings: { baseURL: server.baseURL },
            models: Object.fromEntries(server.models.map((m) => [m, {}])),
          },
        },
      },
    })
  }
  const have = new Set(input.machine.tools.filter((t) => t.found).map((t) => t.id))
  // The project scan names tools generically; the machine probe names the binary.
  if (have.has("python3")) have.add("python")
  if (have.has("node")) have.add("nodejs")
  const needed = new Set([
    ...(input.profile?.requirements ?? []).map((r) => r.tool),
    ...(input.profile?.recommendations ?? []).filter((r) => r.kind === "runtime").map((r) => r.id),
  ])
  for (const tool of needed) {
    if (have.has(tool)) continue
    out.push({
      id: `tool:${tool}`,
      title: `Install ${tool}`,
      reason: "The project scan found work that needs it.",
      command: INSTALL[tool] ?? `install ${tool} from your package manager`,
    })
  }
  if (!have.has("gh")) out.push({ id: "tool:gh", title: "Install the GitHub CLI", reason: "/github and the GitHub app work through gh.", command: INSTALL.gh })
  return out.filter((p, i, all) => all.findIndex((q) => q.id === p.id) === i)
}

/** The chosen proposals' patches deep-merged into one, for a single config write. */
export function merge(proposals: ReadonlyArray<Proposal>, ids: ReadonlyArray<string>): Record<string, unknown> {
  const deep = (a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> => {
    const out = { ...a }
    for (const [k, v] of Object.entries(b))
      out[k] = v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" ? deep(out[k] as Record<string, unknown>, v as Record<string, unknown>) : v
    return out
  }
  return proposals.filter((p) => ids.includes(p.id) && p.patch).reduce((acc, p) => deep(acc, p.patch!), {} as Record<string, unknown>)
}
