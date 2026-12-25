import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHmac } from "node:crypto"
import { fresh, hashBuild, problems, readIndex, readSequence, sealed, type Index } from "@opencode/core/evolution/recover"
import { EvolutionInventory } from "@opencode/core/evolution/inventory"

test("the recovery launcher runs a retained release only when its build exists and it can read the database as it is", async () => {
  const root = path.join(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-recover-")), "releases")
  const folder = path.join(root, "rel_1", "stage")
  fs.mkdirSync(path.join(folder, "packages", "cli", "src"), { recursive: true })
  // Like the real CLI, it starts only with the preload its own folder's bunfig.toml names.
  fs.writeFileSync(path.join(folder, "packages", "cli", "bunfig.toml"), 'preload = ["./preload.ts"]\n')
  fs.writeFileSync(path.join(folder, "packages", "cli", "preload.ts"), "globalThis.preloaded = true\n")
  fs.writeFileSync(path.join(folder, "packages", "cli", "src", "index.ts"), "if (!globalThis.preloaded) process.exit(3); console.log('1.0.0')\n")
  const database = path.join(root, "live.db")
  const db = new Database(database)
  db.run("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL)")
  db.run("INSERT INTO migration VALUES ('m1', 0), ('m2', 0)")
  db.close()
  const hash = await hashBuild(folder)
  expect(hash).toBe(await EvolutionInventory.hashBuild(folder))
  const entry = { id: "rel_1", status: "retained" as const, sourceCommit: "a".repeat(40), folder, entry: "packages/cli/src/index.ts", migrations: ["m1"], hash, at: 1 }
  const body = { version: 1 as const, database, migrations: { m1: "expand" as const, m2: "expand" as const }, releases: [entry] }
  expect(await problems(body, entry, root)).toEqual([])
  // A newer migration that is not an expansion blocks it, with the migration named.
  expect(await problems({ ...body, migrations: { ...body.migrations, m2: "contract" } }, entry, root)).toEqual(["the database has migration m2 (contract), which rel_1 predates and cannot safely read past"])
  // A migration the index never classified counts as unknown, not as safe.
  expect((await problems({ ...body, migrations: { m1: "expand" } }, entry, root))[0]).toContain("m2 (unknown)")
  // A pruned build, a build outside the releases folder or a changed build cannot run.
  expect(await problems(body, { ...entry, status: "pruned" }, root)).toContain("the retained build of rel_1 is gone")
  expect(await problems(body, { ...entry, folder: "/usr" }, root)).toContain("the build of rel_1 is not in the releases folder")
  fs.writeFileSync(path.join(folder, "packages", "cli", "src", "index.ts"), "console.log('tampered')\n")
  expect(await problems(body, entry, root)).toContain("the retained build of rel_1 changed since it was retained")
  fs.writeFileSync(path.join(folder, "packages", "cli", "src", "index.ts"), "if (!globalThis.preloaded) process.exit(3); console.log('1.0.0')\n")
  // The index is sealed with the engine's key, which sits beside the releases folder.
  const key = new Uint8Array(32).fill(3)
  fs.writeFileSync(path.join(path.dirname(root), "snapshot.key"), key)
  const index: Index = { ...body, seal: createHmac("sha256", key).update(JSON.stringify(body)).digest("hex") }
  expect(await sealed(index, path.join(path.dirname(root), "snapshot.key"))).toBe(true)
  expect(await sealed({ ...index, releases: [] }, path.join(path.dirname(root), "snapshot.key"))).toBe(false)
  fs.writeFileSync(path.join(root, "inventory.json"), JSON.stringify(index))
  expect((await readIndex(path.join(root, "inventory.json")))?.releases[0]?.id).toBe("rel_1")
  // The launcher itself refuses a changed index, checks, and runs the retained build with the arguments given.
  const launcher = path.join(import.meta.dir, "..", "src", "evolution", "recover.ts")
  const env = { ...process.env, OPENCODE_RECOVER_RELEASES: root }
  fs.writeFileSync(path.join(root, "inventory.json"), JSON.stringify({ ...index, database: "/elsewhere.db" }))
  expect(Bun.spawnSync(["bun", launcher, "check", "rel_1"], { env }).stderr.toString()).toContain("not trusted")
  fs.writeFileSync(path.join(root, "inventory.json"), JSON.stringify(index))
  const check = Bun.spawnSync(["bun", launcher, "check", "rel_1"], { env })
  expect(check.stdout.toString()).toContain("rel_1 can run on the current database")
  const started = Bun.spawnSync(["bun", launcher, "run", "rel_1", "--", "--version"], { env })
  // An older index put back (even correctly sealed) is refused once a newer one was seen.
  const state = path.join(path.dirname(root), "state.json")
  expect(await fresh({ ...index, sequence: 5 }, state)).toBe(true)
  expect(await fresh({ ...index, sequence: 4 }, state)).toBe(false)
  expect(await fresh({ ...index, sequence: 6 }, state)).toBe(true)
  // An unreadable or nonsense state never crashes the launcher or switches the check off for good.
  fs.writeFileSync(state, "{ not json")
  expect(await fresh({ ...index, sequence: 3 }, state)).toBe(true)
  expect(readSequence(fs.readFileSync(state, "utf8"))).toBe(3)
  expect(readSequence(JSON.stringify({ sequence: "abc" }))).toBe(0)
  expect(readSequence(JSON.stringify({ sequence: Number.NaN }))).toBe(0)
  expect(started.exitCode).toBe(0)
  expect(started.stdout.toString()).toContain("1.0.0")
})
