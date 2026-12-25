import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "fs/promises"
import os from "os"
import path from "path"
import { FileCheck } from "@opencode/core/file-check"

test("flags JSON that does not parse and passes JSON that does", () => {
  expect(FileCheck.problem("/p/a.json", '{"a": 1,}')).toContain("Not valid JSON")
  expect(FileCheck.problem("/p/a.json", '{"a": 1}')).toBeUndefined()
  expect(FileCheck.problem("/p/a.json", "")).toBeUndefined()
})

test("leaves JSON-with-comments config files alone", () => {
  expect(FileCheck.problem("/p/tsconfig.json", '{ // c\n "a": 1, }')).toBeUndefined()
  expect(FileCheck.problem("/p/.vscode/settings.json", "{ // c\n}")).toBeUndefined()
})

test("finds the first CSV row whose column count differs, and honors quotes", () => {
  expect(FileCheck.problem("/p/a.csv", "a,b\n1,2\n3\n")).toContain("row 3 has 1 columns")
  expect(FileCheck.problem("/p/a.csv", 'a,b\n"x,y","line\nbreak"\r\n1,2')).toBeUndefined()
  expect(FileCheck.problem("/p/a.csv", 'a,b\n"open,2')).toContain("unclosed quote")
})

test("types with no cheap check are not reported, and the note is empty when fine", () => {
  expect(FileCheck.problem("/p/a.py", "const = ")).toBeUndefined()
  expect(FileCheck.note("/p/a.json", "{}")).toBe("")
  expect(FileCheck.note("/p/a.json", "{")).toContain("Check: Not valid JSON")
})

test("parses code files and reports a syntax error with its line", () => {
  expect(FileCheck.problem("a.ts", "export const a: number = 1\n")).toBeUndefined()
  expect(FileCheck.problem("a.ts", "const x = <A,>(a: A) => a\n")).toBeUndefined()
  expect(FileCheck.problem("a.tsx", "export const a = <div>{1}</div>\n")).toBeUndefined()
  expect(FileCheck.problem("a.ts", "const a = (\n")).toStartWith("Syntax error")
  expect(FileCheck.problem("a.js", "function {")).toStartWith("Syntax error")
  expect(FileCheck.problem("a.py", "def (")).toBeUndefined()
})

describe("typecheckNote (edit_typecheck)", () => {
  const pkg = async (script: string) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tc-"))
    await Bun.write(path.join(dir, "package.json"), JSON.stringify({ scripts: script ? { typecheck: script } : {} }))
    return dir
  }

  test("names the errors found in the edited file, and says so when they are elsewhere", async () => {
    const dir = await pkg(`sh -c 'echo "src/a.ts(1,1): error TS2322: bad" >&2; echo "src/z.ts(2,2): error TS1: worse" >&2; exit 1'`)
    try {
      expect(await FileCheck.typecheckNote(path.join(dir, "src/a.ts"))).toContain("src/a.ts(1,1): error TS2322")
      expect(await FileCheck.typecheckNote(path.join(dir, "src/a.ts"))).not.toContain("z.ts")
      expect(await FileCheck.typecheckNote(path.join(dir, "src/other.ts"))).toContain("none in this file")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("is silent for a passing script, no script, or a file that is not TypeScript", async () => {
    const clean = await pkg("true")
    const none = await pkg("")
    try {
      expect(await FileCheck.typecheckNote(path.join(clean, "a.ts"))).toBe("")
      expect(await FileCheck.typecheckNote(path.join(none, "a.ts"))).toBe("")
      expect(await FileCheck.typecheckNote(path.join(clean, "a.md"))).toBe("")
    } finally {
      await rm(clean, { recursive: true, force: true })
      await rm(none, { recursive: true, force: true })
    }
  })

  test("edits in one package share a single run, and a run past the timeout is dropped", async () => {
    const counted = await pkg(`sh -c 'echo x >> runs.txt; sleep 0.3; exit 1'`)
    const slow = await pkg("sleep 5")
    try {
      await Promise.all([1, 2, 3].map((n) => FileCheck.typecheckNote(path.join(counted, `f${n}.ts`))))
      expect((await Bun.file(path.join(counted, "runs.txt")).text()).trim().split("\n")).toHaveLength(1)
      expect(await FileCheck.typecheckNote(path.join(slow, "a.ts"), 300)).toBe("")
    } finally {
      await rm(counted, { recursive: true, force: true })
      await rm(slow, { recursive: true, force: true })
    }
  })
})

describe("binaryProblem and CSV error cells (CH-48)", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])

  test("a whole file passes and a truncated one is named", () => {
    expect(FileCheck.binaryProblem(png)).toBeUndefined()
    expect(FileCheck.binaryProblem(png.slice(0, 12))).toContain("PNG is cut off")
    expect(FileCheck.binaryProblem(new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 0xff, 0xd9, 0, 0]))).toBeUndefined()
    expect(FileCheck.binaryProblem(new Uint8Array([0xff, 0xd8, 0xff, 1, 2]))).toContain("JPEG is cut off")
    expect(FileCheck.binaryProblem(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x3b]))).toBeUndefined()
    expect(FileCheck.binaryProblem(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1]))).toContain("GIF")
    const webp = new Uint8Array(20)
    webp.set([0x52, 0x49, 0x46, 0x46, 12, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
    expect(FileCheck.binaryProblem(webp)).toBeUndefined()
    expect(FileCheck.binaryProblem(webp.slice(0, 15))).toContain("WebP is cut off")
    expect(FileCheck.binaryProblem(new TextEncoder().encode("plain text"))).toBeUndefined()
  })

  test("a real zip is whole, the same zip cut in half is not", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "zip-"))
    try {
      await Bun.write(path.join(dir, "a.txt"), "hello".repeat(100))
      Bun.spawnSync(["zip", "-q", "a.zip", "a.txt"], { cwd: dir })
      if (!(await Bun.file(path.join(dir, "a.zip")).exists())) return
      const bytes = new Uint8Array(await Bun.file(path.join(dir, "a.zip")).arrayBuffer())
      expect(FileCheck.binaryProblem(bytes)).toBeUndefined()
      expect(FileCheck.binaryProblem(bytes.slice(0, Math.floor(bytes.length / 2)))).toContain("ZIP is cut off")
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test("a spreadsheet error exported as a value is reported, a word that merely contains one is not", () => {
    expect(FileCheck.problem("/p/a.csv", "a,b\n1,#DIV/0!\n")).toContain("#DIV/0!")
    expect(FileCheck.problem("/p/a.csv", 'a,b\n1,"#REF!"\n')).toContain("#REF!")
    expect(FileCheck.problem("/p/a.csv", "a,b\n1,issue #REF! here\n")).toBeUndefined()
  })
})
