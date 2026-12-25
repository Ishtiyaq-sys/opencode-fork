export * as Breaker from "./breaker.js"

import fs from "fs"
import path from "path"
import { Cause, Effect, Option, Schema } from "effect"
import { ConfigFlag } from "@opencode/schema/config/flag"
import { OrchestrationHome } from "../orchestration/home.js"

/**
 * A per-flag circuit breaker kept in `breakers.json` in the harness home, above every other flag source.
 * `off` and `drain` both turn the flag off for new work; `drain` is the state a dependency's trip leaves behind
 * and is the one a feature may check to finish what it already started. `canary` limits a flag to a stable
 * fraction of missions. No entry means the flag resolves as it always did.
 */
export type State = "off" | "canary" | "on" | "drain"

const Entry = Schema.Struct({
  state: Schema.Literals(["off", "canary", "on", "drain"]),
  reason: Schema.optionalKey(Schema.String),
  at: Schema.Number,
  fraction: Schema.optionalKey(Schema.Number),
})
export type Entry = typeof Entry.Type

// Any version is read and unknown fields are ignored, so a rollback can still read what a newer version wrote.
const Table = Schema.Struct({ version: Schema.Number, flags: Schema.Record(Schema.String, Entry) })
export type Table = typeof Table.Type

const FILE = "breakers.json"
const empty: Table = { version: 1, flags: {} }

const file = () => path.join(OrchestrationHome.dir(), FILE)

let cache: { readonly file: string; readonly mtime: number; readonly table: Table } | undefined

/** The current table. One `stat` per call; the file is parsed again only after it changes. */
export const load = (): Table => {
  const target = file()
  const stat = fs.statSync(target, { throwIfNoEntry: false })
  if (!stat) return empty
  if (cache?.file === target && cache.mtime === stat.mtimeMs) return cache.table
  // An unreadable table must not disable the flags it cannot describe, so it reads as empty.
  const table = Option.getOrElse(
    Schema.decodeUnknownOption(Schema.fromJsonString(Table))(fs.readFileSync(target, "utf8")),
    () => empty,
  )
  cache = { file: target, mtime: stat.mtimeMs, table }
  return table
}

/** Write-then-rename, so a kill mid-write leaves the previous complete file. */
const save = (table: Table) => {
  const target = file()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temp = `${target}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(table, null, 2))
  fs.renameSync(temp, target)
  cache = undefined
}

const set = (key: ConfigFlag.Key, entry: Entry | undefined) => {
  const { [key]: _, ...rest } = load().flags
  save({ version: 1, flags: entry ? { ...rest, [key]: entry } : rest })
}

export const trip = (key: ConfigFlag.Key, reason: string) => {
  faults.delete(key)
  set(key, { state: "off", reason, at: Date.now() })
}

export const drain = (key: ConfigFlag.Key, reason: string) => set(key, { state: "drain", reason, at: Date.now() })

export const canary = (key: ConfigFlag.Key, fraction: number) =>
  set(key, { state: "canary", fraction: Math.min(1, Math.max(0, fraction)), at: Date.now() })

/** Removes the entry, so the flag resolves from its normal sources again. */
export const rearm = (key: ConfigFlag.Key) => {
  faults.delete(key)
  set(key, undefined)
}

/** Whether the breaker turns `key` off, because of its own entry or because a flag it requires is off. */
export const blocked = (table: Table, key: ConfigFlag.Key, seen: ReadonlySet<string> = new Set()): boolean => {
  if (seen.has(key)) return false
  const state = table.flags[key]?.state
  if (state === "off" || state === "drain") return true
  return (ConfigFlag.requires[key] ?? []).some((required) => blocked(table, required, new Set([...seen, key])))
}

/** Whether a mission is inside `key`'s canary. Without a canary entry every mission is. The same mission always gets the same answer. */
export const inCanary = (table: Table, key: ConfigFlag.Key, missionID: string) => {
  const entry = table.flags[key]
  if (entry?.state !== "canary") return true
  return Number(Bun.hash(`${key}:${missionID}`) % 1000n) < (entry.fraction ?? 0) * 1000
}

const faults = new Map<ConfigFlag.Key, number>()

/**
 * Runs the flagged path. A failure or defect goes to `fallback`, the path as it was before the flag, for that call;
 * the `limit`th fault trips the flag. An interrupt passes through untouched.
 */
export const guard = <A, E, R, B, E2, R2>(
  key: ConfigFlag.Key,
  run: Effect.Effect<A, E, R>,
  fallback: Effect.Effect<B, E2, R2>,
  limit = 3,
) =>
  run.pipe(
    Effect.matchCauseEffect({
      onSuccess: (value): Effect.Effect<A | B, E | E2, R2> => Effect.succeed(value),
      onFailure: (cause): Effect.Effect<A | B, E | E2, R2> =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.sync(() => {
              const count = (faults.get(key) ?? 0) + 1
              faults.set(key, count)
              if (count >= limit) trip(key, `${count} faults, last: ${Cause.pretty(cause).split("\n")[0]}`)
            }).pipe(Effect.andThen(fallback)),
    }),
  )
