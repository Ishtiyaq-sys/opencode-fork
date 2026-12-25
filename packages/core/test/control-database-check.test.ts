import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { ControlDatabaseCheck } from "@opencode/core/control/database-check"
import { tmpdir } from "./fixture/tmpdir"

const seeded = async (dir: string) => {
  const file = path.join(dir, "data.db")
  const db = new Database(file)
  db.run("create table a(id integer primary key)")
  db.run("create table b(id integer primary key, a integer references a(id))")
  db.run("insert into b values (1, 99)")
  db.close()
  return file
}

test("the database is checked in a worker, and a row that points at nothing is found", async () => {
  await using dir = await tmpdir()
  const checks = ControlDatabaseCheck.make({ file: await seeded(dir.path), folder: () => dir.path })
  const found = await checks.known()
  expect(found?.integrity).toEqual(["ok"])
  expect(found?.orphans).toMatchObject([{ table: "b", rowid: 1, parent: "a" }])
})

test("the last answer of a slow check is reused for a day, and a fresh one is still taken when asked for", async () => {
  await using dir = await tmpdir()
  const kept = { integrity: ["ok"], orphans: [], at: Date.now() - 60_000, tookMs: 40_000 }
  await Bun.write(path.join(dir.path, "database-check.json"), JSON.stringify(kept))
  const checks = ControlDatabaseCheck.make({ file: await seeded(dir.path), folder: () => dir.path })
  expect(await checks.known()).toEqual(kept)
  expect((await checks.fresh()).orphans).toHaveLength(1)
  expect((await checks.known())?.orphans).toHaveLength(1)
})

test("a file that cannot be read gives no answer instead of an error", async () => {
  await using dir = await tmpdir()
  const checks = ControlDatabaseCheck.make({ file: path.join(dir.path, "missing.db"), folder: () => dir.path })
  expect(await checks.known()).toBeUndefined()
  expect(await fs.readdir(dir.path)).toEqual([])
})
