import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Database as SQLite } from "bun:sqlite"
import { sql } from "drizzle-orm"
import { Deferred, Effect, Fiber, Layer, Stream } from "effect"
import { Bus } from "@opencode/core/bus"
import { Control } from "@opencode/schema/control"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { ExternalSend } from "@opencode/core/external-send"
import { RuntimeScheduler } from "@opencode/core/runtime/scheduler"
import { Session } from "@opencode/core/session"
import { ControlAudit } from "@opencode/core/control/audit"
import { ControlBackup } from "@opencode/core/control/backup"
import { BackupFiles } from "@opencode/core/control/backup-files"
import { ControlConnectivity } from "@opencode/core/control/connectivity"
import { ControlForget, readTombstones } from "@opencode/core/control/forget"
import { ForgetPlan } from "@opencode/core/control/forget-plan"
import { ControlHalt } from "@opencode/core/control/halt"
import { ControlHealth } from "@opencode/core/control/health"
import { ControlStopAll } from "@opencode/core/control/stop-all"
import { ControlTransfer } from "@opencode/core/control/transfer"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { testEffect } from "./lib/effect"

const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-control-"))
const home = path.join(root, "harness")
const data = path.join(root, "data")
const config = path.join(root, "config")
const live = path.join(data, "opencode.db")
const previousHome = process.env.OPENCODE_HARNESS_HOME
beforeAll(() => {
  process.env.OPENCODE_HARNESS_HOME = home
})
afterAll(() => {
  if (previousHome === undefined) delete process.env.OPENCODE_HARNESS_HOME
  if (previousHome !== undefined) process.env.OPENCODE_HARNESS_HOME = previousHome
  ControlHalt.resume()
})
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
write(path.join(data, "memory", "notes.md"), "remember the build flags\n")
write(path.join(data, "artifacts", "report.txt"), "an artifact\n")
write(
  path.join(config, "opencode.json"),
  JSON.stringify({ model: "local/qwen", provider: { x: { apiKey: "sk-secretsecretsecret" } } }),
)
process.env.OPENCODE_HARNESS_HOME = home

const sessionID = "ses_control_1"
const interrupted: string[] = []
const sessionStub = Layer.succeed(
  Session.Service,
  Session.Service.of({
    active: Effect.succeed(new Set([sessionID])),
    interrupt: (id: string) => Effect.sync(() => (interrupted.push(id), true)),
  } as unknown as Session.Interface),
)
const probe: ControlConnectivity.Probe = {
  ollamaURL: "http://127.0.0.1:1",
  network: async () => false,
  ollama: async () => ["qwen3:8b"],
}

const base = AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, Global.node, RuntimeScheduler.node]), [
  Database.node.replace(Database.configured({ path: live })),
  Global.node.replace(
    Global.layerWith({
      data,
      cache: path.join(root, "cache"),
      config,
      state: path.join(root, "state"),
      tmp: path.join(root, "tmp"),
      bin: path.join(root, "bin"),
      log: path.join(data, "log"),
      repos: path.join(data, "repos"),
    }),
  ),
])
const audited = ControlAudit.makeLayer(() => home).pipe(Layer.provideMerge(base))
const services = Layer.mergeAll(
  ControlStopAll.makeLayer({ checkpointDir: () => path.join(home, "control", "checkpoints") }),
  ControlForget.makeLayer({ home: () => home }),
  ControlBackup.makeLayer({ home: () => home }),
  ControlTransfer.makeLayer({ home: () => home }),
  ControlConnectivity.makeLayer({ probe, home: () => home }),
).pipe(Layer.provideMerge(sessionStub), Layer.provideMerge(audited))
const it = testEffect(ControlHealth.makeLayer({ home: () => home }).pipe(Layer.provideMerge(services)))

const run = (text: string) =>
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    yield* db.run(sql.raw(text))
  })

describe("halt", () => {
  test("a halt or resume written by another process is seen on the next check", () => {
    ControlHalt.resume()
    expect(ControlHalt.halted()).toBe(false)
    const file = path.join(home, "control", "halt.json")
    fs.writeFileSync(file, JSON.stringify({ halted: true, since: 1, reason: "elsewhere", padding: "x" }))
    expect(ControlHalt.current()).toMatchObject({ halted: true, reason: "elsewhere" })
    ControlHalt.resume()
  })

  test("a halt holds background work in the scheduler and lets interactive work start", () => {
    const planned = RuntimeScheduler.plan({
      waiting: [
        { id: "a", class: "indexing", enqueued: 0 },
        { id: "b", class: "interactive", enqueued: 0 },
        { id: "c", class: "verification", enqueued: 0 },
      ],
      running: [],
      interactive: false,
      capacity: 4,
      strained: false,
      boosted: new Set(),
      now: 1,
      halted: true,
    })
    expect(planned.admit).toEqual(["b"])
    expect(planned.holds.get("indexing")).toBe("halted")
    expect(planned.holds.get("verification")).toBe("halted")
  })
})

describe("the audit log", () => {
  test("a changed, removed or reordered line is found", () => {
    const key = Buffer.alloc(32, 7)
    const lines: string[] = []
    const state = { prev: "0".repeat(64) }
    for (const [index, action] of ["stop.global", "backup.manual", "project.forget"].entries()) {
      const line = { sequence: index + 1, at: index, action, detail: `d${index}`, prev: state.prev }
      const hash = new Bun.CryptoHasher("sha256", key)
        .update(JSON.stringify([line.sequence, line.at, line.action, line.detail, line.prev]))
        .digest("hex")
      lines.push(JSON.stringify({ ...line, hash }))
      state.prev = hash
    }
    const head = `3:${state.prev}`
    expect(ControlAudit.check(key, lines.join("\n"), head)).toEqual({ ok: true, entries: 3 })
    expect(ControlAudit.check(key, lines.join("\n").replace('"d1"', '"edited"'), head)).toMatchObject({
      ok: false,
      brokenAt: 2,
      problem: "a line was changed",
    })
    expect(ControlAudit.check(key, lines.slice(0, 2).join("\n"), head)).toMatchObject({
      ok: false,
      problem: "lines after the last one shown were removed",
    })
    expect(ControlAudit.check(key, [lines[0], lines[2]].join("\n"), head)).toMatchObject({ ok: false, brokenAt: 2 })
    // A head one line behind (a crash before the head was written) still verifies.
    expect(ControlAudit.check(key, lines.join("\n"), head.replace(/^3:.*/, `2:${JSON.parse(lines[1]!).hash}`))).toEqual(
      { ok: true, entries: 3 },
    )
  })
})

describe("the forget plan", () => {
  test("it reaches rows by project, by session and by foreign key, children first", () => {
    const db = new SQLite(":memory:")
    db.run("CREATE TABLE project (id TEXT PRIMARY KEY)")
    db.run("CREATE TABLE session_v2 (id TEXT PRIMARY KEY, project_id TEXT REFERENCES project(id))")
    db.run("CREATE TABLE session_part (id TEXT PRIMARY KEY, session_id TEXT)")
    db.run("CREATE TABLE loop_a (id TEXT PRIMARY KEY, project_id TEXT, b_id TEXT REFERENCES loop_b(id))")
    db.run("CREATE TABLE loop_b (id TEXT PRIMARY KEY, a_id TEXT REFERENCES loop_a(id))")
    db.run("CREATE TABLE pair (x TEXT, y TEXT, project_id TEXT, PRIMARY KEY (x, y))")
    db.run("CREATE TABLE pair_note (id TEXT PRIMARY KEY, px TEXT, py TEXT, FOREIGN KEY (px, py) REFERENCES pair)")
    db.run("CREATE TABLE widget (id TEXT PRIMARY KEY, project_id TEXT)")
    db.run("CREATE TABLE widget_piece (id TEXT PRIMARY KEY, widget_id TEXT REFERENCES widget(id))")
    db.run("CREATE TABLE unrelated (id TEXT PRIMARY KEY)")
    db.run("CREATE VIRTUAL TABLE widget_fts USING fts5(text, content='widget_piece')")
    const schema = ForgetPlan.schemaOf((text) => db.query(text).all() as ReadonlyArray<Record<string, unknown>>)
    const plan = ForgetPlan.order(schema.tables, schema.columns, schema.keys)
    const tables = plan.map((item) => item.table)
    expect(tables).toContain("session_part")
    expect(tables).toContain("widget_piece")
    expect(tables).not.toContain("unrelated")
    expect(tables.some((name) => name.startsWith("widget_fts"))).toBe(false)
    expect(tables.indexOf("widget_piece")).toBeLessThan(tables.indexOf("widget"))
    // A table found through the project's sessions (with no foreign key) goes before the sessions it is found by.
    expect(tables.indexOf("session_part")).toBeLessThan(tables.indexOf("session_v2"))
    expect(tables).toEqual(expect.arrayContaining(["loop_a", "loop_b", "pair_note"]))
    expect(plan.find((item) => item.table === "pair_note")?.where).toContain(
      '("px", "py") IN (SELECT "x", "y" FROM "pair"',
    )
    // Deleting in this order removes every row of the project and none of another.
    db.run("INSERT INTO project VALUES ('p1'), ('p2')")
    db.run("INSERT INTO session_v2 VALUES ('s1', 'p1'), ('s2', 'p2')")
    db.run("INSERT INTO session_part VALUES ('a', 's1'), ('b', 's2')")
    for (const selector of plan)
      db.query(`DELETE FROM "${selector.table}" WHERE ${selector.where}`).run(
        ...Array.from({ length: selector.params }, () => "p1"),
      )
    expect(db.query("SELECT id FROM session_part").all()).toEqual([{ id: "b" }])
    expect(db.query("SELECT id FROM session_v2").all()).toEqual([{ id: "s2" }])
  })
})

describe("control services", () => {
  it.live(
    "Stop-All halts, cancels operations, reports uncertain sends, checkpoints, and a session stop touches one session",
    () =>
      Effect.gen(function* () {
        const scheduler = yield* RuntimeScheduler.Service
        const stops = yield* ControlStopAll.Service
        const started = yield* Deferred.make<void>()
        const id = yield* scheduler.submit({ class: "indexing", label: "index everything" }, () =>
          Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
        )
        yield* Deferred.await(started)
        // A release running as an operation is never cut off mid-step by Stop-All: the halt stops it between steps.
        const releaseRan = yield* Deferred.make<void>()
        const release = yield* scheduler.submit({ class: "evolution", label: "release rel_test" }, () =>
          Deferred.succeed(releaseRan, undefined).pipe(Effect.andThen(Effect.never)),
        )
        yield* Deferred.await(releaseRan).pipe(Effect.timeout(5000))
        const send = yield* ExternalSend.run({
          payload: { text: "hi" },
          ask: () => Effect.void,
          send: () => Effect.never,
          receipt: () => Effect.succeed(""),
        }).pipe(Effect.forkChild({ startImmediately: true }))
        yield* Effect.sleep(20)
        const report = yield* stops.stop({ scope: "global", reason: "testing" })
        expect(report.halted).toBe(true)
        expect(report.items.find((item) => item.id === id)).toMatchObject({ kind: "operation", outcome: "cancelled" })
        expect(report.items.find((item) => item.id === release)).toMatchObject({
          kind: "operation",
          outcome: "uninterruptible",
        })
        expect((yield* scheduler.operations({ status: "running" })).map((item) => item.id)).toContain(release)
        yield* scheduler.cancel(release)
        expect(report.items.find((item) => item.kind === "session")).toMatchObject({
          id: sessionID,
          outcome: "stopped",
        })
        expect(report.items.some((item) => item.kind === "remote_send" && item.outcome === "uncertain")).toBe(true)
        expect(report.checkpoint && fs.existsSync(report.checkpoint)).toBe(true)
        expect((yield* stops.reports()).map((item) => item.id)).toContain(report.id)
        // New background work waits while halted, and starts after resume.
        const ran = yield* Deferred.make<void>()
        yield* scheduler.submit({ class: "learning", label: "learn" }, () => Deferred.succeed(ran, undefined))
        yield* Effect.sleep(50)
        expect(yield* Deferred.isDone(ran)).toBe(false)
        expect((yield* scheduler.status()).classes.find((item) => item.class === "learning")?.hold).toBe("halted")
        // Resuming says so on the bus, so a display of "paused" ends on a real event.
        const bus = yield* Bus.Service
        const resumed = yield* bus
          .subscribe(Control.Event.HaltChanged)
          .pipe(Stream.take(1), Stream.runCollect, Effect.forkChild({ startImmediately: true }))
        // Give the subscription time to attach before the resume publishes.
        yield* Effect.sleep(50)
        expect((yield* stops.resume).halted).toBe(false)
        expect(yield* Fiber.join(resumed).pipe(Effect.timeout(5000))).toMatchObject([{ data: { halted: false } }])
        yield* Deferred.await(ran).pipe(Effect.timeout(5000))
        yield* Fiber.interrupt(send)
        interrupted.length = 0
        const one = yield* stops.stop({ scope: "session", sessionID })
        expect(one.halted).toBe(false)
        expect(one.items).toHaveLength(1)
        expect(interrupted).toEqual([sessionID])
        const audit = yield* ControlAudit.Service
        expect((yield* audit.list()).map((item) => item.action)).toEqual(
          expect.arrayContaining(["stop.global", "halt.resume", "stop.session"]),
        )
        expect((yield* audit.verify).ok).toBe(true)
      }),
  )

  it.live("forgetting a project removes its rows everywhere, leaves a tombstone, and a backup restore honours it", () =>
    Effect.gen(function* () {
      yield* run(`CREATE TABLE IF NOT EXISTS widget (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, text TEXT)`)
      yield* run(
        `CREATE TABLE IF NOT EXISTS widget_piece (id TEXT PRIMARY KEY, widget_id TEXT NOT NULL REFERENCES widget(id), text TEXT)`,
      )
      for (const project of ["prj_keep", "prj_gone"]) {
        yield* run(
          `INSERT INTO project (id, worktree, sandboxes, time_created, time_updated) VALUES ('${project}', '/tmp/${project}', '[]', 1, 1)`,
        )
        yield* run(`INSERT INTO widget (id, project_id, text) VALUES ('w_${project}', '${project}', 'w')`)
        yield* run(`INSERT INTO widget_piece (id, widget_id, text) VALUES ('p_${project}', 'w_${project}', 'p')`)
      }
      // The same work again under both projects, in the tables that name a session or a run only by its id.
      for (const project of ["keep", "gone"]) {
        const session = `ses_${project}`
        const run_ = `orn_${project}`
        yield* run(
          `INSERT INTO session_v2 (id, project_id, slug, directory, title, version, time_created, time_updated) VALUES ('${session}', 'prj_${project}', 's', '/tmp/prj_${project}', 't', '1', 1, 1)`,
        )
        yield* run(
          `INSERT INTO orchestration_run (id, caller_session_id, mission, route, time_created, time_updated) VALUES ('${run_}', '${session}', 'the secret plan', 'direct', 1, 1)`,
        )
        yield* run(
          `INSERT INTO orchestration_lesson (id, run_id, node_id, paths, text, time_created, time_updated) VALUES ('les_${project}', '${run_}', 'n', '[]', 'the secret lesson', 1, 1)`,
        )
        for (const aggregate of [session, run_, `prj_${project}`]) {
          yield* run(`INSERT INTO event_sequence (aggregate_id, seq) VALUES ('${aggregate}', 0)`)
          yield* run(
            `INSERT INTO event (id, aggregate_id, seq, created, type, data) VALUES ('evt_${aggregate}', '${aggregate}', 0, 1, 'x', '{"text":"the secret prompt"}')`,
          )
        }
        for (const scope of [`project:prj_${project}`, `executive:${session}`])
          yield* run(
            `INSERT INTO memory_entry (scope, key, value, source, time_created, time_updated) VALUES ('${scope}', 'k', 'v', 'agent', 1, 1)`,
          )
        yield* run(`INSERT INTO kv (key, value, time_created, time_updated) VALUES ('session-mode:${session}', '1', 1, 1)`)
        write(path.join(data, "shell", `prj_${project}`, "out"), "output")
        write(path.join(data, "chains", `chn_${project}`, "part-1.json"), "{}")
      }
      const mentions = Effect.gen(function* () {
        const db = (yield* Database.Service).db
        const rows = yield* Effect.forEach(
          ["session_v2.id", "orchestration_run.id", "orchestration_lesson.run_id", "event.aggregate_id", "event_sequence.aggregate_id", "memory_entry.scope", "kv.key"],
          (item) => {
            const [table, column] = item.split(".") as [string, string]
            return db.all<{ readonly name: string }>(sql.raw(`SELECT ${column} AS name FROM ${table}`))
          },
        )
        return rows.flat().map((row) => row.name)
      })
      const backups = yield* ControlBackup.Service
      const backup = yield* backups.create({ kind: "manual" })
      expect(backup.status).toBe("complete")
      expect(backup.parts).toEqual(expect.arrayContaining(["database", "config", "learned", "artifacts"]))
      const forget = yield* ControlForget.Service
      const preview = yield* forget.preview("prj_gone")
      expect(preview.tables).toEqual(
        expect.arrayContaining([
          { table: "project", rows: 1 },
          { table: "widget", rows: 1 },
          { table: "widget_piece", rows: 1 },
        ]),
      )
      const refused = yield* forget.forget({ projectID: "prj_gone", confirmation: "prj_keep" }).pipe(Effect.flip)
      expect(refused.reason).toContain("type the project's id")
      yield* forget.forget({ projectID: "prj_gone", confirmation: "prj_gone" })
      const db = (yield* Database.Service).db
      const left = yield* db.all<{ readonly id: string }>(sql`SELECT id FROM widget_piece ORDER BY id`)
      expect(left.map((row) => row.id)).toEqual(["p_prj_keep"])
      expect((yield* mentions).filter((name) => name.includes("gone"))).toEqual([])
      expect((yield* mentions).filter((name) => name.includes("keep"))).toHaveLength(12)
      expect(fs.readdirSync(path.join(data, "shell"))).toEqual(["prj_keep"])
      expect(fs.readdirSync(path.join(data, "chains"))).toEqual(["chn_keep"])
      expect((yield* forget.tombstones).map((item) => item.projectID)).toEqual(["prj_gone"])
      // The restore plan names the project forgotten since the backup; applying it removes its rows again.
      expect((yield* backups.restorePreview(backup.id)).tombstoned).toEqual(["prj_gone"])
      expect((yield* backups.restore({ id: backup.id, confirmation: "nope" }).pipe(Effect.flip))._tag).toBe(
        "ControlBackup.RefusedError",
      )
      yield* backups.restore({ id: backup.id, confirmation: backup.id })
      write(path.join(data, "memory", "notes.md"), "changed after the backup\n")
      const copy = path.join(root, "restore-target.db")
      fs.copyFileSync(live, copy)
      const applied = yield* Effect.promise(async () =>
        BackupFiles.applyPending(
          { home, data, config, database: copy },
          { tombstones: await readTombstones(path.join(home, "control", "tombstones.json")) },
        ),
      )
      expect(applied).toMatchObject({ ok: true, id: backup.id })
      expect(applied!.tombstoneRows).toBeGreaterThanOrEqual(3)
      expect(fs.readFileSync(path.join(data, "memory", "notes.md"), "utf8")).toBe("remember the build flags\n")
      const restored = new SQLite(copy, { readonly: true })
      expect(
        (restored.query("SELECT id FROM widget_piece ORDER BY id").all() as Array<{ id: string }>).map((row) => row.id),
      ).toEqual(["p_prj_keep"])
      expect(restored.query("SELECT aggregate_id FROM event WHERE aggregate_id LIKE '%gone'").all()).toEqual([])
      expect(fs.existsSync(path.join(data, "chains", "chn_gone"))).toBe(false)
      expect(fs.existsSync(path.join(data, "chains", "chn_keep"))).toBe(true)
      restored.close()
      expect(
        applied!.safetyBackup && fs.existsSync(path.join(home, "backups", applied!.safetyBackup, "manifest.json")),
      ).toBe(true)
      expect(fs.existsSync(BackupFiles.pendingFile(home))).toBe(false)
      expect((yield* backups.lastRestore)?.id).toBe(backup.id)
    }),
  )

  it.live("a backup verifies and rehearses in isolation, and a changed byte is caught", () =>
    Effect.gen(function* () {
      const backups = yield* ControlBackup.Service
      const backup = yield* backups.create({ kind: "manual" })
      const verified = yield* backups.verify(backup.id)
      expect(verified).toMatchObject({ status: "complete", problems: [] })
      const rehearsed = yield* backups.rehearse(backup.id)
      expect(rehearsed.rehearsal?.ok).toBe(true)
      expect(rehearsed.rehearsal?.details.join(" ")).toContain("database opens")
      // Encrypted at rest: the config's secret is not readable in the backup folder.
      const stored = fs.readFileSync(path.join(home, "backups", backup.id, "data", "config", "opencode.json"))
      expect(stored.toString("utf8")).not.toContain("sk-secret")
      stored[20] = stored[20]! ^ 0xff
      fs.writeFileSync(path.join(home, "backups", backup.id, "data", "config", "opencode.json"), stored)
      const corrupt = yield* backups.verify(backup.id)
      expect(corrupt.status).toBe("corrupt")
      expect(corrupt.problems[0]).toContain("config/opencode.json")
      expect((yield* backups.restore({ id: backup.id, confirmation: backup.id }).pipe(Effect.flip))._tag).toBe(
        "ControlBackup.RefusedError",
      )
    }),
  )

  it.live(
    "an export is staged with a conflict preview, applied in one transaction, and never brings back a forgotten project",
    () =>
      Effect.gen(function* () {
        const transfer = yield* ControlTransfer.Service
        yield* run(
          `INSERT OR IGNORE INTO project (id, worktree, sandboxes, time_created, time_updated) VALUES ('prj_move', '/tmp/prj_move', '[]', 1, 1)`,
        )
        yield* run(`INSERT INTO widget (id, project_id, text) VALUES ('w_move', 'prj_move', 'first')`)
        const exported = yield* transfer.exportData({ projects: ["prj_move", "prj_gone"], parts: ["config"] })
        expect(exported.projects).toEqual(["prj_move"])
        expect(fs.readFileSync(path.join(exported.path, "config", "opencode.json"), "utf8")).not.toContain("sk-secret")
        const all = yield* transfer.exportData({ projects: ["prj_move"] })
        expect(all.rows).toBeGreaterThanOrEqual(2)
        yield* run(`UPDATE widget SET text = 'changed' WHERE id = 'w_move'`)
        const preview = yield* transfer.stage({ path: all.path })
        expect(preview.conflicts).toEqual(
          expect.arrayContaining([
            { table: "widget", key: "w_move", kind: "different" },
            { table: "project", key: "prj_move", kind: "same" },
          ]),
        )
        expect(yield* transfer.interrupted).toHaveLength(1)
        // An export still being written (a fresh .partial folder, which records no start time) survives a cleanup; an old
        // one is removed.
        const fresh = path.join(home, "exports", "exp_fresh.partial")
        const old = path.join(home, "exports", "exp_old.partial")
        fs.mkdirSync(fresh, { recursive: true })
        fs.mkdirSync(old, { recursive: true })
        const hourAgo = new Date(Date.now() - 60 * 60 * 1000)
        fs.utimesSync(old, hourAgo, hourAgo)
        const cleaned = yield* transfer.cleanInterrupted()
        expect(cleaned).toContain(old)
        expect(cleaned).not.toContain(fresh)
        expect(fs.existsSync(fresh)).toBe(true)
        fs.rmSync(fresh, { recursive: true, force: true })
        const skipped = yield* transfer.apply({ staging: preview.staging, onConflict: "skip" })
        expect(skipped.skipped).toBeGreaterThanOrEqual(2)
        const db = (yield* Database.Service).db
        expect(
          (yield* db.all<{ readonly text: string }>(sql`SELECT text FROM widget WHERE id = 'w_move'`))[0]?.text,
        ).toBe("changed")
        const again = yield* transfer.stage({ path: all.path })
        yield* transfer.apply({ staging: again.staging, onConflict: "replace" })
        expect(
          (yield* db.all<{ readonly text: string }>(sql`SELECT text FROM widget WHERE id = 'w_move'`))[0]?.text,
        ).toBe("first")
        // A crafted archive cannot write secrets, rows of other projects or files outside the config folder, and an
        // update never cascades into local rows.
        yield* run(
          `CREATE TABLE IF NOT EXISTS widget_child (id TEXT PRIMARY KEY, widget_id TEXT NOT NULL REFERENCES widget(id) ON DELETE CASCADE)`,
        )
        yield* run(`INSERT INTO widget_child (id, widget_id) VALUES ('c_local', 'w_move')`)
        const crafted = path.join(root, "crafted")
        fs.cpSync(all.path, crafted, { recursive: true })
        const archive = JSON.parse(fs.readFileSync(path.join(crafted, "export.json"), "utf8"))
        archive.id = "exp_bad_x/../../evil"
        fs.writeFileSync(path.join(crafted, "export.json"), JSON.stringify(archive))
        expect((yield* transfer.stage({ path: crafted }).pipe(Effect.flip)).reason).toContain(
          "no export this harness can read",
        )
        yield* run(`UPDATE widget SET text = 'local edit' WHERE id = 'w_move'`)
        const update = yield* transfer.stage({ path: all.path })
        yield* transfer.apply({ staging: update.staging, onConflict: "replace" })
        expect((yield* db.all<{ readonly id: string }>(sql`SELECT id FROM widget_child`)).map((row) => row.id)).toEqual(
          ["c_local"],
        )
        // An unapplied preview outlives the cleanup at server start, but not the person's own repair.
        const waiting = yield* transfer.stage({ path: all.path })
        const staging = path.join(home, "control", "import-staging", waiting.staging)
        fs.writeFileSync(path.join(staging, "in-progress"), String(hourAgo.getTime()))
        yield* transfer.cleanInterrupted()
        expect(fs.existsSync(staging)).toBe(true)
        const health = yield* ControlHealth.Service
        yield* health.repair({ area: "interrupted" })
        expect(fs.existsSync(staging)).toBe(false)
        // A changed archive is refused at staging.
        const file = path.join(all.path, "export.json")
        fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('"first"', '"tampered"'))
        expect((yield* transfer.stage({ path: all.path }).pipe(Effect.flip)).reason).toContain(
          "does not match its hash",
        )
      }),
  )

  it.live(
    "offline mode is detected, deferred work waits for a decision, and health and diagnostics report the state",
    () =>
      Effect.gen(function* () {
        const connectivity = yield* ControlConnectivity.Service
        const now = yield* connectivity.check
        expect(now).toMatchObject({ online: false, ollama: { reachable: true, models: ["qwen3:8b"] } })
        expect(now.blockers.join(" ")).toContain("local Ollama models still work (1 available)")
        expect(yield* connectivity.allowed).toBe(false)
        const item = yield* connectivity.defer({ kind: "web_fetch", label: "fetch the release notes" })
        expect((yield* connectivity.setOffline(true)).offlineMode).toBe(true)
        expect((yield* connectivity.status).deferred.map((entry) => entry.id)).toContain(item.id)
        expect((yield* connectivity.decide({ id: item.id, decision: "drop" })).status).toBe("dropped")
        yield* connectivity.setOffline(false)
        const health = yield* ControlHealth.Service
        const report = yield* health.health
        const by = new Map(report.items.map((entry) => [entry.area, entry]))
        expect(by.get("database")?.status).toBe("ok")
        expect(by.get("audit")?.status).toBe("ok")
        // The backup corrupted by the earlier test is reported.
        expect(by.get("backups")?.details.join(" ")).toContain("failed verification")
        expect(by.get("connectivity")?.status).toBe("warning")
        const diagnostics = yield* health.diagnostics
        expect(diagnostics.files).toEqual(expect.arrayContaining(["health.json", "system.json", "audit.json"]))
      }),
  )
})

test("a proxy left behind by the tool that started the server is dropped; any other proxy is kept", async () => {
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } })
  const live = `http://127.0.0.1:${listener.port}`
  const gone = path.join(root, "gone.pem")
  const running = { HTTPS_PROXY: live, SSL_CERT_FILE: gone }
  expect(await ControlConnectivity.dropDeadProxy(running)).toBe(false)
  expect(running.HTTPS_PROXY).toBe(live)
  listener.stop(true)
  // Stopped, but nothing says it was temporary: the person's own proxy.
  const own = { HTTPS_PROXY: live }
  expect(await ControlConnectivity.dropDeadProxy(own)).toBe(false)
  expect(own.HTTPS_PROXY).toBe(live)
  const left = {
    HTTPS_PROXY: live,
    http_proxy: live,
    SSL_CERT_FILE: gone,
    GIT_SSL_CAINFO: gone,
    PIP_CERT: gone,
    AWS_CA_BUNDLE: gone,
    NO_PROXY: "localhost",
  }
  expect(await ControlConnectivity.dropDeadProxy(left)).toBe(true)
  expect(left as Record<string, string>).toEqual({ NO_PROXY: "localhost" })
})

test("a blocker names the configured proxy without its credentials", () => {
  const proxy = ControlConnectivity.liveProbe({ HTTPS_PROXY: "http://user:hunter2@proxy.test:8080" }).proxy?.()
  expect(proxy).toBe("proxy.test:8080")
  expect(
    ControlConnectivity.blockers({ online: false, offlineMode: false, ollama: false, models: 0, proxy })[0],
  ).toContain("through the configured proxy proxy.test:8080")
})

test("a configured provider on this computer that answers is not reported as no model", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "connectivity-"))
  fs.writeFileSync(
    path.join(directory, "opencode.json"),
    JSON.stringify({ provider: { mock: { options: { baseURL: "http://127.0.0.1:9999/v1" } }, cloud: { options: { baseURL: "https://api.example.com/v1" } } } }),
  )
  expect(await ControlConnectivity.configuredLocal(directory)).toEqual([["mock", "http://127.0.0.1:9999/v1"]])
  const lines = ControlConnectivity.blockers({ online: false, offlineMode: false, ollama: false, models: 0, local: ["mock"] })
  expect(lines.join("\n")).toContain("mock on this computer still answers")
  expect(lines.join("\n")).not.toContain(ControlConnectivity.NO_MODEL)
  expect(ControlConnectivity.blockers({ online: false, offlineMode: false, ollama: false, models: 0 }).at(-1)).toStartWith(ControlConnectivity.NO_MODEL)
})

test("only a known runtime on this machine counts as a local model", () => {
  const local = (providerID: string, modelID: string, baseURL?: string) =>
    ControlConnectivity.localModel({ providerID, modelID, baseURL })
  expect(local("ollama", "qwen3:1.7b", "http://127.0.0.1:11434/v1")).toBe(true)
  expect(local("lmstudio", "qwen3", "http://localhost:1234/v1")).toBe(true)
  // Ollama passes these on to its own cloud.
  expect(local("ollama", "gpt-oss:120b-cloud", "http://127.0.0.1:11434/v1")).toBe(false)
  expect(local("ollama", "glm-4.6:cloud", "http://127.0.0.1:11434/v1")).toBe(false)
  expect(local("ollama", "qwen3:1.7b", "http://gpu.lan:11434/v1")).toBe(false)
  // A gateway on this machine still reaches the cloud.
  expect(local("gateway", "gpt", "http://127.0.0.1:20128/v1")).toBe(false)
  expect(local("anthropic", "claude")).toBe(false)
})
