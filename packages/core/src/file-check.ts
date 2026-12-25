export * as FileCheck from "./file-check.js"

import path from "path"
import { HarnessFirewall } from "./harness/firewall.js"

/**
 * A cheap, advisory check of a file just written (`CH-48`): does JSON parse, do CSV rows have the same number of
 * columns. Returns what is wrong, or undefined when the file looks fine or its type has no cheap check. It never
 * blocks a write.
 */
export const problem = (file: string, text: string): string | undefined => {
  const name = path.basename(file).toLowerCase()
  if (name.endsWith(".json") && !isCommented(file, name)) return json(text)
  if (name.endsWith(".csv")) return csv(text)
  const loader = LOADERS[path.extname(name)]
  return loader ? syntax(loader, text) : undefined
}

// `CH-70`: the cheapest check on a code file is parsing it, which needs no process and takes milliseconds.
const LOADERS: Record<string, "ts" | "tsx" | "js" | "jsx"> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
  ".js": "js",
  ".mjs": "js",
  ".cjs": "js",
  ".jsx": "jsx",
}

const syntax = (loader: "ts" | "tsx" | "js" | "jsx", text: string) => {
  try {
    new Bun.Transpiler({ loader }).transformSync(text)
    return undefined
  } catch (error) {
    const first = error instanceof AggregateError ? error.errors[0] : error
    const position = (first as { position?: { line?: number } } | undefined)?.position
    const message = first instanceof Error ? first.message : String(first)
    return `Syntax error${position?.line ? ` at line ${position.line}` : ""}: ${message}`
  }
}

// Config files that allow comments and trailing commas despite the extension.
const isCommented = (file: string, name: string) =>
  name.startsWith("tsconfig") || name.startsWith("jsconfig") || file.split(path.sep).includes(".vscode")

const json = (text: string) => {
  if (text.trim() === "") return undefined
  try {
    JSON.parse(text.replace(/^﻿/, ""))
    return undefined
  } catch (error) {
    return `Not valid JSON: ${error instanceof Error ? error.message : String(error)}`
  }
}

/** Counts fields per row, honoring double quotes (a quoted field may hold commas, quotes and newlines). */
const csv = (text: string) => {
  const rows: number[] = []
  let fields = 1
  let quoted = false
  let empty = true
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') i++
      else if (char === '"') quoted = false
      continue
    }
    if (char === '"') quoted = true
    else if (char === ",") fields++
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++
      if (!empty) rows.push(fields)
      fields = 1
      empty = true
      continue
    }
    empty = false
  }
  if (!empty) rows.push(fields)
  if (quoted) return "CSV has an unclosed quote"
  // `CH-48`: a spreadsheet error that was exported as a value is a broken formula nobody noticed.
  const error = /(?:^|,)"?(#(?:REF!|DIV\/0!|N\/A|NAME\?|VALUE!|NULL!|NUM!))"?(?=,|\r?\n|$)/m.exec(text)
  if (error) return `CSV holds the spreadsheet error ${error[1]}`
  const expected = rows[0]
  const odd = rows.findIndex((count) => count !== expected)
  if (odd === -1) return undefined
  return `CSV rows differ in column count: row ${odd + 1} has ${rows[odd]} columns, the first row has ${expected}`
}

/** The note a tool appends to its result, or an empty string. */
export const note = (file: string, text: string) => {
  const found = problem(file, text)
  return found ? `\nCheck: ${found}. The file was written; fix it if that is not intended.` : ""
}

const running = new Map<string, Promise<string>>()

/**
 * `CH-70`, the slower half: the package's own `typecheck` script, run after an edit of a TypeScript file. Edits in the same
 * package while a run is in flight share it. Returns the note to append, or an empty string when the file is clean, there is
 * no script, or the run did not finish in `timeoutMs`.
 */
export const typecheckNote = async (file: string, timeoutMs = 60_000) => {
  if (!/\.(ts|tsx|mts|cts)$/.test(file)) return ""
  const dir = await packageDir(path.dirname(file))
  if (dir === undefined) return ""
  const output = await (running.get(dir) ??
    (() => {
      const run = typecheck(dir, timeoutMs).finally(() => running.delete(dir))
      running.set(dir, run)
      return run
    })())
  const lines = output.split("\n").filter((line) => !line.startsWith("$ ") && line.includes(path.basename(file)))
  if (lines.length > 0) return `\nTypecheck: ${lines.slice(0, 5).join("\n")}`
  return output === "" ? "" : "\nTypecheck: the package has errors, none in this file."
}

const packageDir = async (start: string): Promise<string | undefined> => {
  for (let dir = start; ; dir = path.dirname(dir)) {
    const manifest = await Bun.file(path.join(dir, "package.json")).json().catch(() => undefined)
    if (manifest) return typeof manifest.scripts?.typecheck === "string" ? dir : undefined
    if (path.dirname(dir) === dir) return undefined
  }
}

/** The failing output, or "" when the script passes or does not finish in time. */
const typecheck = async (cwd: string, timeoutMs: number) => {
  // The script is the project's, so a task may have written it: it runs in the sandbox of the task's shell, or not at all.
  const argv = await HarnessFirewall.confinedArgv(["bun", "run", "typecheck"])
  if (!argv) return ""
  const proc = Bun.spawn([...argv], { env: process.env, cwd, stdout: "pipe", stderr: "pipe", timeout: timeoutMs, killSignal: "SIGKILL" })
  const output = Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  // A run cut off by the timeout dies on a signal; that is "unknown", not "failing". A child it left behind may hold the
  // output open, so that is read only after a run that ended by itself.
  const code = await proc.exited
  if (code === 0 || proc.signalCode !== null) return ""
  return (await output).join("\n").trim()
}

/**
 * `CH-48`, binary files: does a file that claims a format end the way that format ends. Catches a truncated download or a
 * cut-off generation. Returns what is wrong, or undefined when it looks whole or the bytes are not a known format.
 */
export const binaryProblem = (bytes: Uint8Array): string | undefined => {
  const at = (offset: number, ...signature: number[]) => signature.every((byte, index) => bytes[offset + index] === byte)
  const tail = (...signature: number[]) => at(bytes.length - signature.length, ...signature)
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return tail(0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82) ? undefined : "PNG is cut off: it has no IEND chunk at the end"
  if (at(0, 0xff, 0xd8, 0xff)) {
    const end = bytes.findLastIndex((byte) => byte !== 0)
    return bytes[end - 1] === 0xff && bytes[end] === 0xd9 ? undefined : "JPEG is cut off: it has no end marker"
  }
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return tail(0x3b) ? undefined : "GIF is cut off: it has no trailer"
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) {
    const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true)
    return size + 8 === bytes.length ? undefined : `WebP is cut off: it declares ${size + 8} bytes and has ${bytes.length}`
  }
  if (at(0, 0x50, 0x4b, 0x03, 0x04)) {
    // The end-of-central-directory record sits within the last 64 KiB plus 22 bytes.
    const from = Math.max(0, bytes.length - 65_557)
    const found = Array.from({ length: bytes.length - from - 3 }, (_, i) => from + i).some((i) => at(i, 0x50, 0x4b, 0x05, 0x06))
    return found ? undefined : "ZIP is cut off: it has no central directory"
  }
  return undefined
}
