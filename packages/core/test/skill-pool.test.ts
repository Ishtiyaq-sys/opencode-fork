import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { OrchestrationNodeTable, OrchestrationRunTable } from "@opencode/core/orchestration/sql"
import type { FindAdapters } from "@opencode/core/find/adapters"
import { FindInstall } from "@opencode/core/find/install"
import { SkillPool } from "@opencode/core/skill-pool/pool"
import { WorkloadPacks } from "@opencode/core/workload-packs"
import { HarnessEvent } from "@opencode/schema/harness-event"
import { Orchestration } from "@opencode/schema/orchestration"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Layer, Stream } from "effect"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { skillRepo } from "./lib/skill-repo"

const it = testEffect(Layer.empty)

const open = Effect.gen(function* () {
  const scope = yield* Effect.scope
  const global = yield* Layer.buildWithScope(tempGlobalLayer, scope)
  const context = yield* Layer.buildWithScope(
    AppNodeBuilder.build(LayerNode.group([SkillPool.node, WorkloadPacks.node, Database.node, Bus.node]), [
      Database.node.replace(Database.configured({ path: ":memory:" })),
      Global.node.replace(Layer.succeedContext(global)),
    ]),
    scope,
  )
  const root = yield* tmpdirScoped()
  const skill = (folder: string, files: Record<string, string>) =>
    Effect.promise(async () => {
      for (const [file, text] of Object.entries(files)) {
        await fs.mkdir(path.dirname(path.join(root.path, folder, file)), { recursive: true })
        await fs.writeFile(path.join(root.path, folder, file), text)
      }
      return path.join(root.path, folder)
    })
  return {
    pool: Context.get(context, SkillPool.Service),
    packs: Context.get(context, WorkloadPacks.Service),
    db: Context.get(context, Database.Service).db,
    bus: Context.get(context, Bus.Service),
    data: Context.get(global, Global.Service).data,
    root: root.path,
    skill,
  }
})

describe("P1: one pool, one copy per content hash", () => {
  it.effect("the same folder in two places is one version, and a changed copy is a second version", () =>
    Effect.gen(function* () {
      const h = yield* open
      const a = yield* h.skill("a/humanizer", { "SKILL.md": "# one", "scripts/run.sh": "echo 1" })
      const b = yield* h.skill("b/humanizer", { "SKILL.md": "# one", "scripts/run.sh": "echo 1" })
      const c = yield* h.skill("c/humanizer", { "SKILL.md": "# two", "scripts/run.sh": "echo 1" })
      const first = yield* h.pool.add(a, "active")
      const same = yield* h.pool.add(b, "library")
      const other = yield* h.pool.add(c, "active")

      expect(same.hash).toBe(first.hash)
      // Importing the same content again does not undo what the first import (or the owner) decided.
      expect(same.state).toBe("active")
      expect(other.hash).not.toBe(first.hash)
      expect((yield* h.pool.list()).map((row) => row.hash).toSorted()).toEqual([first.hash, other.hash].toSorted())
      expect(yield* Effect.promise(() => fs.readFile(path.join(h.pool.directory("humanizer", first.hash), "SKILL.md"), "utf8"))).toBe("# one")
      expect(h.pool.directory("humanizer", first.hash).startsWith(path.join(h.data, "skills", "pool"))).toBe(true)
    }),
  )

  it.effect("git metadata, dependencies and the version marker do not change the hash; scripts stay executable", () =>
    Effect.gen(function* () {
      const h = yield* open
      const a = yield* h.skill("a/tool", { "SKILL.md": "# t" })
      const plain = yield* h.pool.hash(a)
      yield* h.skill("a/tool", { ".git/HEAD": "ref", "node_modules/x/index.js": "1", ".opencode-version": "9" })
      expect(yield* h.pool.hash(a)).toBe(plain)

      yield* h.skill("a/tool", { "scripts/go.sh": "echo go" })
      yield* Effect.promise(() => fs.chmod(path.join(a, "scripts/go.sh"), 0o755))
      const entry = yield* h.pool.add(a, "active")
      const mode = yield* Effect.promise(() => fs.stat(path.join(h.pool.directory("tool", entry.hash), "scripts/go.sh")))
      expect(mode.mode & 0o111).not.toBe(0)
    }),
  )

  it.effect("importing a source folder finds every skill under it", () =>
    Effect.gen(function* () {
      const h = yield* open
      yield* h.skill("src/one", { "SKILL.md": "# 1" })
      yield* h.skill("src/two", { "SKILL.md": "# 2", "reference/a.md": "a" })
      const added = yield* h.pool.importSource(path.join(h.root, "src"), "library")
      expect(added.map((row) => row.name).toSorted()).toEqual(["one", "two"])
      expect((yield* h.pool.list("library")).length).toBe(2)
      expect((yield* h.pool.list("active")).length).toBe(0)
    }),
  )

  it.effect("a symlink to a directory inside a skill is left out instead of crashing the copy", () =>
    Effect.gen(function* () {
      const h = yield* open
      const dir = yield* h.skill("src/gstack", { "SKILL.md": "# g", "browser/a.md": "a" })
      yield* Effect.promise(() => fs.symlink(path.join(dir, "browser"), path.join(dir, "connect")))
      const added = yield* h.pool.importSource(path.join(h.root, "src"), "library")
      expect(added.map((row) => row.name)).toEqual(["gstack"])
    }),
  )

  it.effect("a skill folder that is a symlink is copied with its files, not as an empty version", () =>
    Effect.gen(function* () {
      const h = yield* open
      const real = yield* h.skill("real/keel", { "SKILL.md": "# keel" })
      yield* Effect.promise(() => fs.mkdir(path.join(h.root, "src"), { recursive: true }))
      yield* Effect.promise(() => fs.symlink(real, path.join(h.root, "src", "keel")))
      const added = yield* h.pool.importSource(path.join(h.root, "src"), "library")
      expect(added.map((row) => row.name)).toEqual(["keel"])
      expect(yield* Effect.promise(() => Bun.file(path.join(h.data, "skills", "pool", "keel", added[0].hash, "SKILL.md")).text())).toBe("# keel")
    }),
  )
})

describe("P3: duplicates are listed with their differences and the choice is kept", () => {
  it.effect("lists a name with two versions, says what differs, and loads the chosen one instead of the later folder", () =>
    Effect.gen(function* () {
      const h = yield* open
      const old = yield* h.pool.add(yield* h.skill("a/pdf", { "SKILL.md": "# old", "keep.md": "same" }), "active")
      const fresh = yield* h.pool.add(yield* h.skill("b/pdf", { "SKILL.md": "# new", "keep.md": "same", "extra.md": "x" }), "active")
      yield* h.pool.add(yield* h.skill("c/solo", { "SKILL.md": "# s" }), "active")

      const duplicates = yield* h.pool.duplicates()
      expect(duplicates.map((group) => group.name)).toEqual(["pdf"])
      expect(duplicates[0]!.versions.length).toBe(2)
      expect(yield* h.pool.diff("pdf", old.hash, fresh.hash)).toEqual([
        { file: "SKILL.md", change: "changed" },
        { file: "extra.md", change: "added" },
      ])

      // Nothing chosen yet: whichever folder loads is allowed, as before.
      expect(yield* h.pool.resolve("pdf", fresh.hash)).toEqual({ allowed: true })

      expect(yield* h.pool.choose("pdf", old.hash)).toBe(true)
      expect(yield* h.pool.resolve("pdf", fresh.hash)).toEqual({ allowed: true, use: h.pool.directory("pdf", old.hash) })
      expect(yield* h.pool.resolve("pdf", old.hash)).toEqual({ allowed: true })

      // The choice moves, and never leaves two winners.
      expect(yield* h.pool.choose("pdf", fresh.hash)).toBe(true)
      expect((yield* h.pool.list()).filter((row) => row.chosen).map((row) => row.hash)).toEqual([fresh.hash])
      expect(yield* h.pool.choose("pdf", "no-such-hash")).toBe(false)
    }),
  )
})

describe("X17: a disabled version is refused, a library version is only kept", () => {
  it.effect("disabled refuses the folder; library does not, because a configured folder is active by being configured", () =>
    Effect.gen(function* () {
      const h = yield* open
      const entry = yield* h.pool.add(yield* h.skill("a/risky", { "SKILL.md": "# r" }), "active")
      expect(yield* h.pool.setState("risky", entry.hash, "library")).toBe(true)
      expect(yield* h.pool.resolve("risky", entry.hash)).toEqual({ allowed: true })
      expect(yield* h.pool.setState("risky", entry.hash, "disabled")).toBe(true)
      expect((yield* h.pool.resolve("risky", entry.hash)).allowed).toBe(false)
      expect(yield* h.pool.setState("risky", "nope", "active")).toBe(false)
    }),
  )
})

describe("P2: every load is recorded and ranked by how the work ended", () => {
  it.effect("counts loads per version and how many of those sessions ended as a passed node", () =>
    Effect.gen(function* () {
      const h = yield* open
      const entry = yield* h.pool.add(yield* h.skill("a/writer", { "SKILL.md": "# w" }), "active")
      const runID = Orchestration.RunID.create()
      yield* h.db
        .insert(OrchestrationRunTable)
        .values({ id: runID, caller_session_id: "ses_caller" as never, mission: "m", route: "fast" })
        .pipe(Effect.orDie)
      const node = (session: string, outcome: "passed" | "failed" | undefined) =>
        h.db
          .insert(OrchestrationNodeTable)
          .values({
            session_id: session as never,
            run_id: runID,
            parent_session_id: "ses_caller" as never,
            node_id: session as never,
            template: "worker" as never,
            tier: "standard" as never,
            hops: 0,
            ...(outcome ? { outcome } : {}),
          })
          .pipe(Effect.orDie)
      yield* node("ses_pass", "passed")
      yield* node("ses_fail", "failed")
      const loaded: Array<{ readonly chain: string; readonly skills?: ReadonlyArray<string>; readonly hash: string }> = []
      yield* h.bus.subscribe(HarnessEvent.SkillLoaded).pipe(
        Stream.runForEach((event) => Effect.sync(() => loaded.push({ chain: event.data.identity.chain, skills: event.data.identity.skills, hash: event.data.hash }))),
        Effect.forkScoped({ startImmediately: true }),
      )
      for (const sessionID of ["ses_pass", "ses_fail", "ses_chat"])
        yield* h.pool.recordLoad({ sessionID, name: "writer", hash: entry.hash })
      yield* Effect.yieldNow
      // Y14 and X1: each load is published once, with the version's hash and the session's chain.
      expect(loaded.map((item) => item.chain)).toEqual(["chn_pass", "chn_fail", "chn_chat"])
      expect(loaded.every((item) => item.hash === entry.hash && item.skills?.[0] === entry.hash)).toBe(true)

      expect(yield* h.pool.results()).toEqual([{ name: "writer", hash: entry.hash, loads: 3, passed: 1, judged: 2 }])
    }),
  )
})

describe("P4: an installed skill goes through the pool", () => {
  it.effect("placing a found skill enters it in the pool as active, once, by its content hash", () =>
    Effect.gen(function* () {
      const h = yield* open
      const previous = process.env.OPENCODE_HARNESS_HOME
      process.env.OPENCODE_HARNESS_HOME = path.join(h.root, "harness")
      yield* Effect.addFinalizer(() => Effect.sync(() => (previous === undefined ? delete process.env.OPENCODE_HARNESS_HOME : (process.env.OPENCODE_HARNESS_HOME = previous))))
      const commit = "b".repeat(40)
      const body = "# PDF tools\nFill forms."
      const fetcher = skillRepo(commit, { "SKILL.md": body })
      const candidate: FindAdapters.Candidate = { kind: "skill", name: "pdf-tools", description: "", source: "github", sourceUrl: "https://github.com/acme/pdf-tools", archived: false, installSpec: "" }
      const card = yield* FindInstall.prepare(candidate, { fetcher })
      const config = path.join(h.root, "config")
      const placed = yield* FindInstall.place(card.id, { by: "me", configDir: config }).pipe(Effect.provideService(SkillPool.Service, h.pool))
      const rows = yield* h.pool.list()
      expect(rows.map((row) => [row.name, row.state])).toEqual([["pdf-tools", "active"]])
      expect(yield* Effect.promise(() => fs.readFile(path.join(h.pool.directory("pdf-tools", rows[0]!.hash), "SKILL.md"), "utf8"))).toBe(body)
      expect(placed.path).toBe(path.join(config, "skills", "pdf-tools", "SKILL.md"))
      // A copy the person keeps in a project stays theirs: the install never becomes the pick for the shared name.
      const own = yield* h.pool.add(yield* h.skill("pdf-tools", { "SKILL.md": "# my own" }), "active")
      expect(yield* h.pool.resolve("pdf-tools", own.hash)).toEqual({ allowed: true })
      yield* h.pool.choose("pdf-tools", rows[0]!.hash)
      yield* FindInstall.uninstall("skill", "pdf-tools", { by: "me", configDir: config }).pipe(Effect.provideService(SkillPool.Service, h.pool))
      expect(yield* h.pool.resolve("pdf-tools", own.hash)).toEqual({ allowed: true })
    }).pipe(Effect.scoped),
  )
})

describe("I13: workload packs turn on pool skills and install nothing", () => {
  it.effect("lists each skill's standing; applying activates library skills, holds drafts, reports what is missing, and is safe to repeat", () =>
    Effect.gen(function* () {
      const h = yield* open
      // The pack file lives in the same data folder the service reads (`h.data`).
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(h.data, "workload-packs"), { recursive: true })
        await fs.writeFile(
          path.join(h.data, "workload-packs", "research.json"),
          JSON.stringify({ name: "research", description: "Reading and citing sources", skills: ["reader", "cite", "drafty", "absent", "on"], mcp: ["fetch"] }),
        )
        await fs.writeFile(path.join(h.data, "workload-packs", "broken.json"), "{ not json")
      })
      yield* h.pool.add(yield* h.skill("reader", { "SKILL.md": "# reader" }), "library")
      yield* h.pool.add(yield* h.skill("cite", { "SKILL.md": "# cite" }), "library")
      yield* h.pool.add(yield* h.skill("drafty", { "SKILL.md": "# drafty" }), "draft")
      yield* h.pool.add(yield* h.skill("on", { "SKILL.md": "# on" }), "active")

      const before = yield* h.packs.list()
      // The user's research.json replaces the built-in research pack; the other built-ins follow.
      expect(before.map((pack) => pack.name)).toEqual(["research", "engineering", "documents", "finance", "design", "data", "media"])
      expect(before[0]).toMatchObject({ name: "research", mcp: ["fetch"], ready: false })
      expect(before[0]?.skills.map((skill) => `${skill.name}:${skill.standing}`)).toEqual(["reader:library", "cite:library", "drafty:draft", "absent:missing", "on:active"])

      const applied = yield* h.packs.apply("research")
      expect(applied).toEqual({ name: "research", activated: ["reader", "cite"], alreadyActive: ["on"], held: ["drafty"], missing: ["absent"] })
      expect((yield* h.pool.list("active")).map((row) => row.name).toSorted()).toEqual(["cite", "on", "reader"])
      // The draft stays a draft, and a second apply has nothing left to activate.
      expect((yield* h.pool.list("draft")).map((row) => row.name)).toEqual(["drafty"])
      expect((yield* h.packs.apply("research"))?.activated).toEqual([])
      expect(yield* h.packs.apply("nope")).toBeUndefined()
    }),
  )
})
