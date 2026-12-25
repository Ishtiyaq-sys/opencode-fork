export * as FindTry from "./try.js"

import os from "os"
import { Effect, Option, Schema } from "effect"
import { RoleSandbox } from "../orchestration/role-sandbox.js"
import { InstallError } from "./error.js"
import type { FindInstall } from "./install.js"

/**
 * `F8`: start a local MCP server once, inside a bubblewrap sandbox, ask it what it offers, and stop it. Nothing is installed
 * or admitted: the point is to see that it starts and which tools it names before the person decides. The sandbox hides the
 * real home folder and every key in it, gives the server an empty home and temp folder and none of the person's environment,
 * and keeps the network open because the launcher (`npx`, `uvx`) has to download the package. Without bubblewrap it does not run.
 */
export interface Outcome {
  readonly ok: boolean
  readonly tools: ReadonlyArray<string>
  readonly detail: string
}

const decodeLine = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

export type Spawn = (command: ReadonlyArray<string>) => Bun.Subprocess<"pipe", "pipe", "pipe">

const SANDBOX_HOME = "/tmp/home"

/** The bubblewrap command line: the whole system read-only, the real home replaced by an empty folder, a private temp, a clean environment. */
export const sandboxCommand = (
  command: ReadonlyArray<string>,
  input: { readonly home: string; readonly path: string },
) => [
  "bwrap",
  "--ro-bind",
  "/",
  "/",
  "--dev",
  "/dev",
  "--proc",
  "/proc",
  "--tmpfs",
  input.home,
  "--tmpfs",
  "/tmp",
  "--dir",
  SANDBOX_HOME,
  "--unshare-pid",
  "--unshare-ipc",
  "--unshare-uts",
  "--die-with-parent",
  "--clearenv",
  "--setenv",
  "PATH",
  input.path,
  "--setenv",
  "HOME",
  SANDBOX_HOME,
  "--chdir",
  SANDBOX_HOME,
  "--",
  ...command,
]

const sandboxed: Spawn = (command) =>
  Bun.spawn(sandboxCommand(command, { home: os.homedir(), path: process.env.PATH ?? "/usr/bin:/bin" }), {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  })

export const run = (
  card: FindInstall.Card,
  options: { readonly timeoutMs?: number; readonly spawn?: Spawn; readonly confined?: boolean } = {},
) =>
  Effect.gen(function* () {
    if (card.plan.type !== "mcp" || card.plan.config.type !== "local")
      return yield* new InstallError({
        message: "Only a local MCP server can be tried: a skill is text, and a remote server runs elsewhere.",
      })
    if (card.blocked) return yield* new InstallError({ message: "This card has a blocking finding, so it is not run." })
    const command = card.plan.config.command
    const confined = options.confined ?? (yield* Effect.promise(() => RoleSandbox.usable("bwrap")))
    if (!confined)
      return yield* new InstallError({
        message: "Bubblewrap cannot start here, and a server is never tried without it.",
      })
    return yield* Effect.tryPromise({
      try: () => handshake(options.spawn ?? sandboxed, command, options.timeoutMs ?? 90_000),
      catch: (cause) => new InstallError({ message: cause instanceof Error ? cause.message : String(cause) }),
    })
  })

async function handshake(spawn: Spawn, command: ReadonlyArray<string>, timeoutMs: number): Promise<Outcome> {
  const child = spawn(command)
  const lines = lineReader(child.stdout)
  const send = (message: object) => {
    child.stdin.write(`${JSON.stringify(message)}\n`)
    child.stdin.flush()
  }
  const stderr = new Response(child.stderr).text().catch(() => "")
  const timer = setTimeout(() => child.kill(), timeoutMs)
  try {
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "opencode-try", version: "0" } },
    })
    const init = await reply(lines, 1)
    if (init === undefined)
      return { ok: false, tools: [], detail: `it did not answer the handshake. ${await tail(child, stderr)}`.trim() }
    send({ jsonrpc: "2.0", method: "notifications/initialized" })
    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
    const listed = await reply(lines, 2)
    const tools = toolNames(listed)
    return tools === undefined
      ? { ok: false, tools: [], detail: "it started but did not list its tools" }
      : { ok: true, tools, detail: `it started and offers ${tools.length} tool${tools.length === 1 ? "" : "s"}` }
  } finally {
    clearTimeout(timer)
    child.kill()
  }
}

async function tail(child: Bun.Subprocess, stderr: Promise<string>) {
  child.kill()
  return (await stderr).trim().split("\n").slice(-3).join(" | ").slice(0, 300)
}

/**
 * The `result` of the response with this id, skipping notifications and anything that is not JSON. Undefined when the stream
 * ends first. It reads with `next()`, not `for await`, because leaving a `for await` closes the reader for the next call.
 */
async function reply(lines: AsyncGenerator<string>, id: number): Promise<unknown> {
  for (let next = await lines.next(); !next.done; next = await lines.next()) {
    const parsed = decodeLine(next.value)
    if (Option.isNone(parsed)) continue
    const message = parsed.value
    if (typeof message === "object" && message !== null && "id" in message && message.id === id)
      return "result" in message ? message.result : undefined
  }
  return undefined
}

export const toolNames = (result: unknown) => {
  if (typeof result !== "object" || result === null || !("tools" in result) || !Array.isArray(result.tools))
    return undefined
  return result.tools.flatMap((tool: unknown) =>
    typeof tool === "object" && tool !== null && "name" in tool && typeof tool.name === "string" ? [tool.name] : [],
  )
}

async function* lineReader(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder()
  let buffer = ""
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true })
    let index = buffer.indexOf("\n")
    while (index !== -1) {
      yield buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      index = buffer.indexOf("\n")
    }
  }
  if (buffer !== "") yield buffer
}
