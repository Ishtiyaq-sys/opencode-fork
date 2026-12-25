import { Database as Sqlite } from "bun:sqlite"
import { expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Effect, Layer } from "effect"
import { Database } from "@opencode/core/database/database"
import { DatabaseSnapshot } from "@opencode/core/database/snapshot"
import { Global } from "@opencode/util/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(Layer.empty)
const open = (file: string, root: string) =>
  Effect.scoped(Layer.build(Database.layer({ path: file }).pipe(Layer.provide(Global.layerWith({ data: root, config: root, state: root, cache: root })))))

it.live("an update that changes the schema leaves a private copy, and going back puts it in place without losing the newer one", () =>
  Effect.gen(function* () {
    const root = (yield* tmpdirScoped()).path
    const file = path.join(root, "opencode-local.db")
    yield* open(file, root)
    expect(yield* Effect.promise(() => DatabaseSnapshot.list(file))).toEqual([])

    const old = new Sqlite(file)
    const last = old.query<{ id: string }, []>("SELECT id FROM migration ORDER BY id DESC LIMIT 2").all()
    old.run("CREATE TABLE _mark (word TEXT)")
    old.run("INSERT INTO _mark VALUES ('before')")
    // The newest migration counts as not applied yet; that it then fails or not is no matter for the copy.
    old.run("DELETE FROM migration WHERE id = ?", [last[0]!.id])
    old.close()
    yield* open(file, root).pipe(Effect.exit)

    const [kept] = yield* Effect.promise(() => DatabaseSnapshot.list(file))
    expect(kept?.schema).toBe(last[1]!.id.slice(0, 14))
    expect((yield* Effect.promise(() => fs.stat(kept!.file))).mode & 0o777).toBe(0o600)
    expect((yield* Effect.promise(() => fs.stat(path.dirname(kept!.file)))).mode & 0o777).toBe(0o700)

    const now = new Sqlite(file)
    now.run("UPDATE _mark SET word = 'after'")
    now.query("PRAGMA journal_mode = DELETE").get()
    now.close()
    expect(yield* Effect.promise(() => DatabaseSnapshot.usable(file, "20200101000000"))).toBeUndefined()
    const usable = yield* Effect.promise(() => DatabaseSnapshot.usable(file, kept!.schema))
    const aside = yield* Effect.promise(() => DatabaseSnapshot.swap(file, usable!))
    const word = (at: string) => {
      const db = new Sqlite(at, { readonly: true })
      const found = db.query<{ word: string }, []>("SELECT word FROM _mark").get()?.word
      db.close()
      return found
    }
    expect(word(file)).toBe("before")
    expect(word(aside)).toBe("after")
  }),
)

it.live("only the newest copies are kept, and a failed copy leaves nothing behind", () =>
  Effect.gen(function* () {
    const root = (yield* tmpdirScoped()).path
    const file = path.join(root, "a.db")
    for (const day of ["01", "02", "03"]) {
      yield* Effect.promise(() => DatabaseSnapshot.take(file, [`202612${day}000000_x`], (target) => fs.writeFile(target, day)))
      yield* Effect.sleep("15 millis")
    }
    expect((yield* Effect.promise(() => DatabaseSnapshot.list(file))).map((item) => item.schema)).toEqual(["20261203000000", "20261202000000"])
    const failed = yield* Effect.promise(() => DatabaseSnapshot.take(file, ["20261204000000_x"], () => Promise.reject(new Error("disk full"))).then(() => "made", () => "failed"))
    expect(failed).toBe("failed")
    expect((yield* Effect.promise(() => fs.readdir(path.join(root, "before-update")))).length).toBe(2)
  }),
)
