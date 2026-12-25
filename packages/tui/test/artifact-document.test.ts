import { expect, test } from "bun:test"
import { logo } from "../src/logo"
import { read } from "../src/feature-plugins/system/artifact-document"

const open = (path: string, content?: string, over: object = {}) => read({ path, content, binary: false, truncated: false, ...over })

test("a long text inside JSON reads as a text, with where it came from", () => {
  const shown = open("a.json", JSON.stringify({ status: 200, slices: [{ raw: "# Choose a model\n\nText" }] }))
  if (shown.kind !== "document") throw new Error("a document")
  expect(shown.text).toContain('"status": 200')
  expect(shown.text).toContain("**slices[1] › raw**\n\n# Choose a model\n\nText")
})

test("a table keeps its quoted commas, and each kind of file is read as what it is", () => {
  expect(open("a.csv", 'name,price\n"Tea, green",3\n')).toEqual({ kind: "document", text: "| name | price |\n| --- | --- |\n| Tea, green | 3 |" })
  expect(open("notes.md", "# Hi")).toEqual({ kind: "document", text: "# Hi" })
  expect(open("a.ts", "let a")).toMatchObject({ kind: "code", filetype: "typescript" })
  expect(open("cut.json", '{"a":', { truncated: true }).kind).toBe("code")
  expect(open("a.tar.gz", undefined, { binary: true }).kind).toBe("external")
})

test("the logo is a full grid, and the fork stands on the stem of the d", () => {
  expect(new Set([...logo.left, ...logo.right].map((row) => row.length)).size).toBe(1)
  expect(logo.left.length).toBe(logo.right.length)
  const stem = logo.right[2]!.indexOf("'")
  expect([logo.right[0]![stem], logo.right[1]![stem], logo.right[3]![stem]]).toEqual(["F", "F", "█"])
})
