export * as Lsp from "./lsp.js"

import type { ConfigLSP } from "@opencode/schema/config/lsp"

type Config = typeof ConfigLSP.Info.Type
import path from "path"
import { HarnessFirewall } from "./harness/firewall.js"
import { pathToFileURL } from "url"

/**
 * `C1`: after a write or an edit, ask the file's language server what is wrong with it and append the errors to the tool
 * result, so the model fixes them in the same turn. Servers are started on first use, one per server and project root;
 * the ones used most recently stay up. Advisory like `FileCheck`: a missing server, a slow one or a crash is an empty
 * answer, never a failed write.
 */

interface Server {
  readonly command: readonly string[]
  readonly extensions: readonly string[]
  readonly env?: Record<string, string>
  readonly initialization?: Record<string, unknown>
}

/** Servers tried when the config names none; each is used only when its program is on PATH. */
const DEFAULTS: Record<string, Server> = {
  typescript: {
    command: ["typescript-language-server", "--stdio"],
    extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"],
  },
  pyright: { command: ["pyright-langserver", "--stdio"], extensions: [".py", ".pyi"] },
  gopls: { command: ["gopls"], extensions: [".go"] },
  "rust-analyzer": { command: ["rust-analyzer"], extensions: [".rs"] },
  clangd: { command: ["clangd"], extensions: [".c", ".h", ".cc", ".cpp", ".hpp", ".cxx"] },
  lua: { command: ["lua-language-server"], extensions: [".lua"] },
  ruby: { command: ["ruby-lsp"], extensions: [".rb"] },
  bash: { command: ["bash-language-server", "start"], extensions: [".sh", ".bash"] },
  yaml: { command: ["yaml-language-server", "--stdio"], extensions: [".yaml", ".yml"] },
}

const ROOT_MARKERS = ["package.json", "tsconfig.json", "go.mod", "Cargo.toml", "pyproject.toml", ".git"]
const MAX_SHOWN = 5
/** Language servers up at once. One can hold hundreds of megabytes, and a long-lived process sees many projects. */
export const MAX_SERVERS = 8
/** A server that crashes this many times without one answer in between is left off. */
const MAX_STARTS = 3
const KILL_AFTER_MS = 2_000

interface Diagnostic {
  readonly severity?: number
  readonly message: string
  readonly range: { readonly start: { readonly line: number; readonly character: number } }
}

class Client {
  private buffer = Buffer.alloc(0)
  private next = 1
  private readonly pending = new Map<number, (value: unknown) => void>()
  private readonly versions = new Map<string, number>()
  private readonly waiting = new Map<string, Array<(diagnostics: Diagnostic[] | undefined) => void>>()
  private ready: Promise<boolean>
  dead = false
  /** Calls waiting for an answer now; a server in use is not closed to make room. */
  active = 0

  constructor(
    private readonly proc: ReturnType<typeof Bun.spawn>,
    root: string,
    initialization: Record<string, unknown> | undefined,
    public starts: number,
  ) {
    void this.read()
    // Nobody waits out the timeout for a server that is gone.
    proc.exited.then(() => {
      this.dead = true
      this.pending.forEach((resolve) => resolve(undefined))
      this.pending.clear()
      this.waiting.forEach((waiters) => waiters.forEach((resolve) => resolve(undefined)))
      this.waiting.clear()
    })
    this.ready = this.request("initialize", {
      processId: process.pid,
      rootUri: pathToFileURL(root).href,
      workspaceFolders: [{ uri: pathToFileURL(root).href, name: path.basename(root) }],
      capabilities: { textDocument: { publishDiagnostics: {}, synchronization: {} } },
      initializationOptions: initialization,
    }).then(
      () => {
        this.send({ jsonrpc: "2.0", method: "initialized", params: {} })
        return true
      },
      () => false,
    )
  }

  /** The errors in `file` after `text`, or undefined when the server did not answer in time. */
  async diagnose(file: string, text: string, languageId: string, timeoutMs: number) {
    this.active++
    return this.ask(file, text, languageId, timeoutMs).finally(() => this.active--)
  }

  private async ask(file: string, text: string, languageId: string, timeoutMs: number) {
    if (this.dead || !(await Promise.race([this.ready, Bun.sleep(timeoutMs).then(() => false)]))) return undefined
    if (this.dead) return undefined
    const uri = pathToFileURL(file).href
    const version = (this.versions.get(uri) ?? 0) + 1
    const answer = new Promise<Diagnostic[] | undefined>((resolve) => {
      const settle = (diagnostics: Diagnostic[] | undefined) => (clearTimeout(timer), resolve(diagnostics))
      const timer = setTimeout(() => {
        this.waiting.set(uri, (this.waiting.get(uri) ?? []).filter((item) => item !== settle))
        resolve(undefined)
      }, timeoutMs)
      this.waiting.set(uri, [...(this.waiting.get(uri) ?? []), settle])
    })
    this.versions.set(uri, version)
    this.send({
      jsonrpc: "2.0",
      method: version === 1 ? "textDocument/didOpen" : "textDocument/didChange",
      params:
        version === 1
          ? { textDocument: { uri, languageId, version, text } }
          : { textDocument: { uri, version }, contentChanges: [{ text }] },
    })
    return answer
  }

  close(signal: "SIGTERM" | "SIGKILL" = "SIGTERM") {
    this.dead = true
    this.proc.kill(signal)
    if (signal === "SIGKILL") return
    // Some servers ignore a polite stop, and nothing else can reach this one once it is out of `clients`.
    const timer = setTimeout(() => this.proc.kill("SIGKILL"), KILL_AFTER_MS)
    timer.unref()
    closing.add(this)
    void this.proc.exited.then(() => (clearTimeout(timer), closing.delete(this)))
  }

  private request(method: string, params: unknown) {
    const id = this.next++
    return new Promise<unknown>((resolve) => {
      this.pending.set(id, resolve)
      this.send({ jsonrpc: "2.0", id, method, params })
    })
  }

  private send(message: unknown) {
    if (this.dead) return
    const body = JSON.stringify(message)
    const stdin = this.proc.stdin
    if (typeof stdin === "number" || stdin === undefined) return
    stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`)
    stdin.flush()
  }

  private async read() {
    const stdout = this.proc.stdout
    if (typeof stdout === "number" || stdout === undefined) return
    for await (const chunk of stdout) {
      this.buffer = Buffer.concat([this.buffer, chunk])
      for (let message = this.take(); message !== undefined; message = this.take()) this.handle(message)
    }
  }

  private take(): { id?: number; method?: string; params?: any; result?: unknown } | undefined {
    const end = this.buffer.indexOf("\r\n\r\n")
    if (end === -1) return undefined
    const length = Number(/Content-Length: *(\d+)/i.exec(this.buffer.subarray(0, end).toString())?.[1])
    if (!Number.isFinite(length) || this.buffer.length < end + 4 + length) return undefined
    const body = this.buffer.subarray(end + 4, end + 4 + length).toString()
    this.buffer = this.buffer.subarray(end + 4 + length)
    return JSON.parse(body)
  }

  private handle(message: { id?: number; method?: string; params?: any; result?: unknown }) {
    if (message.method === "textDocument/publishDiagnostics") {
      const uri: string = message.params.uri
      this.starts = 0
      const waiters = this.waiting.get(uri)
      this.waiting.delete(uri)
      waiters?.forEach((resolve) => resolve(message.params.diagnostics))
      return
    }
    // Requests the server makes of us (configuration, progress, registration) get an empty answer so it does not stall.
    if (message.id !== undefined && message.method) return this.send({ jsonrpc: "2.0", id: message.id, result: null })
    if (message.id !== undefined) this.pending.get(message.id)?.(message.result)
  }
}

// Least recently used first. `undefined`: the program could not be started.
const clients = new Map<string, Client | undefined>()
/** Servers asked to stop that have not stopped yet. */
const closing = new Set<Client>()

/** How many servers are up now. */
export const running = () => [...clients.values()].filter((client) => client && !client.dead).length

// Servers outlive the tool call, so they must not outlive the process. No promise runs in an exit handler.
process.on("exit", () => {
  clients.forEach((client) => client?.close("SIGKILL"))
  closing.forEach((client) => client.close("SIGKILL"))
})

/** The note to append to a write or edit result: the errors the language server found in the file, or "". */
export const note = async (input: {
  readonly file: string
  readonly text: string
  /** The `lsp` config entry; `false` turns this off. */
  readonly config?: Config
  readonly timeoutMs?: number
}) => {
  if (input.config === false) return ""
  const timeoutMs = input.timeoutMs ?? 4000
  const found = select(input.file, input.config)
  if (!found) return ""
  // A language server runs project code (build scripts, plugins), so it runs in the sandbox of the task's shell, or not at all.
  const command = await HarnessFirewall.confinedArgv(found.server.command)
  if (!command) return ""
  const root = await rootOf(path.dirname(input.file))
  const key = `${found.name}\u0000${root}`
  const client = acquire(key, { ...found.server, command }, root)
  if (!client) return ""
  const diagnostics = await client
    .diagnose(input.file, input.text, path.extname(input.file).slice(1), timeoutMs)
    .catch(() => undefined)
  const errors = (diagnostics ?? []).filter((diagnostic) => diagnostic.severity === undefined || diagnostic.severity === 1)
  if (errors.length === 0) return ""
  const lines = errors
    .slice(0, MAX_SHOWN)
    .map((e) => `${path.basename(input.file)}:${e.range.start.line + 1}:${e.range.start.character + 1} ${e.message.split("\n")[0]}`)
  return `\nLSP (${found.name}): ${errors.length} error${errors.length === 1 ? "" : "s"}\n${lines.join("\n")}${errors.length > MAX_SHOWN ? `\n…and ${errors.length - MAX_SHOWN} more` : ""}`
}

/** Stops every server; the next call starts them again. */
export const closeAll = async () => {
  clients.forEach((client) => client?.close())
  clients.clear()
}

const select = (file: string, config: Config | undefined) => {
  const extension = path.extname(file).toLowerCase()
  const configured = typeof config === "object" ? config : {}
  const entries = [
    ...Object.entries(configured).flatMap(([name, entry]) =>
      "command" in entry && !entry.disabled
        ? [[name, { command: entry.command, extensions: entry.extensions ?? [], env: entry.env, initialization: entry.initialization }] as const]
        : [],
    ),
    ...Object.entries(DEFAULTS).filter(([name]) => !(name in configured)),
  ]
  const match = entries.find(([, server]) => server.extensions.includes(extension))
  if (!match || !match[1].command[0] || !Bun.which(match[1].command[0])) return undefined
  return { name: match[0], server: match[1] as Server }
}

const acquire = (key: string, server: Server, root: string) => {
  const current = clients.get(key)
  const reuse = clients.has(key) && (!current?.dead || current.starts >= MAX_STARTS)
  const client = reuse ? current : start(server, root, (current?.starts ?? 0) + 1)
  clients.delete(key)
  clients.set(key, client)
  for (const [oldest, idle] of clients) {
    if (clients.size <= MAX_SERVERS) break
    if (oldest === key || idle?.active) continue
    clients.delete(oldest)
    idle?.close()
  }
  return client
}

const start = (server: Server, root: string, starts: number) => {
  try {
    const proc = Bun.spawn([...server.command], {
      cwd: root,
      env: { ...process.env, ...server.env },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    })
    return new Client(proc, root, server.initialization, starts)
  } catch {
    return undefined
  }
}

const rootOf = async (start: string) => {
  for (let dir = start; ; dir = path.dirname(dir)) {
    const hits = await Promise.all(ROOT_MARKERS.map((marker) => Bun.file(path.join(dir, marker)).exists()))
    if (hits.some(Boolean) || path.dirname(dir) === dir) return hits.some(Boolean) ? dir : start
  }
}
