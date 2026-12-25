import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Exit } from "effect"
import { ArtifactFormat } from "@opencode/core/artifact/format"
import { workbook, zip } from "./lib/ooxml"

const enc = (text: string) => new TextEncoder().encode(text)
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const fails = async <A, E>(effect: Effect.Effect<A, E>) => {
  const exit = await Effect.runPromiseExit(effect)
  expect(Exit.isFailure(exit)).toBe(true)
  return exit
}

describe("ArtifactFormat — declared format adapters (2.0C)", () => {
  test("detects formats from path and kind and declares operations honestly", () => {
    expect(ArtifactFormat.detect("model.xlsx")).toBe("xlsx")
    expect(ArtifactFormat.detect("notes/README.md")).toBe("markdown")
    expect(ArtifactFormat.detect("src/a.ts")).toBe("code")
    expect(ArtifactFormat.detect("data.json")).toBe("json")
    expect(ArtifactFormat.detect("run.log")).toBe("log")
    expect(ArtifactFormat.detect("photo.png")).toBe("image")
    expect(ArtifactFormat.operations("xlsx")).toEqual(expect.arrayContaining(["full", "sheet", "range"]))
    expect(ArtifactFormat.operations("image")).not.toContain("lines")
  })

  test("markdown: inspect lists headings without content; load returns only the requested section", async () => {
    const doc = "# Intro\nhello\n## Revenue\nR1 line\nR2 line\n## Costs\nUNRELATED cost text\n# Appendix\nZ"
    const structure = await run(ArtifactFormat.inspect(enc(doc), "markdown"))
    expect(structure.sections).toEqual(["Intro", "Revenue", "Costs", "Appendix"])
    expect(JSON.stringify(structure)).not.toContain("UNRELATED")
    const loaded = await run(ArtifactFormat.load(enc(doc), "markdown", { section: "Revenue" }, { maxTokens: 4000 }))
    expect(loaded.content).toContain("R2 line")
    expect(loaded.content).not.toContain("UNRELATED")
    expect(loaded.truncated).toBe(false)
  })

  test("code: a named top-level symbol region and a line range", async () => {
    const src = "import x from 'y'\nexport function alpha() {\n  return 1\n}\n\nexport class Beta {\n  m() {}\n}\nconst gamma = 3\n"
    const structure = await run(ArtifactFormat.inspect(enc(src), "code"))
    expect(structure.sections).toEqual(["alpha", "Beta", "gamma"])
    const region = await run(ArtifactFormat.load(enc(src), "code", { section: "Beta" }, { maxTokens: 4000 }))
    expect(region.content).toContain("class Beta")
    expect(region.content).not.toContain("alpha")
    const lines = await run(ArtifactFormat.load(enc(src), "code", { lines: "2-3" }, { maxTokens: 4000 }))
    expect(lines.content).toBe("export function alpha() {\n  return 1")
  })

  test("json: loads only requested fields by dot path and JSON pointer, reports missing fields", async () => {
    const data = { revenue: { y1: 100, y2: 140 }, secrets: { token: "UNRELATED" }, rows: [{ a: 1 }, { a: 2 }] }
    const bytes = enc(JSON.stringify(data))
    const structure = await run(ArtifactFormat.inspect(bytes, "json"))
    expect(structure.fields).toEqual(["revenue", "secrets", "rows"])
    const loaded = await run(ArtifactFormat.load(bytes, "json", { fields: ["revenue.y2", "/rows/1/a"] }, { maxTokens: 4000 }))
    expect(JSON.parse(loaded.content)).toEqual({ "revenue.y2": 140, "/rows/1/a": 2 })
    expect(loaded.content).not.toContain("UNRELATED")
    await fails(ArtifactFormat.load(bytes, "json", { fields: ["nope.deep"] }, { maxTokens: 4000 }))
  })

  test("csv: rows and named columns", async () => {
    const csv = 'region,revenue,note\nnorth,10,"a, quoted"\nsouth,20,x\neast,30,UNRELATED\n'
    const structure = await run(ArtifactFormat.inspect(enc(csv), "csv"))
    expect(structure.columns).toEqual(["region", "revenue", "note"])
    expect(structure.units).toEqual({ kind: "rows", count: 3 })
    const loaded = await run(ArtifactFormat.load(enc(csv), "csv", { rows: "1-2", columns: ["region", "revenue"] }, { maxTokens: 4000 }))
    expect(loaded.content).toBe("region,revenue\nnorth,10\nsouth,20")
  })

  test("xlsx: lists sheets with dimensions and formula counts; loads one worksheet range with formulas", async () => {
    const bytes = workbook()
    const structure = await run(ArtifactFormat.inspect(bytes, "xlsx"))
    expect(structure.sheets).toEqual([
      { name: "Assumptions", dimension: "A1:B2", cells: 3, formulas: 0 },
      { name: "Projection", dimension: "A1:C3", cells: 5, formulas: 2 },
    ])
    expect(JSON.stringify(structure)).not.toContain("SECRET-ASSUMPTION")
    const loaded = await run(ArtifactFormat.load(bytes, "xlsx", { sheet: "Projection" }, { maxTokens: 4000 }))
    expect(loaded.content).toContain("C1 = 112 (=B1*(1+Assumptions!B1))")
    expect(loaded.content).toContain("A1 = Revenue")
    expect(loaded.content).not.toContain("SECRET-ASSUMPTION")
    const range = await run(ArtifactFormat.load(bytes, "xlsx", { sheet: "Projection", range: "C1:C3" }, { maxTokens: 4000 }))
    expect(range.content).toContain("C3 = 212 (=SUM(B1:C1))")
    expect(range.content).not.toContain("A1")
    await fails(ArtifactFormat.load(bytes, "xlsx", { sheet: "Missing" }, { maxTokens: 4000 }))
  })

  test("docx: headings, one section and tables", async () => {
    const p = (text: string, style?: string) =>
      `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t>${text}</w:t></w:r></w:p>`
    const bytes = zip({
      "word/document.xml": `<w:document><w:body>${p("Report", "Title")}${p("Summary", "Heading1")}${p("Key result")}<w:tbl><w:tr><w:tc>${p("Year")}</w:tc><w:tc>${p("Rev")}</w:tc></w:tr><w:tr><w:tc>${p("Y1")}</w:tc><w:tc>${p("100")}</w:tc></w:tr></w:tbl>${p("Risks", "Heading1")}${p("UNRELATED risk")}</w:body></w:document>`,
    })
    const structure = await run(ArtifactFormat.inspect(bytes, "docx"))
    expect(structure.sections).toEqual(["Report", "Summary", "Risks"])
    const loaded = await run(ArtifactFormat.load(bytes, "docx", { section: "Summary" }, { maxTokens: 4000 }))
    expect(loaded.content).toContain("Key result")
    expect(loaded.content).toContain("| Y1 | 100 |")
    expect(loaded.content).not.toContain("UNRELATED")
  })

  test("pptx: slides in presentation order with speaker notes", async () => {
    const slide = (title: string) => `<p:sld><a:p><a:r><a:t>${title}</a:t></a:r></a:p><a:p><a:r><a:t>body of ${title}</a:t></a:r></a:p></p:sld>`
    const bytes = zip({
      "ppt/presentation.xml": '<p:presentation><p:sldIdLst><p:sldId r:id="rId3"/><p:sldId r:id="rId2"/></p:sldIdLst></p:presentation>',
      "ppt/_rels/presentation.xml.rels":
        '<Relationships><Relationship Id="rId2" Target="slides/slide1.xml"/><Relationship Id="rId3" Target="slides/slide2.xml"/></Relationships>',
      "ppt/slides/slide1.xml": slide("UNRELATED second"),
      "ppt/slides/slide2.xml": slide("Opening"),
      "ppt/slides/_rels/slide2.xml.rels": '<Relationships><Relationship Id="rId1" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
      "ppt/notesSlides/notesSlide1.xml": "<p:notes><a:p><a:r><a:t>Say hello</a:t></a:r></a:p></p:notes>",
    })
    const structure = await run(ArtifactFormat.inspect(bytes, "pptx"))
    expect(structure.slides).toEqual([
      { n: 1, title: "Opening" },
      { n: 2, title: "UNRELATED second" },
    ])
    const loaded = await run(ArtifactFormat.load(bytes, "pptx", { slides: "1" }, { maxTokens: 4000 }))
    expect(loaded.content).toContain("body of Opening")
    expect(loaded.content).toContain("Notes: Say hello")
    expect(loaded.content).not.toContain("UNRELATED")
  })

  const hasPdfTools = (() => {
    try {
      execFileSync("pdftotext", ["-v"], { stdio: "ignore" })
      execFileSync("typst", ["--version"], { stdio: "ignore" })
      return true
    } catch {
      return false
    }
  })()

  test.skipIf(!hasPdfTools)("pdf: page count and a page range through poppler", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "artfmt-"))
    fs.writeFileSync(path.join(dir, "d.typ"), "= One\nAlpha\n#pagebreak()\n= Two\nBeta\n#pagebreak()\nUNRELATED three\n")
    execFileSync("typst", ["compile", path.join(dir, "d.typ"), path.join(dir, "d.pdf")])
    const bytes = new Uint8Array(fs.readFileSync(path.join(dir, "d.pdf")))
    const structure = await run(ArtifactFormat.inspect(bytes, "pdf"))
    expect(structure.units).toEqual({ kind: "pages", count: 3 })
    const loaded = await run(ArtifactFormat.load(bytes, "pdf", { pages: "2" }, { maxTokens: 4000 }))
    expect(loaded.content).toContain("Beta")
    expect(loaded.content).not.toContain("UNRELATED")
    fs.rmSync(dir, { recursive: true, force: true })
  })

  test("unsupported slice operations are reported, never silently dumped", async () => {
    const exit = await fails(ArtifactFormat.load(enc("a,b\n1,2"), "csv", { sheet: "x" }, { maxTokens: 4000 }))
    expect(JSON.stringify(exit)).toContain("UnsupportedSliceError")
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0, 0, 0, 0, 200])
    const structure = await run(ArtifactFormat.inspect(png, "image"))
    expect(structure.metadata).toMatchObject({ width: 256, height: 200 })
    await fails(ArtifactFormat.load(png, "image", { full: true }, { maxTokens: 4000 }))
  })

  test("full loads page by token budget with a cursor so nothing is dropped silently", async () => {
    const text = Array.from({ length: 400 }, (_, i) => `line ${i + 1} ${"x".repeat(40)}`).join("\n")
    const first = await run(ArtifactFormat.load(enc(text), "text", { full: true }, { maxTokens: 500 }))
    expect(first.truncated).toBe(true)
    expect(first.nextCursor).toBeDefined()
    expect(first.content).toContain("line 1 ")
    const second = await run(ArtifactFormat.load(enc(text), "text", { full: true, cursor: first.nextCursor }, { maxTokens: 500 }))
    expect(second.content.split("\n")[0]).toBe(`line ${Number(first.nextCursor) + 1} ${"x".repeat(40)}`)
    // A one-line file far bigger than a page, paged with a budget that changes between calls, loses and repeats nothing.
    const minified = JSON.stringify({ data: Array.from({ length: 4000 }, (_, i) => `v${i}`) })
    const parts: string[] = []
    let at: string | undefined = undefined
    let budget = 300
    do {
      const page: ArtifactFormat.Loaded = await run(ArtifactFormat.load(enc(minified), "text", { full: true, ...(at ? { cursor: at } : {}) }, { maxTokens: budget }))
      parts.push(page.content)
      at = page.nextCursor
      budget = budget === 300 ? 900 : 300
    } while (at)
    expect(parts.join("")).toBe(minified)
    await fails(ArtifactFormat.load(enc(text), "text", { full: true, cursor: "1.5" }, { maxTokens: 500 }))
    let cursor: string | undefined = undefined
    const seen: string[] = []
    do {
      const page: ArtifactFormat.Loaded = await run(ArtifactFormat.load(enc(text), "text", { full: true, ...(cursor ? { cursor } : {}) }, { maxTokens: 500 }))
      seen.push(page.content)
      cursor = page.nextCursor
    } while (cursor)
    expect(seen.join("\n")).toBe(text)
  })

  test("refuses zip bombs and malformed containers", async () => {
    await fails(ArtifactFormat.inspect(enc("not a zip"), "xlsx"))
    const huge = zip({ "xl/workbook.xml": "<workbook>" + "<sheets/>".repeat(10) + "</workbook>" })
    await fails(ArtifactFormat.inspect(huge, "docx"))
    // Two directory entries pointing at one body are refused (the zip-bomb amplification trick).
    const one = Buffer.from(zip({ "word/document.xml": "<w:document><w:body/></w:document>" }))
    const eocd = one.length - 22
    const cdStart = one.readUInt32LE(eocd + 16)
    const cd = one.subarray(cdStart, eocd)
    const tail = Buffer.from(one.subarray(eocd))
    tail.writeUInt16LE(2, 8)
    tail.writeUInt16LE(2, 10)
    tail.writeUInt32LE(cd.length * 2, 12)
    const doubled = new Uint8Array(Buffer.concat([one.subarray(0, cdStart), cd, cd, tail]))
    const exit = await fails(ArtifactFormat.inspect(doubled, "docx"))
    expect(JSON.stringify(exit)).toContain("reuses another entry")
  })
})
