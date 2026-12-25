import { Database as Sqlite } from "bun:sqlite"
import { expect, test } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { SqliteClient } from "@effect/sql-sqlite-bun"
import { EffectDrizzleSqlite } from "@opencode/core/database/drizzle"
import { DatabaseMigration } from "@opencode/core/database/migration"
import { HarnessBackup } from "@opencode/core/harness-backup"
import { Effect, Exit } from "effect"
import { sql } from "drizzle-orm"
import { tmpdir } from "./fixture/tmpdir"

// Item 5.4: the failures of a disk, a process and a file, on disposable fixtures. The rest of the matrix (worker crash, lease,
// uncertain effects, provider outage) is named, scenario by scenario, in specs/plan/evidence/ITEM-5.3-5.4-POLISH.md.

test("a restore that cannot finish changes nothing", async () => {
  await using dir = await tmpdir()
  const home = path.join(dir.path, "home")
  const saved = path.join(dir.path, "saved")
  await fs.mkdir(path.join(home, "z"), { recursive: true })
  await fs.writeFile(path.join(home, "a.json"), "old a")
  await fs.writeFile(path.join(home, "z", "x.json"), "old x")
  await HarnessBackup.backup(home, saved)
  await fs.writeFile(path.join(home, "a.json"), "newer a")
  await fs.rm(path.join(home, "z"), { recursive: true })
  await fs.writeFile(path.join(home, "z"), "a file where a folder has to go")
  await expect(HarnessBackup.restore(saved, home)).rejects.toThrow()
  expect(await fs.readFile(path.join(home, "a.json"), "utf8")).toBe("newer a")
  expect((await fs.readdir(home)).toSorted()).toEqual(["a.json", "z"])
})

test("a restore onto a folder where a file has to go changes nothing and leaves no pieces", async () => {
  await using dir = await tmpdir()
  const home = path.join(dir.path, "home")
  const saved = path.join(dir.path, "saved")
  await fs.mkdir(home, { recursive: true })
  await fs.writeFile(path.join(home, "a.json"), "old a")
  await fs.writeFile(path.join(home, "b.json"), "old b")
  await HarnessBackup.backup(home, saved)
  await fs.writeFile(path.join(home, "a.json"), "newer a")
  await fs.rm(path.join(home, "b.json"))
  await fs.mkdir(path.join(home, "b.json"))
  await expect(HarnessBackup.restore(saved, home)).rejects.toThrow()
  expect(await fs.readFile(path.join(home, "a.json"), "utf8")).toBe("newer a")
  expect((await fs.readdir(home)).toSorted()).toEqual(["a.json", "b.json"])
})

test("a backup that failed before it was complete is never taken for one", async () => {
  await using dir = await tmpdir()
  const home = path.join(dir.path, "home")
  const saved = path.join(dir.path, "saved")
  await fs.mkdir(home, { recursive: true })
  await fs.writeFile(path.join(home, "a.json"), "a")
  await fs.writeFile(path.join(home, "b.json"), "b")
  await fs.mkdir(path.join(saved, "b.json"), { recursive: true })
  await expect(HarnessBackup.backup(home, saved)).rejects.toThrow()
  await expect(HarnessBackup.restore(saved, home)).rejects.toThrow()
  expect(await fs.readFile(path.join(home, "a.json"), "utf8")).toBe("a")
})

test("a migration stopped half way leaves the schema and the journal as they were, and the next start completes it", async () => {
  await using dir = await tmpdir()
  const file = path.join(dir.path, "m.db")
  let stop = true
  const migration: DatabaseMigration.Migration = {
    id: "20990101000000_half",
    up: (tx) =>
      Effect.gen(function* () {
        yield* tx.run(sql`ALTER TABLE person ADD COLUMN age INTEGER`)
        yield* tx.run(sql`UPDATE person SET age = 1`)
        if (stop) return yield* Effect.die(new Error("power cut"))
        yield* tx.run(sql`CREATE TABLE done (id INTEGER)`)
      }),
  }
  const migrate = () =>
    Effect.runPromiseExit(
      Effect.gen(function* () {
        const db = yield* EffectDrizzleSqlite.makeWithDefaults()
        yield* DatabaseMigration.applyOnly(db, [migration])
      }).pipe(Effect.provide(SqliteClient.layer({ filename: file })), Effect.scoped) as Effect.Effect<void>,
    )
  const seed = new Sqlite(file, { create: true })
  seed.run("CREATE TABLE person (name TEXT)")
  seed.run("INSERT INTO person VALUES ('kept')")
  seed.close()
  expect(Exit.isFailure(await migrate())).toBe(true)
  const half = new Sqlite(file)
  expect(half.query("SELECT * FROM person").all()).toEqual([{ name: "kept" }])
  expect(half.query("SELECT id FROM migration").all()).toEqual([])
  half.close()
  stop = false
  expect(Exit.isSuccess(await migrate())).toBe(true)
  const whole = new Sqlite(file)
  expect(whole.query("SELECT * FROM person").all()).toEqual([{ name: "kept", age: 1 }])
  whole.close()
})

test("a full disk refuses the write whole: what was committed stays, and writing works again once there is room", async () => {
  await using dir = await tmpdir()
  const db = new Sqlite(path.join(dir.path, "full.db"), { create: true })
  db.run("PRAGMA journal_mode = WAL")
  db.run("CREATE TABLE note (body TEXT)")
  db.run("INSERT INTO note VALUES ('committed')")
  const pages = (db.query("PRAGMA page_count").get() as { page_count: number }).page_count
  db.run(`PRAGMA max_page_count = ${pages + 2}`)
  const fill = db.transaction(() => {
    for (let index = 0; index < 50; index++) db.run("INSERT INTO note VALUES (?)", ["x".repeat(4000)])
  })
  expect(() => fill()).toThrow(/full/)
  expect(db.query("SELECT body FROM note").all()).toEqual([{ body: "committed" }])
  expect(db.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" })
  db.run("PRAGMA max_page_count = 100000")
  fill()
  expect(db.query("SELECT count(*) AS n FROM note").get()).toEqual({ n: 51 })
  db.close()
})
