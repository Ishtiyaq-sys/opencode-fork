export * as ArtifactGenerators from "./generators.js"

import { execFile } from "node:child_process"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import * as Visual from "./visual.js"

/**
 * Artifact generators (`2.8`): turn a structured request into a document, spreadsheet, slide deck, video or CAD mesh
 * with verified open-source tools found through the capability registry (Typst, Pandoc, openpyxl, FFmpeg, OpenSCAD).
 * Each runs out of process in a private temp folder that is always removed; callers write the returned bytes and
 * register them, so every generated file gets a checksum and a version.
 */

export type Kind = "pdf" | "docx" | "pptx" | "xlsx" | "csv" | "video" | "cad"

export class GenerateError extends Error {}

export type Cell = string | number | boolean | null
export interface Sheet {
  readonly name: string
  readonly rows: ReadonlyArray<ReadonlyArray<Cell>>
}
export interface Frame {
  /** Image bytes and their extension (png, jpg, webp). */
  readonly image: Uint8Array
  readonly ext: string
  readonly seconds: number
}

export interface Request {
  readonly kind: Kind
  /** Typst markup (pdf), Markdown (docx, pptx) or OpenSCAD code (cad). */
  readonly source?: string
  readonly sheets?: ReadonlyArray<Sheet>
  readonly frames?: ReadonlyArray<Frame>
  readonly audio?: { readonly bytes: Uint8Array; readonly ext: string }
}

/** Which registry runtime each kind needs; csv needs none. */
export const RUNTIME: Readonly<Record<Kind, string | undefined>> = {
  pdf: "typst",
  docx: "pandoc",
  pptx: "pandoc",
  xlsx: "openpyxl",
  csv: undefined,
  video: "ffmpeg",
  cad: "openscad",
}

export const MEDIA: Readonly<Record<Kind, string>> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  video: "video/mp4",
  cad: "model/stl",
}

const TIMEOUT_MS = 5 * 60_000
const MAX_SECONDS = 600

/** RFC 4180: quote a field holding a comma, quote or line break, doubling its quotes. */
export function csv(rows: ReadonlyArray<ReadonlyArray<Cell>>): string {
  const field = (v: Cell) => {
    const s = v === null ? "" : String(v)
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }
  return rows.map((row) => row.map(field).join(",")).join("\r\n") + "\r\n"
}

/**
 * What a cell holds once typed into a spreadsheet: a plain number in quotes is a number, since some models quote every cell and
 * SUM skips text. A leading apostrophe keeps text, as in Excel; codes with a leading zero or over 15 digits stay text too.
 */
export const typed = (cell: Cell): Cell => {
  if (typeof cell !== "string") return cell
  if (/^'\d/.test(cell)) return cell.slice(1)
  return /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(cell) && cell.replace(/\D/g, "").length <= 15 ? Number(cell) : cell
}

const run = (cmd: string, args: string[], cwd: string, what: string, timeout = TIMEOUT_MS) =>
  Effect.callback<void, GenerateError>((resume) => {
    const child = execFile(cmd, args, { cwd, timeout, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }, (error, _stdout, stderr) =>
      resume(error ? Effect.fail(new GenerateError(`${what} failed: ${(stderr || error.message).trim().slice(-800)}`)) : Effect.void),
    )
    return Effect.sync(() => child.kill())
  })

const inTemp = <A>(use: (dir: string) => Effect.Effect<A, GenerateError>) =>
  Effect.acquireUseRelease(
    Effect.tryPromise({ try: () => fs.mkdtemp(path.join(os.tmpdir(), "artifact-generate-")), catch: (e) => new GenerateError(String(e)) }),
    use,
    (dir) => Effect.promise(() => fs.rm(dir, { recursive: true, force: true })),
  )

const io = <A>(f: () => Promise<A>) => Effect.tryPromise({ try: f, catch: (e) => new GenerateError(e instanceof Error ? e.message : String(e)) })
const read = (file: string, what: string) =>
  io(() => fs.readFile(file)).pipe(
    Effect.map((b) => new Uint8Array(b)),
    Effect.mapError(() => new GenerateError(`${what} produced no output`)),
  )

const need = (runtimes: Visual.Runtimes, id: string) => {
  const r = runtimes(id)
  return "unavailable" in r ? Effect.fail(new GenerateError(r.unavailable)) : Effect.succeed(r.path)
}

// Reads the JSON request next to it and writes out.xlsx; a string starting with "=" is stored as a formula.
const XLSX_SCRIPT = `
import json
from openpyxl import Workbook
data = json.load(open("sheets.json", encoding="utf-8"))
wb = Workbook()
wb.remove(wb.active)
for sheet in data:
    ws = wb.create_sheet(title=sheet["name"][:31] or "Sheet")
    for row in sheet["rows"]:
        ws.append(row)
wb.save("out.xlsx")
`

/** A pandoc tree with each image replaced by its description, as pandoc's sandbox does with an image it may not fetch. */
const withoutImages = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(withoutImages)
  if (node === null || typeof node !== "object") return node
  const element = node as { t?: unknown; c?: unknown }
  if (element.t === "Image" && Array.isArray(element.c)) return { t: "Span", c: [["", [], []], withoutImages(element.c[1])] }
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, withoutImages(value)]))
}

const VIDEO_SIZE = "fps=30,scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p"

/** Generates one artifact's bytes. Runtimes come from the capability registry, so Off and missing are honoured. */
export const generate = (req: Request, runtimes: Visual.Runtimes = Visual.locateRuntimes): Effect.Effect<Uint8Array, GenerateError> =>
  Effect.gen(function* () {
    const source = () => (req.source?.trim() ? Effect.succeed(req.source) : Effect.fail(new GenerateError(`A ${req.kind} needs source text`)))
    switch (req.kind) {
      case "csv": {
        const sheet = req.sheets?.[0]
        if (!sheet) return yield* Effect.fail(new GenerateError("A csv needs one sheet of rows"))
        return new TextEncoder().encode(csv(sheet.rows))
      }
      case "pdf": {
        const typst = yield* need(runtimes, "typst")
        const text = yield* source()
        return yield* inTemp((dir) =>
          Effect.gen(function* () {
            yield* io(() => fs.writeFile(path.join(dir, "main.typ"), text))
            // --root keeps the document from reading files outside its own folder.
            yield* run(typst, ["compile", "--root", dir, "main.typ", "out.pdf"], dir, "Typst")
            return yield* read(path.join(dir, "out.pdf"), "Typst")
          }),
        )
      }
      case "docx":
      case "pptx": {
        const pandoc = yield* need(runtimes, "pandoc")
        const text = yield* source()
        const kind = req.kind
        return yield* inTemp((dir) =>
          Effect.gen(function* () {
            yield* io(() => fs.writeFile(path.join(dir, "in.md"), text))
            // Two steps, because the docx and pptx writers of Debian's and Ubuntu's pandoc (3.1.3 on Ubuntu 24.04) can't find
            // their own data files under --sandbox. Reading is sandboxed; the writer gets a tree with no image left to fetch,
            // so the Markdown still can't pull in local files or URLs.
            yield* run(pandoc, ["--sandbox", "-f", "markdown", "-t", "json", "-o", "in.json", "in.md"], dir, "Pandoc")
            const tree = JSON.parse(yield* io(() => fs.readFile(path.join(dir, "in.json"), "utf8")))
            yield* io(() => fs.writeFile(path.join(dir, "in.json"), JSON.stringify(withoutImages(tree))))
            yield* run(pandoc, ["-f", "json", "-t", kind, "--resource-path", dir, "-o", `out.${kind}`, "in.json"], dir, "Pandoc")
            return yield* read(path.join(dir, `out.${kind}`), "Pandoc")
          }),
        )
      }
      case "xlsx": {
        const python = yield* need(runtimes, "openpyxl")
        const sheets = req.sheets ?? []
        if (sheets.length === 0) return yield* Effect.fail(new GenerateError("An xlsx needs at least one sheet"))
        const names = new Set(sheets.map((s) => s.name.slice(0, 31).toLowerCase()))
        if (names.size !== sheets.length) return yield* Effect.fail(new GenerateError("Sheet names must be unique (first 31 characters, any case)"))
        return yield* inTemp((dir) =>
          Effect.gen(function* () {
            yield* io(() => fs.writeFile(path.join(dir, "sheets.json"), JSON.stringify(sheets.map((sheet) => ({ ...sheet, rows: sheet.rows.map((row) => row.map(typed)) })))))
            yield* run(python, ["-I", "-c", XLSX_SCRIPT], dir, "openpyxl")
            return yield* read(path.join(dir, "out.xlsx"), "openpyxl")
          }),
        )
      }
      case "video": {
        const ffmpeg = yield* need(runtimes, "ffmpeg")
        const frames = req.frames ?? []
        if (frames.length === 0) return yield* Effect.fail(new GenerateError("A video needs at least one frame"))
        const total = frames.reduce((n, f) => n + f.seconds, 0)
        if (frames.some((f) => !(f.seconds > 0)) || total > MAX_SECONDS)
          return yield* Effect.fail(new GenerateError(`Each frame needs a positive duration, and the video at most ${MAX_SECONDS} seconds`))
        return yield* inTemp((dir) =>
          Effect.gen(function* () {
            const names = frames.map((f, i) => `f${i}.${f.ext.replace(/[^a-z0-9]/gi, "") || "png"}`)
            yield* Effect.forEach(frames, (f, i) => io(() => fs.writeFile(path.join(dir, names[i]!), f.image)), { discard: true })
            // The concat demuxer drops the last duration unless the last file is listed again; -t then trims to the exact total.
            const list = [...frames.map((f, i) => `file '${names[i]}'\nduration ${f.seconds}`), `file '${names.at(-1)}'`].join("\n")
            yield* io(() => fs.writeFile(path.join(dir, "list.txt"), list))
            const audio = req.audio ? `a.${req.audio.ext.replace(/[^a-z0-9]/gi, "") || "m4a"}` : undefined
            if (audio && req.audio) yield* io(() => fs.writeFile(path.join(dir, audio), req.audio!.bytes))
            yield* run(
              ffmpeg,
              [
                "-nostdin", "-y", "-protocol_whitelist", "file", "-f", "concat", "-safe", "1", "-i", "list.txt",
                ...(audio ? ["-i", audio, "-c:a", "aac", "-shortest"] : []),
                "-vf", VIDEO_SIZE, "-c:v", "libx264", "-t", String(total), "-movflags", "+faststart", "out.mp4",
              ],
              dir,
              "FFmpeg",
            )
            return yield* read(path.join(dir, "out.mp4"), "FFmpeg")
          }),
        )
      }
      case "cad": {
        const text = yield* source()
        return yield* Visual.scadStl(new TextEncoder().encode(text), runtimes).pipe(Effect.mapError((e) => new GenerateError(e.message)))
      }
    }
  })
