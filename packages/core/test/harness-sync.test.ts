import { describe, expect, test } from "bun:test"
import { sql } from "drizzle-orm"
import { Duration, Effect, Stream } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionBlock } from "@opencode/core/session/block"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionStore } from "@opencode/core/session/store"
import { SessionTable } from "@opencode/core/session/sql"
import { DEFAULT_LIMITS, read as readSettings } from "@opencode/core/orchestration/settings"
import { ConfigFlag } from "@opencode/schema/config/flag"
import { SessionEvent } from "@opencode/schema/session-event"
import { Event } from "@opencode/schema/event"
import { SessionBlockTable } from "@opencode/core/session/sql"
import { testEffect } from "./lib/effect"

/**
 * `X19`: rules that tie features together. Each fails when a feature is added that breaks the rule, so a new table, event,
 * limit or view cannot drift away from the way the others work.
 */

describe("X19 · every record has an id", () => {
  test("every durable event names its aggregate and a version, and no two share a type", () => {
    const definitions = SessionEvent.DurableDefinitions as unknown as ReadonlyArray<Event.DurableDefinition>
    expect(definitions.length).toBeGreaterThan(20)
    for (const definition of definitions) {
      expect(definition.durable.aggregate).toBeTruthy()
      expect(definition.durable.version).toBeGreaterThanOrEqual(1)
    }
    const versioned = definitions.map((definition) => Event.versionedType(definition.type, definition.durable.version))
    expect(new Set(versioned).size).toBe(versioned.length)
  })
})

describe("X19 · limits stay set at every level", () => {
  test("every default safety limit is positive (spend ceilings are off unless the user sets one), and with no config the settings carry exactly the defaults", () => {
    // 2.0B: dollar and token ceilings default to 0 (none); a user-set ceiling is still enforced.
    for (const [key, value] of Object.entries(DEFAULT_LIMITS))
      if (!["maxBranchCostUSD", "maxTotalCostUSD", "maxTotalTokens"].includes(key))
        expect(typeof value === "number" ? value : Number(Duration.toMillis(value)), key).toBeGreaterThan(0)
    expect(readSettings([]).limits).toEqual(DEFAULT_LIMITS)
  })

  test("with no config the main agent keeps all tools and shell open: dispatch defaults to balanced", () => {
    expect(readSettings([]).dispatch).toBe("balanced")
  })
})

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      SessionProjector.node,
      SessionInbox.node,
      SessionStore.node,
      SessionBlock.node,
    ]),
    [Bus.node.replace(Bus.configured({ persist: true }))],
  ),
)

describe("X19 · every flag is described and consistent", () => {
  const keys = Object.keys(ConfigFlag.registry) as ReadonlyArray<ConfigFlag.Key>

  test("a key is snake_case and its description says what turns on", () => {
    for (const key of keys) {
      expect(key).toMatch(/^[a-z][a-z0-9_]*$/)
      const description = ConfigFlag.registry[key]
      expect(description.length).toBeGreaterThan(40)
    }
  })

  test("opt-in flags and requirements name flags that exist, and no flag requires itself or a flag that requires it back", () => {
    for (const key of ConfigFlag.optInOnly) expect(keys).toContain(key)
    for (const [key, needed] of Object.entries(ConfigFlag.requires) as ReadonlyArray<
      [ConfigFlag.Key, ReadonlyArray<ConfigFlag.Key>]
    >) {
      expect(keys).toContain(key)
      for (const other of needed) {
        expect(keys).toContain(other)
        expect(other).not.toBe(key)
        expect(ConfigFlag.requires[other] ?? []).not.toContain(key)
      }
    }
  })
})

describe("X19 · every column is snake_case", () => {
  it.effect("no table in the migrated database has a camelCase column", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const names = (yield* db.all<{ name: string }>(
        sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
      )).map((row) => row.name)
      const columns = yield* Effect.forEach(names, (name) =>
        db
          .all<{ name: string }>(sql.raw(`PRAGMA table_info("${name}")`))
          .pipe(Effect.map((rows) => rows.map((row) => `${name}.${row.name}`))),
      )
      expect(
        columns.flat().filter((column) => !/^[^.]+\.[a-z][a-z0-9_]*$/.test(column) && !column.includes("_fts")),
      ).toEqual([])
    }),
  )
})

describe("X19 · a view rebuilds from the log", () => {
  it.effect("every table in the migrated database has a primary key", () =>
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const names = (yield* db.all<{ name: string }>(
        sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
      )).map((row) => row.name)
      expect(names.length).toBeGreaterThan(10)
      const without = yield* Effect.filter(names, (name) =>
        db
          .all<{ pk: number }>(sql.raw(`PRAGMA table_info("${name}")`))
          .pipe(Effect.map((columns) => !columns.some((column) => column.pk > 0))),
      )
      // Virtual full-text tables carry their own rowid.
      expect(without.filter((name) => !name.includes("_fts"))).toEqual([])
    }),
  )

  it.effect("the open and settled blocks come back identical after the view is cleared and the log replayed", () =>
    Effect.gen(function* () {
      const sessionID = Session.ID.make("ses_sync_test")
      const db = (yield* Database.Service).db
      yield* db
        .insert(ProjectTable)
        .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
        .run()
      yield* db
        .insert(SessionTable)
        .values({
          id: sessionID,
          project_id: Project.ID.global,
          slug: "t",
          directory: "/project",
          title: "t",
          version: "t",
        })
        .run()
      const blocks = yield* SessionBlock.Service
      const bus = yield* Bus.Service
      const first = yield* blocks.open({
        sessionID,
        callID: "c1",
        tool: "slack.post",
        kind: "credential",
        summary: "Slack is not connected",
      })
      yield* blocks.open({ sessionID, callID: "c2", kind: "approval", summary: "Run the tests" })
      yield* blocks.resolve(first.id, "denied")
      const live = yield* blocks.list({ sessionID })
      expect(live).toHaveLength(2)
      expect(live.filter((block) => block.outcome === "denied")).toHaveLength(1)

      const log = (yield* Stream.runCollect(bus.log({ aggregateID: sessionID }))).filter(
        (item): item is Event.Payload & { durable: NonNullable<Event.Payload["durable"]> } =>
          !Bus.isSynced(item) && item.durable !== undefined,
      )
      yield* bus.remove(sessionID)
      yield* db.delete(SessionBlockTable).run()
      expect(yield* blocks.list({ sessionID })).toEqual([])
      yield* Effect.forEach(
        log,
        (item) =>
          bus.replay({
            id: item.id,
            type: Event.versionedType(item.type, item.durable.version),
            created: item.created,
            seq: item.durable.seq,
            aggregateID: item.durable.aggregateID,
            data: item.data as Record<string, unknown>,
          }),
        { discard: true },
      )

      expect(yield* blocks.list({ sessionID })).toEqual(live)
    }),
  )
})
