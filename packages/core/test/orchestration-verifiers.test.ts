import { describe, expect, test } from "bun:test"
import path from "path"
import { TestLLM } from "@opencode/ai/testing"
import { Verifiers } from "@opencode/core/orchestration/verifiers/index"
import { CitationVerifier } from "@opencode/core/orchestration/verifiers/citations"
import { ConsistencyVerifier } from "@opencode/core/orchestration/verifiers/consistency"
import { SpreadsheetVerifier } from "@opencode/core/orchestration/verifiers/spreadsheet"
import { VerifierOffice } from "@opencode/core/orchestration/verifiers/office"
import { Effect, Layer } from "effect"
import { git, initRepo } from "./fixture/git"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { zip } from "./lib/ooxml"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"

const it = testEffect(Layer.empty)
// Installed is not enough: a Flatpak LibreOffice cannot open files under /tmp, where tests run. Run with TMPDIR under the home folder.
const office = await Effect.runPromise(
  VerifierOffice.scratch((directory) =>
    Effect.promise(() => Bun.write(path.join(directory, "probe.csv"), "a,1\n")).pipe(
      Effect.andThen(VerifierOffice.convert(path.join(directory, "probe.csv"), "pdf", directory)),
      Effect.map((converted) => "file" in converted),
    ),
  ),
)
const poppler = Boolean(Bun.which("pdftotext") && Bun.which("pdftoppm"))

type Cell = string | number | { readonly f: string; readonly v?: number }

/** A workbook Office programs open: text, numbers, and formulas with the result another program stored. */
const sheet = (rows: ReadonlyArray<ReadonlyArray<Cell>>) => {
  const cell = (value: Cell, ref: string) =>
    typeof value === "string"
      ? `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`
      : typeof value === "number"
        ? `<c r="${ref}"><v>${value}</v></c>`
        : `<c r="${ref}"><f>${value.f}</f>${value.v === undefined ? "" : `<v>${value.v}</v>`}</c>`
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml"
  return zip({
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook ${ns} xmlns:r="${rel}"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${ns}><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => cell(value, `${"ABCDEF"[c]}${r + 1}`)).join("")}</row>`).join("")}</sheetData></worksheet>`,
  })
}

/** A one-page PDF with one line of text starting at `x`. */
const pdf = (text: string, x: number) => {
  const stream = `BT /F1 24 Tf ${x} 700 Td (${text}) Tj ET`
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]
  const parts = objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`)
  const offsets = parts.map((_, index) => 9 + parts.slice(0, index).join("").length)
  const body = `%PDF-1.4\n${parts.join("")}`
  return `${body}xref\n0 6\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`
}

const checking = (files: Record<string, string | Uint8Array>, linked: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const directory = (yield* tmpdirScoped()).path
    yield* Effect.forEach(Object.entries(files), ([name, content]) => Effect.promise(() => Bun.write(path.join(directory, name), content)))
    return yield* Verifiers.check({ directory, changed: Object.keys(files).filter((file) => !linked.includes(file)), linked })
  })

describe("spreadsheets are recalculated", () => {
  ;(office ? it.live : it.live.skip)("a stored result the formula does not give fails, with both values", () =>
    Effect.gen(function* () {
      const report = yield* checking({ "budget.xlsx": sheet([["Rent", 1000], ["Food", 250], ["Total", { f: "SUM(B1:B2)", v: 9999 }]]) })
      expect(report.failed).toEqual(["budget.xlsx: Budget!B3 (=SUM(B1:B2)) stores 9999 but recalculates to 1250"])
    }), 60_000)

  ;(office ? it.live : it.live.skip)("an error no program has calculated yet is found, and a correct sheet passes", () =>
    Effect.gen(function* () {
      expect((yield* checking({ "a.xlsx": sheet([["Rent", 1000], ["Share", { f: "B1/0" }]]) })).failed).toEqual(["a.xlsx: Budget!B2 (=B1/0) gives #DIV/0!"])
      const good = yield* checking({ "b.xlsx": sheet([["Rent", 1000], ["Food", 250], ["Total", { f: "SUM(B1:B2)", v: 1250 }]]) })
      expect(good.failed).toEqual([])
      expect(good.notes.join()).toContain("recalculated the 1 formulas of b.xlsx")
    }), 60_000)

  it.live("a typed total that does not add up is noted; a file that is no workbook fails", () =>
    Effect.gen(function* () {
      const typed = yield* checking({ "t.xlsx": sheet([["Rent", 1000], ["Food", 250], ["Total", 1300]]) })
      expect(typed.failed).toEqual([])
      expect(typed.notes.join()).toContain("add up to 1250")
      expect((yield* checking({ "x.xlsx": "not a workbook" })).failed.join()).toContain("cannot be opened")
    }))

  test("random and dated sheets are not compared", () => {
    const cells = (value: string) => [{ name: "S", cells: [{ ref: "A1", col: 1, row: 1, value, formula: "RAND()" }] }]
    expect(SpreadsheetVerifier.compare(cells("0.1"), cells("0.9"))).toEqual([])
  })
})

describe("documents are rendered", () => {
  ;(poppler ? it.live : it.live.skip)("text off the page, template text, a blank or a broken file fail; a good page passes", () =>
    Effect.gen(function* () {
      const failed = (content: string) => checking({ "r.pdf": content }).pipe(Effect.map((report) => report.failed.join()))
      const spilling = pdf("A heading that is far too long for where it starts", 400)
      // Only Ghostscript sees text past the edge; without it the report says the edge was not checked.
      if (Bun.which("gs")) expect(yield* failed(spilling)).toContain("runs off the edge of page 1")
      else expect((yield* checking({ "r.pdf": spilling })).notes.join()).toContain("text off the page was not checked")
      expect(yield* failed(pdf("Lorem ipsum dolor", 72))).toContain("template text was left on page 1")
      expect(yield* failed(pdf("", 72))).toContain("blank on every page")
      expect(yield* failed("not a pdf")).toContain("does not open")
      expect(yield* failed(pdf("Quarterly report", 72))).toBe("")
    }), 60_000)

  ;(office && poppler ? it.live : it.live.skip)("a Word file is rendered; one that is not a document fails", () =>
    Effect.gen(function* () {
      const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
      const docx = zip({
        "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
        "word/document.xml": `<w:document ${ns}><w:body><w:p><w:r><w:t>Refund policy</w:t></w:r></w:p></w:body></w:document>`,
      })
      const good = yield* checking({ "policy.docx": docx })
      expect(good.failed).toEqual([])
      expect(good.notes.join()).toContain("harness rendered policy.docx: 1 page(s)")
      expect((yield* checking({ "bad.docx": zip({ "a.txt": "no" }) })).failed.join()).toContain("does not open")
    }), 60_000)
})

describe("citations resolve", () => {
  test("a number the source list lacks is found; code, links and texts with no source list are not citations", () => {
    expect(CitationVerifier.numbered("Solar grew [1], wind too [2, 4].\n\n## Sources\n1. https://a.example\n[2] https://b.example\n")).toEqual({ used: ["1", "2", "4"], missing: ["4"] })
    expect(CitationVerifier.numbered("Use `list[9]` and [3](https://x.example).\n\n## References\n- [1] a")).toEqual({ used: [], missing: [] })
    expect(CitationVerifier.numbered("The array[7] is read first.")).toBeUndefined()
  })

  it.live("a cited line that is not there fails; a real one is handed on with what it says", () =>
    Effect.gen(function* () {
      const files = { "src/a.ts": "export const RETRIES = 3\n" }
      const bad = yield* checking({ ...files, "r.md": "It retries 3 times (src/a.ts:40). See src/gone.ts:1 and example.com:8080.\n" })
      expect(bad.failed).toEqual(["r.md cites places that do not exist: src/a.ts:40 (the file has 2 lines), src/gone.ts:1 (no such file)"])
      const good = yield* checking({ ...files, "r.md": "It retries 3 times (src/a.ts:1).\n" })
      expect(good).toMatchObject({ failed: [], cited: true })
      expect(good.notes.join()).toContain("which says: export const RETRIES = 3")
      expect((yield* checking({ "README.md": "Run `bun test`. See https://example.com\n" })).cited).toBe(false)
    }))
})

describe("numbers agree across files", () => {
  const table = [{ label: "Total revenue", value: 1_250_000 }, { label: "Rent", value: 1000 }]

  test("a different amount after the same label conflicts; rounding, percentages, years and counts do not", () => {
    expect(ConsistencyVerifier.conflicts(table, "Total revenue was $1.4M this year.")).toHaveLength(1)
    for (const text of ["Total revenue was $1.25M.", "Total revenue was $1.3 million.", "Total revenue: 1,250,000", "Total revenue grew 12.5%", "Total revenue in 2027 rose", "Rent for 3 rooms", "Rent. $900 is food", "Current 5,000"])
      expect(ConsistencyVerifier.conflicts(table, text)).toEqual([])
  })

  test("a chart point drawn with another value conflicts", () => {
    expect(ConsistencyVerifier.chartConflicts(table, [{ chart: "chart1.xml", label: "Rent", value: 900 }])).toHaveLength(1)
    expect(ConsistencyVerifier.chartConflicts(table, [{ chart: "chart1.xml", label: "Rent", value: 1000 }])).toEqual([])
  })

  it.live("a report is compared with a table an earlier node made, and with a presentation's chart data", () =>
    Effect.gen(function* () {
      const csv = "Item,Amount\nMarketing spend,4200\n"
      const report = yield* checking({ "data.csv": csv, "r.md": "Marketing spend was $4,900.\n" }, ["data.csv"])
      expect(report.failed.join()).toContain('r.md disagrees with data.csv: it says "Marketing spend was $4,900", the table has 4200')
      const deck = zip({
        "ppt/presentation.xml": '<p:presentation><p:sldIdLst><p:sldId r:id="rId2"/></p:sldIdLst></p:presentation>',
        "ppt/_rels/presentation.xml.rels": '<Relationships><Relationship Id="rId2" Target="slides/slide1.xml"/></Relationships>',
        "ppt/slides/slide1.xml": "<p:sld><a:p><a:r><a:t>Spend</a:t></a:r></a:p></p:sld>",
        "ppt/charts/chart1.xml": '<c:chartSpace><c:ser><c:cat><c:pt idx="0"><c:v>Marketing spend</c:v></c:pt></c:cat><c:val><c:pt idx="0"><c:v>4000</c:v></c:pt></c:val></c:ser></c:chartSpace>',
      })
      expect((yield* checking({ "deck.pptx": deck, "data.csv": csv })).failed.join()).toContain('deck.pptx disagrees with data.csv: chart1.xml draws "Marketing spend" as 4000')
      // Two files this attempt did not change are not its fault.
      expect((yield* checking({ "data.csv": csv, "r.md": "Marketing spend was $4,900.\n", "new.md": "Hello.\n" }, ["data.csv", "r.md"])).failed).toEqual([])
    }), 60_000)
})

describe("a run is gated by them", () => {
  const start = (flags: Record<string, boolean>, report: string) =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": Array.from({ length: 4 }, (_, i) => [
          TestLLM.toolCall(`w${i}`, "shell", { command: `printf '${report}' > report.md` }),
          TestLLM.toolCall(`d${i}`, "orchestration_done", { summary: "wrote report.md" }),
        ]).flat(),
        "orchestration-verifier": Array.from({ length: 6 }, (_, i) => TestLLM.toolCall(`v${i}`, "orchestration_verdict", { pass: true, findings: [] })),
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      yield* Effect.promise(async () => {
        await initRepo(h.workdir.path)
        await Bun.write(path.join(h.workdir.path, "src", "a.ts"), "export const RETRIES = 3\n")
        await git(h.workdir.path, "add", ".")
        await git(h.workdir.path, "commit", "-q", "-m", "base")
      })
      const result = yield* h.callRun("outputs", { mission: "Write a report in report.md", target: "15-1252.00", writeScope: ["report.md"], checks: ["test -f report.md"] })
      const asked = (yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-verifier")
      return { result: JSON.stringify(result), asked: JSON.stringify(asked) }
    })

  it.live("a report citing a line that does not exist fails although its check and the model pass it", () =>
    Effect.gen(function* () {
      const { result } = yield* start({ output_verifiers: true }, "It retries (src/a.ts:99).")
      expect(result).toContain("src/a.ts:99 (the file has 2 lines)")
      expect(result).not.toContain('"outcome":"passed"')
    }))

  it.live("a cited report is read by a claims verifier even when the change is small; with the flag off it is not", () =>
    Effect.gen(function* () {
      const on = yield* start({ output_verifiers: true }, "It retries (src/a.ts:1).")
      expect(on.result).toContain('"outcome":"passed"')
      expect(on.asked).toContain("Verification focus: claims")
      // The verifier returned no findings, so this can only be the harness's own fact kept in the verdict.
      expect(on.result).toContain("which says: export const RETRIES = 3")
      expect((yield* start({ output_verifiers: false }, "It retries (src/a.ts:1).")).asked).not.toContain("Verification focus: claims")
    }))
})
