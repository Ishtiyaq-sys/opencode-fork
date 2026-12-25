import { expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { FileJournal } from "@opencode/core/file-journal"

const temp = () => fs.mkdtemp(path.join(os.tmpdir(), "journal-"))

test("a started change with no settle is reported once and not again", async () => {
  const dir = await temp()
  const file = path.join(dir, "a.txt")
  const id = await FileJournal.begin(dir, file, "old")
  expect((await FileJournal.unsettled(dir)).map((entry) => entry.id)).toEqual([id])
  await FileJournal.report(dir, [id])
  expect(await FileJournal.unsettled(dir)).toEqual([])
  // Unknown outcome stays unknown: it can still not be undone.
  expect(await FileJournal.undo(dir, id)).toMatchObject({ restored: false })
})

test("undoes a deletion only while the file is still gone", async () => {
  const dir = await temp()
  const file = path.join(dir, "gone.txt")
  await fs.writeFile(file, "kept\n")
  const id = await FileJournal.begin(dir, file, "kept\n")
  await fs.rm(file)
  await FileJournal.settle(dir, id, undefined)
  await fs.writeFile(file, "someone recreated it\n")
  expect(await FileJournal.undo(dir, id)).toMatchObject({ restored: false })
  expect(await fs.readFile(file, "utf8")).toBe("someone recreated it\n")
  await fs.rm(file)
  expect(await FileJournal.undo(dir, id)).toEqual({ restored: true })
  expect(await fs.readFile(file, "utf8")).toBe("kept\n")
})

test("undoing the creation of a file that is already gone is a no-op, not an error", async () => {
  const dir = await temp()
  const file = path.join(dir, "new.txt")
  const id = await FileJournal.begin(dir, file, undefined)
  await FileJournal.settle(dir, id, undefined)
  expect(await FileJournal.undo(dir, id)).toEqual({ restored: true })
})
