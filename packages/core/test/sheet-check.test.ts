import { expect, test } from "bun:test"
import { mkdtempSync } from "fs"
import os from "os"
import path from "path"

const script = path.resolve(import.meta.dir, "../../../scripts/sheet-check.py")
const dir = () => mkdtempSync(path.join(os.tmpdir(), "sheet-"))

// A minimal workbook built with the standard library, so the test needs no spreadsheet program.
const book = (file: string, cells: string) =>
  Bun.spawnSync([
    "python3",
    "-c",
    `import zipfile,sys
z=zipfile.ZipFile(sys.argv[1],"w")
z.writestr("xl/workbook.xml",'<workbook xmlns:r="r"><sheets><sheet name="Totals" sheetId="1" r:id="rId1"/></sheets></workbook>')
z.writestr("xl/_rels/workbook.xml.rels",'<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>')
z.writestr("xl/sharedStrings.xml","<sst><si><t>ok</t></si><si><t>#REF!</t></si></sst>")
z.writestr("xl/worksheets/sheet1.xml","<worksheet><sheetData><row>"+sys.argv[2]+"</row></sheetData></worksheet>")
z.close()`,
    file,
    cells,
  ])

const check = (file: string) => {
  const result = Bun.spawnSync(["python3", "-I", script, file])
  return { code: result.exitCode, json: JSON.parse(result.stdout.toString()) }
}

test("finds typed error cells and error text stored as a string, and passes a clean sheet", () => {
  const d = dir()
  book(path.join(d, "bad.xlsx"), '<c r="A1" t="e"><v>#DIV/0!</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>0</v></c><c r="D1"><v>5</v></c>')
  const bad = check(path.join(d, "bad.xlsx"))
  expect(bad.code).toBe(1)
  expect(bad.json.errors).toEqual([
    { sheet: "Totals", cell: "A1", error: "#DIV/0!" },
    { sheet: "Totals", cell: "B1", error: "#REF!" },
  ])
  book(path.join(d, "ok.xlsx"), '<c r="A1" t="s"><v>0</v></c><c r="B1"><v>3</v></c>')
  expect(check(path.join(d, "ok.xlsx"))).toMatchObject({ code: 0, json: { errors: [] } })
})

test("a file that is not a workbook exits 2", async () => {
  const d = dir()
  await Bun.write(path.join(d, "x.xlsx"), "not a zip")
  expect(check(path.join(d, "x.xlsx")).code).toBe(2)
  expect(check(path.join(d, "missing.xlsx")).code).toBe(2)
})
