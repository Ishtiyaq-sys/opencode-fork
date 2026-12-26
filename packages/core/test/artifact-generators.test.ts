import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Exit } from "effect"
import { ArtifactGenerators as Gen } from "@opencode/core/artifact/generators"
import * as Visual from "@opencode/core/artifact/visual"

// The test preload moves HOME, so provisioned runtimes are found from the real home folder.
const caps = path.join(os.userInfo().homedir, ".local/share/opencode/capabilities")
const which = (bin: string) => {
  try {
    return execFileSync("sh", ["-c", `command -v ${bin}`], { encoding: "utf8" }).trim() || undefined
  } catch {
    return undefined
  }
}
const found: Record<string, string | undefined> = {
  typst: which("typst"),
  pandoc: which("pandoc"),
  ffmpeg: which("ffmpeg"),
  openpyxl: [path.join(caps, "office/bin/python")].find((f) => fs.existsSync(f)),
  openscad: [path.join(caps, "openscad/AppRun")].find((f) => fs.existsSync(f)) ?? which("openscad"),
}
const runtimes: Visual.Runtimes = (id) => (found[id] ? { path: found[id]! } : { unavailable: `${id} missing` })
const gen = (req: Gen.Request) => Effect.runPromise(Gen.generate(req, runtimes))
const fails = async (req: Gen.Request) => {
  const exit = await Effect.runPromiseExit(Gen.generate(req, runtimes))
  expect(exit._tag).toBe("Failure")
  return Exit.isFailure(exit) ? String(exit.cause) : ""
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "art-gen-"))
const save = (name: string, bytes: Uint8Array) => {
  const file = path.join(tmp, name)
  fs.writeFileSync(file, bytes)
  return file
}
const unzip = (file: string, member: string) => execFileSync("unzip", ["-p", file, member], { encoding: "utf8" })

describe("ArtifactGenerators (2.8)", () => {
  test("csv quotes commas, quotes and line breaks", async () => {
    const out = new TextDecoder().decode(await gen({ kind: "csv", sheets: [{ name: "s", rows: [["a", 'say "hi"', null], [1, "x,y", "two\nlines"]] }] }))
    expect(out).toBe('a,"say ""hi""",\r\n1,"x,y","two\nlines"\r\n')
  })

  test.skipIf(!found.typst)("pdf from Typst, and a document cannot read files outside its folder", async () => {
    const pdf = await gen({ kind: "pdf", source: "= Quarterly report\nRevenue grew 12%." })
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-")
    if (which("pdftotext")) expect(execFileSync("pdftotext", [save("r.pdf", pdf), "-"], { encoding: "utf8" })).toContain("Revenue grew 12%")
    expect(await fails({ kind: "pdf", source: '#read("/etc/hostname")' })).toContain("Typst failed")
  })

  test.skipIf(!found.pandoc || !which("unzip"))("docx and pptx from Markdown", async () => {
    const docx = save("d.docx", await gen({ kind: "docx", source: "# Plan\n\nShip the **beta** on Friday." }))
    expect(unzip(docx, "word/document.xml")).toContain("Ship the")
    const pptx = save("p.pptx", await gen({ kind: "pptx", source: "# Slide one\n\n- point A\n\n# Slide two\n\n- point B" }))
    expect(unzip(pptx, "ppt/slides/slide1.xml")).toContain("point A")
    expect(unzip(pptx, "ppt/slides/slide2.xml")).toContain("point B")
    // An image keeps its description, and no local file is pulled into the document.
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    const secret = save("secret.png", new Uint8Array(Buffer.from(png, "base64")))
    const withImage = save("i.docx", await gen({ kind: "docx", source: `Logo: ![the logo](${secret})` }))
    expect(unzip(withImage, "word/document.xml")).toContain("the logo")
    expect(execFileSync("unzip", ["-l", withImage], { encoding: "utf8" })).not.toContain("media/")
  })

  test.skipIf(!found.openpyxl)("xlsx with several sheets and formulas kept as formulas", async () => {
    const file = save("b.xlsx", await gen({ kind: "xlsx", sheets: [{ name: "Data", rows: [["n"], [2], [3], ["=SUM(A2:A3)"]] }, { name: "Notes", rows: [["ok", true]] }] }))
    const read = execFileSync(found.openpyxl!, ["-I", "-c", `import openpyxl,sys; wb=openpyxl.load_workbook(sys.argv[1]); print(wb.sheetnames, wb["Data"]["A4"].value, wb["Notes"]["B1"].value)`, file], { encoding: "utf8" })
    expect(read.trim()).toBe("['Data', 'Notes'] =SUM(A2:A3) True")
    expect(await fails({ kind: "xlsx", sheets: [{ name: "A", rows: [] }, { name: "a", rows: [] }] })).toContain("unique")
  })

  test("a quoted number is a number in a spreadsheet; codes, dates and marked text stay text", () => {
    expect(["3", "-1200.50", "0", "=B2*C2", "Qty", "", 5, null].map(Gen.typed)).toEqual([3, -1200.5, 0, "=B2*C2", "Qty", "", 5, null])
    expect(["007", "+44", "2026-12-23", "1e5", "1,200", "1234567890123456", "'42"].map(Gen.typed)).toEqual(["007", "+44", "2026-12-23", "1e5", "1,200", "1234567890123456", "42"])
  })

  test.skipIf(!found.ffmpeg)("video from frames with their durations", async () => {
    const png = (color: string) => {
      const f = path.join(tmp, `${color}.png`)
      execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=${color}:s=320x240`, "-frames:v", "1", f])
      return new Uint8Array(fs.readFileSync(f))
    }
    const mp4 = save("v.mp4", await gen({ kind: "video", frames: [{ image: png("red"), ext: "png", seconds: 1 }, { image: png("blue"), ext: "png", seconds: 2 }] }))
    const seconds = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4], { encoding: "utf8" }))
    expect(seconds).toBeGreaterThan(2.5)
    expect(seconds).toBeLessThan(3.5)
    expect(await fails({ kind: "video", frames: [{ image: png("red"), ext: "png", seconds: 0 }] })).toContain("positive duration")
  })

  test.skipIf(!found.openscad)("cad mesh from OpenSCAD, and a model never reads a file outside its folder", async () => {
    const stl = await gen({ kind: "cad", source: "cube([10, 20, 30]);" })
    expect(Visual.meshGeometry(Visual.meshTriangles(stl)).join("\n")).toContain("volume: 6000")
    // Confined (bwrap) the outside file is invisible, so only the cube renders; unconfined the dependency check refuses it.
    const outside = await Effect.runPromiseExit(Gen.generate({ kind: "cad", source: "include </etc/hostname>\ncube(1);" }, runtimes))
    if (Exit.isSuccess(outside)) expect(Visual.meshGeometry(Visual.meshTriangles(outside.value)).join("\n")).toContain("volume: 1")
    else expect(String(outside.cause)).toContain("self-contained")
  }, 60_000)

  test("a missing runtime is a clear failure naming it", async () => {
    const exit = await Effect.runPromiseExit(Gen.generate({ kind: "pdf", source: "x" }, () => ({ unavailable: "Typst: turned off" })))
    expect(String(Exit.isFailure(exit) && exit.cause)).toContain("Typst: turned off")
  })
})
