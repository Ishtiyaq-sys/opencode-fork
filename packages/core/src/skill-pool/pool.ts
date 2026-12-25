export * as SkillPool from "./pool.js"

import path from "path"
import { and, asc, eq, ne, sql } from "drizzle-orm"
import { Clock, Context, Effect, Layer } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Hash } from "@opencode/util/hash"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { SessionID } from "@opencode/schema/session-id"
import { Bus } from "../bus.js"
import { SkillScan } from "../config/plugin/skill-scan.js"
import { Database } from "../database/database.js"
import { IdentityStamp } from "../identity-stamp.js"
import { HarnessVersions } from "../version/record.js"
import { OrchestrationNodeTable } from "../orchestration/sql.js"
import { SkillLoadTable, SkillRegistryTable } from "./sql.js"

export type State = typeof SkillRegistryTable.$inferSelect.state
export type Entry = typeof SkillRegistryTable.$inferSelect

export type FileChange = { readonly file: string; readonly change: "added" | "removed" | "changed" }

export interface Interface {
  /** The content hash of a skill folder: every file's path and bytes, in path order. Ignores `.git`, `node_modules` and `.opencode-version`. */
  readonly hash: (directory: string) => Effect.Effect<string>
  /** Copy a skill folder into the pool once per hash and register it. An existing row keeps its state and choice: what the owner decided is not undone by importing again. */
  readonly add: (directory: string, state: State) => Effect.Effect<Entry>
  /** Add every skill folder found under a source folder. */
  readonly importSource: (root: string, state: State) => Effect.Effect<ReadonlyArray<Entry>>
  readonly list: (state?: State) => Effect.Effect<ReadonlyArray<Entry>>
  /** Names with more than one version, with every version. */
  readonly duplicates: () => Effect.Effect<ReadonlyArray<{ readonly name: string; readonly versions: ReadonlyArray<Entry> }>>
  /** What differs between two versions of one skill, from `from` to `to`. */
  readonly diff: (name: string, from: string, to: string) => Effect.Effect<ReadonlyArray<FileChange>>
  /** Make one version the winner for its name. False when the pool does not hold it. */
  readonly choose: (name: string, hash: string) => Effect.Effect<boolean>
  /** Drops the pick for a name when it points at a version that came from `source`; the owner's pick of any other copy stays. */
  readonly unpin: (name: string, source: string) => Effect.Effect<void>
  readonly setState: (name: string, hash: string, state: State) => Effect.Effect<boolean>
  /** For the loader: whether the folder it found may load, and the pool copy to load instead when the owner chose another version. */
  readonly resolve: (name: string, hash: string) => Effect.Effect<{ readonly allowed: boolean; readonly use?: string }>
  readonly directory: (name: string, hash: string) => string
  /** The version of a skill this session loaded first, so a later load in the same session can keep serving it (`Y8`). */
  readonly firstLoad: (sessionID: string, name: string) => Effect.Effect<string | undefined>
  readonly recordLoad: (input: { readonly sessionID: string; readonly name: string; readonly hash: string }) => Effect.Effect<void>
  /** How often each version was loaded, and how many of those sessions ended as a passed orchestration node. */
  readonly results: () => Effect.Effect<ReadonlyArray<{ readonly name: string; readonly hash: string; readonly loads: number; readonly passed: number; readonly judged: number }>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SkillPool") {}

const IGNORED = ".opencode-version"

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const db = (yield* Database.Service).db
    const bus = yield* Bus.Service
    const stamp = yield* IdentityStamp.Service
    const versions = yield* HarnessVersions.Service
    const root = path.join(global.data, "skills", "pool")

    const directory = (name: string, hash: string) => path.join(root, name, hash)

    const files = Effect.fn("SkillPool.files")(function* (folder: string) {
      const found = (yield* fs
        .scan("**/*", { cwd: yield* fs.resolve(folder), absolute: false, include: "file", dot: true, ignore: FSUtil.ignoreGlobs })
        .pipe(Effect.orElseSucceed(() => [] as string[]))).filter((file) => file !== IGNORED)
      // The scan reports a symlink to a directory as a file; stat follows links, so keep only real files.
      const real = yield* Effect.forEach(found, (file) => fs.isFile(path.join(folder, file)), { concurrency: 8 })
      return found.filter((_, index) => real[index]).toSorted()
    })

    const fingerprints = Effect.fn("SkillPool.fingerprints")(function* (folder: string) {
      const names = yield* files(folder)
      const entries = yield* Effect.forEach(
        names,
        (file) =>
          fs.readFile(path.join(folder, file)).pipe(
            Effect.map((bytes) => [file, Hash.sha256(Buffer.from(bytes))] as const),
            Effect.orElseSucceed(() => [file, "unreadable"] as const),
          ),
        { concurrency: 8 },
      )
      return new Map(entries)
    })

    const combine = (prints: ReadonlyMap<string, string>) =>
      Hash.sha256(Array.from(prints, ([file, print]) => `${file}\0${print}`).join("\n"))

    const hash = (folder: string) => fingerprints(folder).pipe(Effect.map(combine))

    const get = (name: string, version: string) =>
      db
        .select()
        .from(SkillRegistryTable)
        .where(and(eq(SkillRegistryTable.name, name), eq(SkillRegistryTable.hash, version)))
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        )

    const copy = Effect.fn("SkillPool.copy")(function* (from: string, target: string) {
      if (yield* fs.exists(target).pipe(Effect.orElseSucceed(() => false))) return
      const staging = `${target}.tmp-${crypto.randomUUID()}`
      yield* Effect.gen(function* () {
        for (const file of yield* files(from)) {
          const source = path.join(from, file)
          const bytes = yield* fs.readFile(source)
          const info = yield* fs.stat(source)
          // Keep the executable bit: skills ship scripts.
          yield* fs.writeWithDirs(path.join(staging, file), bytes, info.mode & 0o777)
        }
        // Another process may have stored the same version meanwhile; its copy is as good.
        yield* fs.rename(staging, target).pipe(
          Effect.catch((error) => fs.exists(target).pipe(Effect.flatMap((stored) => (stored ? Effect.void : Effect.fail(error))))),
        )
      }).pipe(
        Effect.ensuring(fs.remove(staging, { recursive: true, force: true }).pipe(Effect.ignore)),
        // A copy that fails leaves no entry behind; the next import tries again.
        Effect.orDie,
      )
    })

    /** `Y9`: tells skill isolation a version became active, so it is read against the other active skills now, not at a load. */
    const admitted = (name: string, hash: string) =>
      Effect.gen(function* () {
        yield* bus.publish(HarnessEvent.SkillAdmitted, { person: yield* stamp.person(), name, hash })
      })

    const add = Effect.fn("SkillPool.add")(function* (folder: string, state: State) {
      const name = path.basename(folder)
      const version = yield* hash(folder)
      yield* copy(folder, directory(name, version))
      const now = yield* Clock.currentTimeMillis
      const known = yield* get(name, version)
      yield* db
        .insert(SkillRegistryTable)
        .values({ name, hash: version, source: folder, state, imported_at: now })
        .onConflictDoNothing()
        .run()
        .pipe(Effect.orDie)
      if (!known && state === "active") yield* admitted(name, version)
      return (yield* get(name, version))!
    })

    return Service.of({
      hash,
      add,
      importSource: Effect.fn("SkillPool.importSource")(function* (source, state) {
        const found = (yield* SkillScan.scan(source).pipe(Effect.provideService(FSUtil.Service, fs))).filter((file) => path.basename(file) === "SKILL.md")
        return yield* Effect.forEach(found, (file) => add(path.dirname(file), state), { concurrency: 2 })
      }),
      list: (state) =>
        db
          .select()
          .from(SkillRegistryTable)
          .where(state ? eq(SkillRegistryTable.state, state) : undefined)
          .orderBy(SkillRegistryTable.name, SkillRegistryTable.hash)
          .pipe(Effect.orDie),
      duplicates: () =>
        db
          .select()
          .from(SkillRegistryTable)
          .orderBy(SkillRegistryTable.name, SkillRegistryTable.hash)
          .pipe(
            Effect.orDie,
            Effect.map((rows) => {
              const byName = Map.groupBy(rows, (row) => row.name)
              return Array.from(byName, ([name, versions]) => ({ name, versions })).filter((group) => group.versions.length > 1)
            }),
          ),
      diff: Effect.fn("SkillPool.diff")(function* (name, from, to) {
        const before = yield* fingerprints(directory(name, from))
        const after = yield* fingerprints(directory(name, to))
        return [
          ...Array.from(after.keys()).filter((file) => !before.has(file)).map((file) => ({ file, change: "added" as const })),
          ...Array.from(before.keys()).filter((file) => !after.has(file)).map((file) => ({ file, change: "removed" as const })),
          ...Array.from(after).filter(([file, print]) => before.has(file) && before.get(file) !== print).map(([file]) => ({ file, change: "changed" as const })),
        ].toSorted((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
      }),
      choose: Effect.fn("SkillPool.choose")(function* (name, version) {
        if (!(yield* get(name, version))) return false
        // shortcut: two statements, not one transaction; a crash between them leaves no winner, never two, so the next choose repairs it.
        yield* db.update(SkillRegistryTable).set({ chosen: false }).where(and(eq(SkillRegistryTable.name, name), ne(SkillRegistryTable.hash, version))).run().pipe(Effect.orDie)
        yield* db.update(SkillRegistryTable).set({ chosen: true }).where(and(eq(SkillRegistryTable.name, name), eq(SkillRegistryTable.hash, version))).run().pipe(Effect.orDie)
        yield* versions.record({ kind: "skill", what: `${name}@${version.slice(0, 12)} chosen as the version to load`, why: "the owner chose it", madeBy: "you", snapshot: version })
        return true
      }),
      unpin: (name, source) =>
        db.update(SkillRegistryTable).set({ chosen: false }).where(and(eq(SkillRegistryTable.name, name), eq(SkillRegistryTable.source, source))).run().pipe(Effect.orDie, Effect.asVoid),
      setState: Effect.fn("SkillPool.setState")(function* (name, version, state) {
        const before = yield* get(name, version)
        if (!before) return false
        yield* db.update(SkillRegistryTable).set({ state }).where(and(eq(SkillRegistryTable.name, name), eq(SkillRegistryTable.hash, version))).run().pipe(Effect.orDie)
        yield* versions.record({
          kind: "skill",
          what: `${name}@${version.slice(0, 12)} set to ${state}`,
          why: state === "draft" ? "kept out of use until it is reviewed" : "the owner changed its state",
          madeBy: "you",
          snapshot: version,
          status: state === "draft" ? "quarantined" : "kept",
        })
        if (state === "active" && before.state !== "active") yield* admitted(name, version)
        return true
      }),
      resolve: Effect.fn("SkillPool.resolve")(function* (name, version) {
        const rows = yield* db.select().from(SkillRegistryTable).where(eq(SkillRegistryTable.name, name)).pipe(Effect.orDie)
        const own = rows.find((row) => row.hash === version)
        // `library` only means the pool does not load it by itself; a copy found in a configured skills folder still loads. Only `disabled` refuses it.
        if (own?.state === "disabled") return { allowed: false }
        const winner = rows.find((row) => row.chosen && row.state !== "disabled" && row.state !== "draft")
        if (own?.state === "draft") {
          // A draft waits for the owner; meanwhile the skill keeps loading as its last reviewed version, or not at all.
          const reviewed = winner ?? rows.filter((row) => row.state === "active").toSorted((a, b) => b.imported_at - a.imported_at)[0]
          return reviewed ? { allowed: true, use: directory(name, reviewed.hash) } : { allowed: false }
        }
        return winner && winner.hash !== version ? { allowed: true, use: directory(name, winner.hash) } : { allowed: true }
      }),
      directory,
      firstLoad: (sessionID, name) =>
        db
          .select({ hash: SkillLoadTable.hash })
          .from(SkillLoadTable)
          .where(and(eq(SkillLoadTable.session_id, sessionID), eq(SkillLoadTable.name, name)))
          .orderBy(asc(SkillLoadTable.loaded_at))
          .limit(1)
          .pipe(Effect.orDie, Effect.map((rows) => rows[0]?.hash)),
      recordLoad: (input) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          yield* db
            .insert(SkillLoadTable)
            .values({ id: crypto.randomUUID(), session_id: input.sessionID, name: input.name, hash: input.hash, loaded_at: now })
            .run()
            .pipe(Effect.orDie)
          // `Y14`: the skill tool is the publisher of "skill loaded"; the event carries the shared ids (`X1`) and the hash.
          const sessionID = SessionID.make(input.sessionID)
          yield* bus.publish(HarnessEvent.SkillLoaded, {
            identity: yield* stamp.of(sessionID, { skills: [input.hash] }),
            name: input.name,
            hash: input.hash,
          })
        }),
      results: () =>
        db
          .select({
            name: SkillLoadTable.name,
            hash: SkillLoadTable.hash,
            loads: sql<number>`count(*)`,
            passed: sql<number>`coalesce(sum(case when ${OrchestrationNodeTable.outcome} = 'passed' then 1 else 0 end), 0)`,
            judged: sql<number>`coalesce(sum(case when ${OrchestrationNodeTable.outcome} is not null then 1 else 0 end), 0)`,
          })
          .from(SkillLoadTable)
          .leftJoin(OrchestrationNodeTable, eq(OrchestrationNodeTable.session_id, SkillLoadTable.session_id))
          .groupBy(SkillLoadTable.name, SkillLoadTable.hash)
          .pipe(Effect.orDie),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, FSUtil.node, Global.node, Bus.node, IdentityStamp.node, HarnessVersions.node] })
