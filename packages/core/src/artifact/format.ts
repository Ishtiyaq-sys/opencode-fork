export * as ArtifactFormat from "./format.js"

import { execFile } from "node:child_process"
import zlib from "node:zlib"
import { Parser } from "htmlparser2"
import path from "path"
import { Effect, Schema } from "effect"
import { Token } from "../util/token.js"
import * as Visual from "./visual.js"

/**
 * `2.0C` format adapters: describe an artifact's structure without its contents (`inspect`) and extract exactly the
 * requested slice (`load`). Each format declares the operations it really supports; anything else fails with
 * `UnsupportedSliceError` instead of returning the whole file.
 */

export type Format =
  | "text"
  | "markdown"
  | "code"
  | "json"
  | "csv"
  | "log"
  | "xlsx"
  | "docx"
  | "pptx"
  | "pdf"
  | "image"
  | "video"
  | "cad"
  | "mesh"
  | "binary"

export type Operation =
  | "full"
  | "lines"
  | "section"
  | "query"
  | "fields"
  | "rows"
  | "columns"
  | "sheet"
  | "range"
  | "slides"
  | "pages"
  | "region"
  | "times"
  | "transcript"
  | "geometry"
  | "preview"
  | "parameters"

const TEXT_OPS: ReadonlyArray<Operation> = ["full", "lines", "query"]
const OPERATIONS: Record<Format, ReadonlyArray<Operation>> = {
  text: TEXT_OPS,
  log: TEXT_OPS,
  markdown: [...TEXT_OPS, "section"],
  code: [...TEXT_OPS, "section"],
  // OpenSCAD/STEP/DXF are text; `parameters` lists OpenSCAD's top-level assignments; STEP and OpenSCAD also give
  // real geometry and a preview through on-demand CAD tools (OpenCascade, OpenSCAD).
  cad: [...TEXT_OPS, "parameters", "geometry", "preview"],
  mesh: ["full", "geometry", "preview"],
  json: ["full", "fields"],
  csv: ["full", "rows", "columns", "query"],
  xlsx: ["full", "sheet", "range"],
  docx: ["full", "section", "query"],
  pptx: ["full", "slides", "query"],
  pdf: ["full", "pages", "query"],
  image: ["full", "region"],
  video: ["times", "transcript"],
  binary: [],
}

export const operations = (format: Format): ReadonlyArray<Operation> => OPERATIONS[format]

export class UnsupportedSliceError extends Schema.TaggedError<UnsupportedSliceError>()("ArtifactFormat.UnsupportedSliceError", {
  format: Schema.String,
  operation: Schema.String,
  supported: Schema.Array(Schema.String),
  message: Schema.String,
}) {}

export class SliceNotFoundError extends Schema.TaggedError<SliceNotFoundError>()("ArtifactFormat.SliceNotFoundError", {
  format: Schema.String,
  message: Schema.String,
}) {}

export class ParseError extends Schema.TaggedError<ParseError>()("ArtifactFormat.ParseError", {
  format: Schema.String,
  message: Schema.String,
}) {}

export type Error = UnsupportedSliceError | SliceNotFoundError | ParseError
export type Runtimes = Visual.Runtimes

export interface Selector {
  readonly full?: boolean
  readonly lines?: string
  readonly section?: string
  readonly query?: string
  readonly fields?: ReadonlyArray<string>
  readonly rows?: string
  readonly columns?: ReadonlyArray<string>
  readonly sheet?: string
  readonly range?: string
  readonly slides?: string
  readonly pages?: string
  /** Image pixel region "x,y,width,height". */
  readonly region?: string
  /** Video timestamps in seconds: "12.5", "1,5,9", or a range "10-20" sampled into `count` frames. */
  readonly times?: string
  readonly count?: number
  readonly transcript?: boolean
  readonly geometry?: boolean
  readonly preview?: boolean
  readonly parameters?: boolean
  /** Continue a paged load where the previous page stopped. */
  readonly cursor?: string
}

export interface Structure {
  readonly format: Format
  readonly operations: ReadonlyArray<Operation>
  readonly units?: { readonly kind: string; readonly count: number }
  readonly sections?: ReadonlyArray<string>
  readonly fields?: ReadonlyArray<string>
  readonly columns?: ReadonlyArray<string>
  readonly sheets?: ReadonlyArray<{ readonly name: string; readonly dimension?: string; readonly cells: number; readonly formulas: number }>
  readonly slides?: ReadonlyArray<{ readonly n: number; readonly title: string }>
  readonly metadata?: Record<string, string | number>
}

export interface Loaded {
  readonly format: Format
  readonly applied: ReadonlyArray<Operation>
  readonly content: string
  readonly unit: string
  readonly totalUnits: number
  readonly truncated: boolean
  readonly nextCursor?: string
  readonly tokens: number
  /** Real image data for the model (whole images, regions, video frames, mesh previews). */
  readonly images?: ReadonlyArray<Visual.Image>
}

const EXT: Record<string, Format> = {
  txt: "text", text: "text",
  md: "markdown", markdown: "markdown", mdx: "markdown", rst: "markdown",
  json: "json", jsonl: "text", ndjson: "text",
  csv: "csv", tsv: "csv",
  log: "log",
  xlsx: "xlsx", xlsm: "xlsx",
  docx: "docx",
  pptx: "pptx",
  pdf: "pdf",
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", bmp: "image", svg: "text",
  mp4: "video", mov: "video", webm: "video", mkv: "video", avi: "video",
  scad: "cad", stl: "mesh", obj: "mesh", step: "cad", stp: "cad", dxf: "cad",
}
const CODE_EXT = new Set(
  "ts tsx js jsx mjs cjs py rb go rs java kt swift c h cc cpp hpp cs php sh bash zsh fish lua sql html css scss vue svelte yaml yml toml xml ini".split(" "),
)

export function detect(filePath: string, kind?: string): Format {
  const ext = filePath.toLowerCase().split(".").pop() ?? ""
  if (EXT[ext]) return EXT[ext]
  if (CODE_EXT.has(ext)) return "code"
  if (kind === "code") return "code"
  if (kind === "image") return "image"
  if (kind === "video") return "video"
  return "text"
}

// ---------- ZIP container (OOXML) ----------

/** One entry's uncompressed size is capped so a crafted archive cannot exhaust memory. */
const MAX_ENTRY_BYTES = 64 * 1024 * 1024
const MAX_TOTAL_BYTES = 256 * 1024 * 1024

function readZip(bytes: Uint8Array, format: Format): Map<string, Uint8Array> {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new ParseError({ format, message: `Not a valid ${format} file: no ZIP directory` })
  const count = buf.readUInt16LE(eocd + 10)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (count === 0xffff || cdOffset === 0xffffffff) throw new ParseError({ format, message: "ZIP64 archives are not supported" })
  const out = new Map<string, Uint8Array>()
  let pos = cdOffset
  let total = 0
  const seen = new Set<number>()
  for (let i = 0; i < count; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) throw new ParseError({ format, message: "Corrupt ZIP directory" })
    const method = buf.readUInt16LE(pos + 10)
    const compSize = buf.readUInt32LE(pos + 20)
    const size = buf.readUInt32LE(pos + 24)
    const nameLen = buf.readUInt16LE(pos + 28)
    const extraLen = buf.readUInt16LE(pos + 30)
    const commentLen = buf.readUInt16LE(pos + 32)
    const local = buf.readUInt32LE(pos + 42)
    const name = buf.toString("utf8", pos + 46, pos + 46 + nameLen)
    pos += 46 + nameLen + extraLen + commentLen
    if (name.endsWith("/")) continue
    if (size > MAX_ENTRY_BYTES) throw new ParseError({ format, message: `ZIP entry ${name} is too large to extract safely` })
    // Entries sharing one body would multiply a small archive's inflated size.
    if (seen.has(local)) throw new ParseError({ format, message: `ZIP entry ${name} reuses another entry's data` })
    seen.add(local)
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new ParseError({ format, message: `Corrupt ZIP entry ${name}` })
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const body = buf.subarray(start, start + compSize)
    if (method === 0) out.set(name, new Uint8Array(body))
    else if (method === 8) {
      try {
        out.set(name, new Uint8Array(zlib.inflateRawSync(body, { maxOutputLength: MAX_ENTRY_BYTES })))
      } catch {
        throw new ParseError({ format, message: `Could not inflate ZIP entry ${name}` })
      }
    } else throw new ParseError({ format, message: `ZIP entry ${name} uses unsupported compression ${method}` })
    // Count what actually inflated, not the size the directory claims.
    if ((total += out.get(name)!.length) > MAX_TOTAL_BYTES)
      throw new ParseError({ format, message: `ZIP content is over ${MAX_TOTAL_BYTES} bytes once extracted` })
  }
  return out
}

interface XmlNode {
  readonly name: string
  readonly attrs: Record<string, string>
  readonly children: Array<XmlNode | string>
}

function parseXml(text: string): XmlNode {
  const root: XmlNode = { name: "#root", attrs: {}, children: [] }
  const stack: XmlNode[] = [root]
  const parser = new Parser(
    {
      onopentag(name, attrs) {
        const node: XmlNode = { name, attrs, children: [] }
        stack.at(-1)!.children.push(node)
        stack.push(node)
      },
      ontext(text) {
        stack.at(-1)!.children.push(text)
      },
      onclosetag() {
        if (stack.length > 1) stack.pop()
      },
    },
    { xmlMode: true, decodeEntities: true },
  )
  parser.write(text)
  parser.end()
  return root
}

const local = (name: string) => name.slice(name.indexOf(":") + 1)
function* walk(node: XmlNode): Generator<XmlNode> {
  yield node
  for (const child of node.children) if (typeof child !== "string") yield* walk(child)
}
const all = (node: XmlNode, name: string) => [...walk(node)].filter((n) => local(n.name) === name)
const first = (node: XmlNode, name: string) => all(node, name)[0]
function textOf(node: XmlNode, textTag = "t"): string {
  let out = ""
  for (const n of walk(node)) {
    if (local(n.name) === textTag) out += n.children.filter((c): c is string => typeof c === "string").join("")
    else if (local(n.name) === "tab") out += "\t"
  }
  return out
}
const attr = (node: XmlNode, name: string) => Object.entries(node.attrs).find(([key]) => local(key) === name)?.[1]

function entry(files: Map<string, Uint8Array>, name: string, format: Format): string {
  const found = files.get(name.replace(/^\//, ""))
  if (!found) throw new ParseError({ format, message: `Missing part ${name}` })
  return new TextDecoder().decode(found)
}

function relTargets(files: Map<string, Uint8Array>, relsPath: string, baseDir: string): Map<string, string> {
  const raw = files.get(relsPath)
  const out = new Map<string, string>()
  if (!raw) return out
  for (const rel of all(parseXml(new TextDecoder().decode(raw)), "Relationship")) {
    const target = rel.attrs.Target ?? ""
    out.set(rel.attrs.Id ?? "", target.startsWith("/") ? target.slice(1) : normalize(`${baseDir}/${target}`))
  }
  return out
}
function normalize(p: string): string {
  const parts: string[] = []
  for (const seg of p.split("/")) {
    if (seg === "..") parts.pop()
    else if (seg && seg !== ".") parts.push(seg)
  }
  return parts.join("/")
}

// ---------- XLSX ----------

export interface Cell {
  readonly ref: string
  readonly col: number
  readonly row: number
  readonly value: string
  readonly formula?: string
}
export interface Sheet {
  readonly name: string
  readonly dimension?: string
  readonly cells: ReadonlyArray<Cell>
}

function colNumber(letters: string): number {
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n
}
function splitRef(ref: string): { col: number; row: number } {
  const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(ref)
  if (!m) return { col: 0, row: 0 }
  return { col: colNumber(m[1]!), row: Number(m[2]) }
}

/** Every cell of a workbook with its stored value and formula, for the verifiers (3.1). */
export const workbook = (bytes: Uint8Array) => lift(() => readWorkbook(bytes))

/** The labelled values a presentation's charts were drawn from (3.1). */
export const charts = (bytes: Uint8Array) =>
  lift(() =>
    [...readZip(bytes, "pptx")].flatMap(([name, part]) => {
      if (!/^ppt\/charts\/chart[^/]*\.xml$/.test(name)) return []
      const points = (node: XmlNode | undefined) => new Map((node ? all(node, "pt") : []).map((pt) => [pt.attrs.idx, textOf(pt, "v")] as const))
      return all(parseXml(decode(part)), "ser").flatMap((series) => {
        const labels = points(first(series, "cat"))
        return [...points(first(series, "val"))].flatMap(([index, value]) => {
          const label = labels.get(index)
          return label && value !== "" && Number.isFinite(Number(value)) ? [{ chart: path.basename(name), label, value: Number(value) }] : []
        })
      })
    }),
  )

/** Rows of a CSV or TSV file. */
export const csvRows = (text: string) => parseCsv(text, text.split("\n")[0]!.includes("\t") ? "\t" : ",")

function readWorkbook(bytes: Uint8Array): ReadonlyArray<Sheet> {
  const files = readZip(bytes, "xlsx")
  const book = parseXml(entry(files, "xl/workbook.xml", "xlsx"))
  const rels = relTargets(files, "xl/_rels/workbook.xml.rels", "xl")
  const shared = files.has("xl/sharedStrings.xml")
    ? all(parseXml(entry(files, "xl/sharedStrings.xml", "xlsx")), "si").map((si) => textOf(si))
    : []
  return all(book, "sheet").map((sheet) => {
    const target = rels.get(attr(sheet, "id") ?? "")
    const name = sheet.attrs.name ?? "Sheet"
    if (!target) throw new ParseError({ format: "xlsx", message: `Sheet ${name} has no part` })
    const xml = parseXml(entry(files, target, "xlsx"))
    const cells = all(xml, "c").flatMap((c): Cell[] => {
      const ref = c.attrs.r ?? ""
      const f = first(c, "f")
      const v = first(c, "v")
      const raw = v ? textOf(v, "v") : ""
      const type = c.attrs.t
      const value = type === "s" ? (shared[Number(raw)] ?? "") : type === "inlineStr" ? textOf(first(c, "is") ?? c) : raw
      const formula = f ? textOf(f, "f") : undefined
      if (!value && !formula) return []
      return [{ ref, ...splitRef(ref), value, ...(formula ? { formula } : {}) }]
    })
    const dim = first(xml, "dimension")?.attrs.ref
    return { name, ...(dim ? { dimension: dim } : {}), cells }
  })
}

const renderCell = (cell: Cell) => `${cell.ref} = ${cell.value}${cell.formula ? ` (=${cell.formula})` : ""}`
function sheetUnits(sheet: Sheet): string[] {
  const rows = new Map<number, Cell[]>()
  for (const cell of sheet.cells) rows.set(cell.row, [...(rows.get(cell.row) ?? []), cell])
  return [...rows.entries()]
    .toSorted((a, b) => a[0] - b[0])
    .map(([row, cells]) => `[${sheet.name}] row ${row}: ${cells.toSorted((a, b) => a.col - b.col).map(renderCell).join(" | ")}`)
}

// ---------- DOCX ----------

type Block = { readonly heading?: number; readonly text: string }
function readDocx(bytes: Uint8Array): ReadonlyArray<Block> {
  const files = readZip(bytes, "docx")
  const body = first(parseXml(entry(files, "word/document.xml", "docx")), "body")
  if (!body) throw new ParseError({ format: "docx", message: "Document has no body" })
  const blocks: Block[] = []
  for (const child of body.children) {
    if (typeof child === "string") continue
    if (local(child.name) === "p") {
      const style = first(child, "pStyle") ? attr(first(child, "pStyle")!, "val") ?? "" : ""
      const m = /^(?:Heading|heading)\s*(\d)$/.exec(style)
      const heading = style === "Title" ? 0 : m ? Number(m[1]) : undefined
      const text = textOf(child)
      if (text.trim() || heading !== undefined) blocks.push({ ...(heading !== undefined ? { heading } : {}), text })
    } else if (local(child.name) === "tbl") {
      const rows = all(child, "tr").map((tr) => `| ${all(tr, "tc").map((tc) => textOf(tc).trim()).join(" | ")} |`)
      blocks.push({ text: rows.join("\n") })
    }
  }
  return blocks
}

// ---------- PPTX ----------

interface Slide {
  readonly title: string
  readonly text: string
  readonly notes?: string
}
function readPptx(bytes: Uint8Array): ReadonlyArray<Slide> {
  const files = readZip(bytes, "pptx")
  const pres = parseXml(entry(files, "ppt/presentation.xml", "pptx"))
  const rels = relTargets(files, "ppt/_rels/presentation.xml.rels", "ppt")
  const paths = all(pres, "sldId").flatMap((id) => {
    const target = rels.get(attr(id, "id") ?? "")
    return target ? [target] : []
  })
  return paths.map((slidePath) => {
    const paras = all(parseXml(entry(files, slidePath, "pptx")), "p")
      .map((p) => textOf(p).trim())
      .filter(Boolean)
    const dir = slidePath.slice(0, slidePath.lastIndexOf("/"))
    const file = slidePath.slice(slidePath.lastIndexOf("/") + 1)
    const notesPath = [...relTargets(files, `${dir}/_rels/${file}.rels`, dir).values()].find((t) => t.includes("notesSlide"))
    const notes = notesPath && files.has(notesPath)
      ? all(parseXml(entry(files, notesPath, "pptx")), "p").map((p) => textOf(p).trim()).filter(Boolean).join(" ")
      : undefined
    return { title: paras[0] ?? "", text: paras.join("\n"), ...(notes ? { notes } : {}) }
  })
}

// ---------- PDF (poppler) ----------

const run = (cmd: string, args: string[], input: Uint8Array) =>
  Effect.callback<string, ParseError>((resume) => {
    const child = execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (error, stdout) => {
      if (error) {
        const missing = (error as NodeJS.ErrnoException).code === "ENOENT"
        resume(Effect.fail(new ParseError({ format: "pdf", message: missing ? `${cmd} is not installed; PDF extraction is unavailable` : `${cmd} failed: ${error.message}` })))
      } else resume(Effect.succeed(stdout))
    })
    // poppler may exit before reading all of stdin; an EPIPE must not crash the process.
    child.stdin?.on("error", () => {})
    child.stdin?.end(Buffer.from(input))
  })

const pdfPages = (bytes: Uint8Array) =>
  run("pdfinfo", ["-"], bytes).pipe(
    Effect.flatMap((out) => {
      const m = /^Pages:\s+(\d+)/m.exec(out)
      return m ? Effect.succeed(Number(m[1])) : Effect.fail(new ParseError({ format: "pdf", message: "pdfinfo reported no page count" }))
    }),
  )
const pdfText = (bytes: Uint8Array, from: number, to: number) =>
  run("pdftotext", ["-layout", "-f", String(from), "-l", String(to), "-", "-"], bytes)

// ---------- helpers ----------

function parseRange(spec: string, total: number, format: Format): { from: number; to: number } {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+)?)?\s*$/.exec(spec)
  if (!m) throw new SliceNotFoundError({ format, message: `Invalid range "${spec}"; use N or N-M (1-based)` })
  const from = Number(m[1])
  const to = m[2] ? Number(m[2]) : spec.includes("-") ? total : from
  if (from < 1 || from > total || to < from)
    throw new SliceNotFoundError({ format, message: `Range ${spec} is outside 1-${total}` })
  return { from, to: Math.min(to, total) }
}

const CODE_SYMBOL =
  /^(?:export\s+)?(?:default\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|const|let|var|def|fn|func|struct|trait|impl|module)\s+([A-Za-z_$][\w$]*)/

function textSections(lines: ReadonlyArray<string>, format: Format): Array<{ name: string; start: number; end: number; level: number }> {
  const marks: Array<{ name: string; start: number; level: number }> = []
  lines.forEach((line, i) => {
    if (format === "markdown") {
      const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
      if (m) marks.push({ name: m[2]!, start: i, level: m[1]!.length })
    } else {
      const m = CODE_SYMBOL.exec(line)
      if (m) marks.push({ name: m[1]!, start: i, level: 1 })
    }
  })
  return marks.map((mark, i) => {
    const next = marks.slice(i + 1).find((other) => other.level <= mark.level)
    let end = (next?.start ?? lines.length) - 1
    while (end > mark.start && !lines[end]!.trim()) end--
    return { ...mark, end }
  })
}

function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === delimiter) {
      row.push(field)
      field = ""
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++
      row.push(field)
      rows.push(row)
      row = []
      field = ""
    } else field += ch
  }
  if (field || row.length) rows.push([...row, field])
  return rows
}
const csvField = (value: string, delimiter: string) =>
  value.includes(delimiter) || value.includes('"') || value.includes("\n") ? `"${value.replaceAll('"', '""')}"` : value

function jsonPath(data: unknown, path: string): { found: boolean; value?: unknown } {
  const segments = path.startsWith("/")
    ? path.slice(1).split("/").map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"))
    : path.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean)
  let current: unknown = data
  for (const seg of segments) {
    if (current === null || typeof current !== "object" || !(seg in (current as object))) return { found: false }
    current = (current as Record<string, unknown>)[seg]
  }
  return { found: true, value: current }
}

function imageSize(bytes: Uint8Array): Record<string, number> {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }
  if (b.length >= 10 && b.toString("ascii", 0, 3) === "GIF") return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) break
      const marker = b[i + 1]!
      const len = b.readUInt16BE(i + 2)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
      i += 2 + len
    }
  }
  return {}
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const lift = <A>(fn: () => A): Effect.Effect<A, Error> =>
  Effect.try({
    try: fn,
    catch: (error) =>
      error instanceof UnsupportedSliceError || error instanceof SliceNotFoundError || error instanceof ParseError
        ? error
        : new ParseError({ format: "binary", message: error instanceof globalThis.Error ? error.message : String(error) }),
  })

// ---------- inspect ----------

export function inspect(bytes: Uint8Array, format: Format): Effect.Effect<Structure, Error> {
  const base = { format, operations: OPERATIONS[format] }
  switch (format) {
    case "pdf":
      return pdfPages(bytes).pipe(Effect.map((count) => ({ ...base, units: { kind: "pages", count } })))
    case "image":
      return Effect.succeed({ ...base, metadata: { bytes: bytes.length, ...imageSize(bytes) } })
    case "video":
      return run("ffprobe", ["-v", "error", "-protocol_whitelist", "pipe,fd", ...Visual.SAFE_INPUT.slice(2), "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "default=nw=1", "-"], bytes).pipe(
        Effect.map((out) => {
          const meta: Record<string, string | number> = { bytes: bytes.length }
          for (const line of out.split("\n")) {
            const [k, v] = line.split("=")
            if (k && v && !(k in meta)) meta[k] = Number.isFinite(Number(v)) ? Number(v) : v
          }
          return { ...base, metadata: meta }
        }),
        Effect.orElseSucceed(() => ({ ...base, metadata: { bytes: bytes.length, probe: "ffprobe unavailable" } })),
      )
    case "mesh":
      return lift(() => {
        const facts = Visual.meshGeometry(Visual.meshTriangles(bytes))
        return { ...base, metadata: Object.fromEntries(facts.map((f) => f.split(": ") as [string, string])) }
      })
    case "binary":
      return Effect.succeed({ ...base, metadata: { bytes: bytes.length } })
    default:
      return lift(() => inspectSync(bytes, format, base))
  }
}

function inspectSync(bytes: Uint8Array, format: Format, base: Pick<Structure, "format" | "operations">): Structure {
  switch (format) {
    case "json": {
      const data = JSON.parse(decode(bytes)) as unknown
      const fields = Array.isArray(data) ? [`[0..${data.length - 1}]`] : data && typeof data === "object" ? Object.keys(data) : []
      return { ...base, fields, units: { kind: Array.isArray(data) ? "items" : "fields", count: Array.isArray(data) ? data.length : fields.length } }
    }
    case "csv": {
      const text = decode(bytes)
      const rows = parseCsv(text, text.split("\n")[0]!.includes("\t") ? "\t" : ",")
      return { ...base, columns: rows[0] ?? [], units: { kind: "rows", count: Math.max(0, rows.length - 1) } }
    }
    case "xlsx": {
      const sheets = readWorkbook(bytes)
      return {
        ...base,
        units: { kind: "sheets", count: sheets.length },
        sheets: sheets.map((s) => ({ name: s.name, ...(s.dimension ? { dimension: s.dimension } : {}), cells: s.cells.length, formulas: s.cells.filter((c) => c.formula).length })),
      }
    }
    case "docx": {
      const blocks = readDocx(bytes)
      return { ...base, units: { kind: "blocks", count: blocks.length }, sections: blocks.filter((b) => b.heading !== undefined).map((b) => b.text) }
    }
    case "pptx": {
      const slides = readPptx(bytes)
      return { ...base, units: { kind: "slides", count: slides.length }, slides: slides.map((s, i) => ({ n: i + 1, title: s.title })) }
    }
    default: {
      const lines = decode(bytes).split(/\r?\n/)
      const sections = format === "markdown" || format === "code" ? textSections(lines, format).map((s) => s.name) : undefined
      return { ...base, units: { kind: "lines", count: lines.length }, ...(sections ? { sections } : {}) }
    }
  }
}

// ---------- load ----------

function requested(selector: Selector): Operation[] {
  const ops: Operation[] = []
  for (const key of ["full", "lines", "section", "query", "fields", "rows", "columns", "sheet", "range", "slides", "pages", "region", "times", "transcript", "geometry", "preview", "parameters"] as const) {
    const value = selector[key]
    if (value !== undefined && value !== false && !(Array.isArray(value) && value.length === 0)) ops.push(key)
  }
  return ops
}

/**
 * Packs whole units into one page within the token budget; a unit larger than a page is split, never dropped. The
 * cursor is a position in the content (`unit:charOffset`), so it stays exact when the next page's budget differs.
 */
function paginate(units: ReadonlyArray<string>, maxTokens: number, cursor: string | undefined, joiner = "\n", format: Format = "text") {
  const m = /^(\d+)(?::(\d+))?$/.exec(cursor ?? "0")
  if (!m) throw new SliceNotFoundError({ format, message: `Invalid cursor "${cursor}"; pass nextCursor from the previous page` })
  let unit = Number(m[1])
  let offset = Number(m[2] ?? 0)
  if (unit > units.length || (unit < units.length && offset > units[unit]!.length))
    throw new SliceNotFoundError({ format, message: `Cursor "${cursor}" is past the end of this load` })
  const page: string[] = []
  let tokens = 0
  while (unit < units.length) {
    const rest = units[unit]!.slice(offset)
    const cost = Token.estimate(rest) + 1
    if (tokens + cost <= maxTokens) {
      page.push(rest)
      tokens += cost
      unit++
      offset = 0
      continue
    }
    if (page.length > 0) break
    const chunk = rest.slice(0, Math.max(200, maxTokens * 3))
    page.push(chunk)
    tokens += Token.estimate(chunk) + 1
    offset += chunk.length
    if (offset >= units[unit]!.length) {
      unit++
      offset = 0
    }
    break
  }
  const more = unit < units.length
  return {
    content: page.join(joiner),
    truncated: more,
    ...(more ? { nextCursor: offset > 0 ? `${unit}:${offset}` : String(unit) } : {}),
    tokens,
    totalUnits: units.length,
  }
}

export function load(
  bytes: Uint8Array,
  format: Format,
  selector: Selector,
  options: { readonly maxTokens: number; readonly runtimes?: Visual.Runtimes },
): Effect.Effect<Loaded, Error> {
  const ops = requested(selector)
  const supported = OPERATIONS[format]
  const bad = ops.find((op) => !supported.includes(op)) ?? (ops.length === 0 && !supported.includes("full") ? supported[0] : undefined)
  if (bad || supported.length === 0)
    return Effect.fail(
      new UnsupportedSliceError({
        format,
        operation: bad ?? (ops[0] ?? "full"),
        supported: [...supported],
        message:
          supported.length === 0
            ? `${format} artifacts have no text extraction here; use artifact_inspect for metadata or a dedicated tool`
            : ops.length === 0
              ? `${format} artifacts need a slice; supported: ${supported.join(", ")}`
              : `${format} artifacts do not support "${bad}"; supported: ${supported.join(", ")}`,
      }),
    )
  const applied = ops.length === 0 ? (["full"] as Operation[]) : ops
  const done = (unit: string, units: ReadonlyArray<string>, joiner?: string): Loaded => ({
    format,
    applied,
    unit,
    ...paginate(units, options.maxTokens, selector.cursor, joiner, format),
  })

  const visual = <A>(effect: Effect.Effect<A, Visual.VisualError>) =>
    effect.pipe(Effect.mapError((e) => new SliceNotFoundError({ format, message: e.message })))
  const pictures = (images: ReadonlyArray<Visual.Image>, extra?: { nextCursor?: string; total?: number }): Loaded => ({
    format,
    applied,
    unit: "images",
    content: images.map((i) => `[${i.label}: ${i.width}x${i.height} image attached]`).join("\n"),
    totalUnits: extra?.total ?? images.length,
    truncated: extra?.nextCursor !== undefined,
    ...(extra?.nextCursor ? { nextCursor: extra.nextCursor } : {}),
    tokens: images.reduce((sum, i) => sum + Visual.imageTokens(i.width, i.height), 0),
    images,
  })
  if (format === "image") return visual(Visual.image(bytes, selector.region)).pipe(Effect.map((img) => pictures([img])))
  if (format === "video") {
    if (selector.transcript) return visual(Visual.transcript(bytes, options.runtimes)).pipe(Effect.flatMap((srt) => lift(() => done("lines", srt.split(/\r?\n/)))))
    return visual(Visual.frames(bytes, selector.times!, selector.count, selector.cursor, options.maxTokens, options.runtimes)).pipe(
      Effect.map((r) => pictures(r.images, { nextCursor: r.nextCursor, total: r.total })),
    )
  }
  if (format === "mesh") {
    return visual(Effect.try({ try: () => Visual.meshTriangles(bytes), catch: (e) => e as Visual.VisualError })).pipe(
      Effect.flatMap((tris) =>
        visual(selector.preview ? Visual.attempt(() => pictures([Visual.meshPreview(tris)])) : Visual.attempt(() => done("facts", Visual.meshGeometry(tris)))),
      ),
    )
  }
  if (format === "cad" && (selector.geometry || selector.preview)) {
    const kind = Visual.cadKind(bytes)
    if (kind === "dxf") return Effect.fail(new SliceNotFoundError({ format, message: "DXF drawings are 2D; load them as text (full, lines or query)" }))
    return visual(kind === "step" ? Visual.step(bytes, !!selector.preview, options.runtimes) : Visual.scad(bytes, !!selector.preview, options.runtimes)).pipe(
      Effect.map((r) => (r.facts ? done("facts", r.facts) : pictures([r.preview!]))),
    )
  }
  if (format === "cad" && selector.parameters) return lift(() => done("parameters", Visual.scadParameters(decode(bytes))))

  if (format === "pdf") {
    return pdfPages(bytes).pipe(
      Effect.flatMap((total) =>
        lift(() => (selector.pages ? parseRange(selector.pages, total, format) : { from: 1, to: total })).pipe(
          Effect.flatMap(({ from, to }) =>
            pdfText(bytes, from, to).pipe(
              Effect.flatMap((text) =>
                lift(() => {
                  const pages = text.split("\f").slice(0, to - from + 1).map((p, i) => `--- page ${from + i} ---\n${p.trimEnd()}`)
                  return done("pages", selector.query ? matching(pages, selector.query) : pages)
                }),
              ),
            ),
          ),
        ),
      ),
    )
  }

  return lift(() => {
    switch (format) {
      case "json": {
        const data = JSON.parse(decode(bytes)) as unknown
        if (!selector.fields?.length) return done("lines", JSON.stringify(data, null, 2).split("\n"))
        const picked: Record<string, unknown> = {}
        for (const field of selector.fields) {
          const hit = jsonPath(data, field)
          if (!hit.found) throw new SliceNotFoundError({ format, message: `Field "${field}" does not exist` })
          picked[field] = hit.value
        }
        return done("lines", JSON.stringify(picked, null, 2).split("\n"))
      }
      case "csv": {
        const text = decode(bytes)
        const delimiter = text.split("\n")[0]!.includes("\t") ? "\t" : ","
        const [header = [], ...body] = parseCsv(text, delimiter)
        const cols = selector.columns?.length
          ? selector.columns.map((name) => {
              const idx = header.indexOf(name)
              if (idx < 0) throw new SliceNotFoundError({ format, message: `Column "${name}" does not exist; columns: ${header.join(", ")}` })
              return idx
            })
          : header.map((_, i) => i)
        let rows = body
        if (selector.rows) {
          const { from, to } = parseRange(selector.rows, body.length, format)
          rows = body.slice(from - 1, to)
        }
        if (selector.query) {
          const q = selector.query.toLowerCase()
          rows = rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(q)))
        }
        const render = (row: string[]) => cols.map((i) => csvField(row[i] ?? "", delimiter)).join(delimiter)
        // The header heads every page so a later page still names its columns.
        const page = done("rows", rows.map(render))
        return { ...page, content: [render(header), page.content].filter(Boolean).join("\n") }
      }
      case "xlsx": {
        const sheets = readWorkbook(bytes)
        const chosen = selector.sheet ? sheets.filter((s) => s.name === selector.sheet) : sheets
        if (selector.sheet && chosen.length === 0)
          throw new SliceNotFoundError({ format, message: `Sheet "${selector.sheet}" does not exist; sheets: ${sheets.map((s) => s.name).join(", ")}` })
        let units = chosen.flatMap(sheetUnits)
        if (selector.range) {
          if (chosen.length !== 1) throw new SliceNotFoundError({ format, message: "A cell range needs one sheet" })
          const [a, b = a] = selector.range.split(":")
          const lo = splitRef(a!)
          const hi = splitRef(b!)
          if (!lo.row || !hi.row) throw new SliceNotFoundError({ format, message: `Invalid cell range "${selector.range}"` })
          const inRange = chosen[0]!.cells.filter((c) => c.col >= Math.min(lo.col, hi.col) && c.col <= Math.max(lo.col, hi.col) && c.row >= Math.min(lo.row, hi.row) && c.row <= Math.max(lo.row, hi.row))
          units = sheetUnits({ ...chosen[0]!, cells: inRange })
        }
        return done("rows", units)
      }
      case "docx": {
        const blocks = readDocx(bytes)
        let chosen = blocks
        if (selector.section) {
          const idx = blocks.findIndex((b) => b.heading !== undefined && b.text.toLowerCase().includes(selector.section!.toLowerCase()))
          if (idx < 0) throw new SliceNotFoundError({ format, message: `Section "${selector.section}" does not exist` })
          const level = blocks[idx]!.heading!
          const end = blocks.findIndex((b, i) => i > idx && b.heading !== undefined && b.heading <= level)
          chosen = blocks.slice(idx, end < 0 ? undefined : end)
        }
        const units = chosen.map((b) => (b.heading !== undefined ? `${"#".repeat(Math.max(1, b.heading))} ${b.text}` : b.text))
        return done("blocks", selector.query ? matching(units, selector.query) : units, "\n\n")
      }
      case "pptx": {
        const slides = readPptx(bytes)
        const { from, to } = selector.slides ? parseRange(selector.slides, slides.length, format) : { from: 1, to: slides.length }
        const units = slides.slice(from - 1, to).map((s, i) => `--- slide ${from + i} ---\n${s.text}${s.notes ? `\nNotes: ${s.notes}` : ""}`)
        return done("slides", selector.query ? matching(units, selector.query) : units, "\n\n")
      }
      default: {
        const lines = decode(bytes).split(/\r?\n/)
        if (selector.lines) {
          const { from, to } = parseRange(selector.lines, lines.length, format)
          return done("lines", lines.slice(from - 1, to))
        }
        if (selector.section) {
          const want = selector.section.toLowerCase()
          const sections = textSections(lines, format)
          const hit = sections.find((s) => s.name.toLowerCase() === want) ?? sections.find((s) => s.name.toLowerCase().includes(want))
          if (!hit) throw new SliceNotFoundError({ format, message: `Section "${selector.section}" does not exist; sections: ${sections.map((s) => s.name).join(", ")}` })
          return done("lines", lines.slice(hit.start, hit.end + 1))
        }
        if (selector.query) return done("lines", matching(lines.map((line, i) => `${i + 1}: ${line}`), selector.query))
        return done("lines", lines)
      }
    }
  })
}

function matching(units: ReadonlyArray<string>, query: string): string[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return units.filter((unit) => terms.some((term) => unit.toLowerCase().includes(term)))
}

// ---------- chunks (3.3 knowledge index) ----------

/** One indexable piece of a file: its text as the extractor produced it and the selector `load` reopens it with. */
export interface Chunk {
  readonly label: string
  readonly selector: Selector
  readonly text: string
  /** Declared names in the piece (code symbols), for exact identifier lookup. */
  readonly symbols: ReadonlyArray<string>
}

/**
 * Tokens a piece aims for when a structural unit (section, sheet, row run) is larger. It only sets ranking granularity:
 * every unit is indexed whole, split into consecutive pieces, never dropped.
 */
export const PIECE_TOKENS = 512

/**
 * Splits a file along its own structure with the same extractors `inspect` and `load` use: Markdown headings, code
 * symbols, JSON pointers, CSV row runs, worksheets, document headings, slides and PDF pages. Each piece carries the
 * `load` selector that returns its original region. Formats without text extraction fail with `UnsupportedSliceError`.
 */
export function chunks(bytes: Uint8Array, format: Format): Effect.Effect<ReadonlyArray<Chunk>, Error> {
  if (format === "pdf")
    return pdfPages(bytes).pipe(
      Effect.flatMap((total) => pdfText(bytes, 1, total)),
      Effect.map((text) =>
        text
          .split("\f")
          .map((page, i) => ({ label: `page ${i + 1}`, selector: { pages: String(i + 1) }, text: page.trim(), symbols: [] }))
          .filter((piece) => piece.text.length > 0),
      ),
    )
  if (format === "image" || format === "video" || format === "mesh" || format === "binary")
    return Effect.fail(
      new UnsupportedSliceError({ format, operation: "chunks", supported: [], message: `${format} files have no text to index` }),
    )
  return lift(() => chunksSync(bytes, format))
}

function chunksSync(bytes: Uint8Array, format: Format): Chunk[] {
  switch (format) {
    case "json":
      return jsonChunks(JSON.parse(decode(bytes)) as unknown, "")
    case "csv": {
      const text = decode(bytes)
      const delimiter = text.split("\n")[0]!.includes("\t") ? "\t" : ","
      const [header = [], ...body] = parseCsv(text, delimiter)
      const head = header.map((cell) => csvField(cell, delimiter)).join(delimiter)
      return runs(body.map((row) => row.map((cell) => csvField(cell, delimiter)).join(delimiter))).map((run) => ({
        label: `rows ${run.from}-${run.to}`,
        selector: { rows: `${run.from}-${run.to}` },
        text: `${head}\n${run.text}`,
        symbols: [],
      }))
    }
    case "xlsx":
      return readWorkbook(bytes).flatMap((sheet) => {
        const rows = new Map<number, Cell[]>()
        for (const cell of sheet.cells) rows.set(cell.row, [...(rows.get(cell.row) ?? []), cell])
        const ordered = [...rows.entries()].toSorted((a, b) => a[0] - b[0])
        const cols = sheet.cells.map((cell) => cell.col)
        const left = colLetters(Math.min(...cols, 1))
        const right = colLetters(Math.max(...cols, 1))
        return runs(ordered.map(([row, cells]) => `[${sheet.name}] row ${row}: ${cells.toSorted((a, b) => a.col - b.col).map(renderCell).join(" | ")}`)).map(
          (run) => {
            const first = ordered[run.from - 1]![0]
            const last = ordered[run.to - 1]![0]
            return {
              label: `${sheet.name} rows ${first}-${last}`,
              selector: { sheet: sheet.name, range: `${left}${first}:${right}${last}` },
              text: run.text,
              symbols: [],
            }
          },
        )
      })
    case "docx": {
      const blocks = readDocx(bytes)
      const starts = blocks.flatMap((block, i) => (block.heading !== undefined ? [i] : []))
      const bounds = [...(starts[0] === 0 ? [] : [0]), ...starts]
      return bounds.flatMap((start, i) => {
        const part = blocks.slice(start, bounds[i + 1] ?? blocks.length)
        const heading = part[0]?.heading !== undefined ? part[0].text : undefined
        const text = part.map((b) => (b.heading !== undefined ? `${"#".repeat(Math.max(1, b.heading))} ${b.text}` : b.text)).join("\n\n")
        // Text before the first heading has no section of its own; the whole document reopens it.
        return text.trim() ? [{ label: heading ?? "(start)", selector: heading ? { section: heading } : { full: true }, text, symbols: [] }] : []
      })
    }
    case "pptx":
      return readPptx(bytes).flatMap((slide, i) => {
        const text = `${slide.text}${slide.notes ? `\nNotes: ${slide.notes}` : ""}`
        return text.trim() ? [{ label: `slide ${i + 1}${slide.title ? `: ${slide.title}` : ""}`, selector: { slides: String(i + 1) }, text, symbols: [] }] : []
      })
    default:
      return lineChunks(decode(bytes).split(/\r?\n/), format)
  }
}

/** Markdown and code split at every heading or top-level symbol (no overlap); long spans and plain text by paragraph runs. */
function lineChunks(lines: ReadonlyArray<string>, format: Format): Chunk[] {
  const marks = format === "markdown" || format === "code" ? textSections(lines, format) : []
  const starts = [...new Set([0, ...marks.map((mark) => mark.start)])].toSorted((a, b) => a - b)
  const trail: string[] = []
  return starts.flatMap((start, i) => {
    const end = (starts[i + 1] ?? lines.length) - 1
    const mark = marks.find((m) => m.start === start)
    if (mark && format === "markdown") trail.splice(mark.level - 1, trail.length, mark.name)
    const label = mark ? (format === "markdown" ? trail.filter(Boolean).join(" > ") : mark.name) : "(start)"
    const span = lines.slice(start, end + 1)
    return runs(span, "\n", true).flatMap((run) => {
      const text = run.text.trim()
      if (!text) return []
      // Blank lines at either edge are not part of the region a selector reopens.
      const first = span.findIndex((line, j) => j >= run.from - 1 && line.trim().length > 0)
      const last = span.findLastIndex((line, j) => j < run.to && line.trim().length > 0)
      const from = start + first + 1
      const to = start + last + 1
      const symbols =
        format === "code" ? [...new Set(span.slice(first, last + 1).flatMap((line) => CODE_SYMBOL.exec(line.trim())?.[1] ?? []))] : []
      return [{ label, selector: { lines: `${from}-${to}` }, text, symbols }]
    })
  })
}

/** Consecutive units grouped up to {@link PIECE_TOKENS}; 1-based inclusive unit numbers. A paragraph run breaks at blank lines when it can. */
function runs(units: ReadonlyArray<string>, joiner = "\n", paragraphs = false) {
  const out: Array<{ from: number; to: number; text: string }> = []
  let from = 0
  let tokens = 0
  units.forEach((unit, i) => {
    tokens += Token.estimate(unit) + 1
    const last = i === units.length - 1
    const boundary = !paragraphs || !unit.trim() || tokens >= PIECE_TOKENS * 2
    if (last || (tokens >= PIECE_TOKENS && boundary)) {
      out.push({ from: from + 1, to: i + 1, text: units.slice(from, i + 1).join(joiner) })
      from = i + 1
      tokens = 0
    }
  })
  return out
}

function jsonChunks(value: unknown, pointer: string): Chunk[] {
  const text = JSON.stringify(value, null, 2) ?? "null"
  const nested = value !== null && typeof value === "object" && Object.keys(value).length > 0
  if (nested && (Token.estimate(text) > PIECE_TOKENS || pointer === ""))
    return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
      jsonChunks(child, `${pointer}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`),
    )
  const label = pointer || "/"
  return [{ label, selector: pointer ? { fields: [pointer] } : { full: true }, text: `${label}: ${text}`, symbols: [] }]
}

function colLetters(n: number): string {
  return n <= 0 ? "" : colLetters(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + ((n - 1) % 26))
}
