export * as Janitor from "./janitor.js"

import fs from "fs"
import path from "path"
import { Duration, Effect, Layer, Schedule } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import { OrchestrationHome } from "./orchestration/home.js"

/**
 * A directory the harness writes into without bound. `evict: false` stores are only measured: removing part of a
 * snapshot repository would corrupt it, so an oversize one raises an alarm and nothing else.
 */
export interface Store {
  readonly name: string
  readonly directory: string
  readonly quotaBytes: number
  readonly evict: boolean
  /** A file the store must keep whatever its age, such as evidence a clause still cites. */
  readonly pinned?: (entry: string) => boolean
}

export interface Report {
  readonly removed: ReadonlyArray<string>
  readonly alarms: ReadonlyArray<string>
}

const size = (entry: string): number => {
  const stat = fs.lstatSync(entry, { throwIfNoEntry: false })
  if (!stat) return 0
  if (!stat.isDirectory()) return stat.size
  return fs.readdirSync(entry).reduce((total, name) => total + size(path.join(entry, name)), 0)
}

/**
 * Brings one store under its quota by removing its oldest unpinned entries first. Never removes a pinned entry, and
 * says so when pinned data alone is over the quota, so a full store is visible instead of silently refusing writes.
 */
export const sweep = (store: Store): Report => {
  if (!fs.existsSync(store.directory)) return { removed: [], alarms: [] }
  const entries = fs
    .readdirSync(store.directory)
    .map((name) => path.join(store.directory, name))
    .map((entry) => ({ entry, bytes: size(entry), mtime: fs.lstatSync(entry).mtimeMs }))
    .sort((a, b) => a.mtime - b.mtime)
  let total = entries.reduce((sum, item) => sum + item.bytes, 0)
  if (total <= store.quotaBytes) return { removed: [], alarms: [] }
  if (!store.evict)
    return { removed: [], alarms: [`${store.name} is ${total} bytes, over its ${store.quotaBytes} byte limit`] }
  const removed: string[] = []
  for (const item of entries) {
    if (total <= store.quotaBytes) break
    if (store.pinned?.(item.entry)) continue
    fs.rmSync(item.entry, { recursive: true, force: true })
    removed.push(item.entry)
    total -= item.bytes
  }
  return {
    removed,
    alarms:
      total > store.quotaBytes
        ? [`${store.name} holds ${total} bytes of pinned data over its ${store.quotaBytes} byte limit`]
        : [],
  }
}

/** Keeps a log under `maxBytes` by shifting it to `file.1`, `file.2`, ... and dropping the oldest of `keep` copies. */
export const rotate = (file: string, maxBytes: number, keep: number) => {
  if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) <= maxBytes) return false
  fs.rmSync(`${file}.${keep}`, { force: true })
  for (let index = keep - 1; index >= 1; index--)
    if (fs.existsSync(`${file}.${index}`)) fs.renameSync(`${file}.${index}`, `${file}.${index + 1}`)
  fs.renameSync(file, `${file}.1`)
  return true
}

const GiB = 1024 ** 3
const MiB = 1024 ** 2

/** The stores the harness writes into. Names match the directories their owners create under the data directory. */
export const stores = (data: string): ReadonlyArray<Store> => [
  {
    name: "tool-output",
    directory: path.join(data, "tool-output"),
    quotaBytes: 2 * GiB,
    evict: true,
    // The pin markers themselves, and any output something cites, are never evicted (`CH-24`).
    pinned: (entry) => path.basename(entry) === ".pins" || fs.existsSync(path.join(path.dirname(entry), ".pins", path.basename(entry))),
  },
  { name: "snapshot", directory: path.join(data, "snapshot"), quotaBytes: 10 * GiB, evict: false },
]

const run = (data: string) =>
  Effect.gen(function* () {
    for (const store of stores(data)) {
      const report = sweep(store)
      if (report.removed.length > 0)
        yield* Effect.logInfo("janitor removed old entries", { store: store.name, count: report.removed.length })
      for (const alarm of report.alarms) yield* Effect.logWarning(alarm)
    }
    // The supervisor appends to its crash log forever.
    rotate(path.join(OrchestrationHome.dir(), "crash.log"), 5 * MiB, 3)
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("janitor sweep failed", { cause })))

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const global = yield* Global.Service
    yield* run(global.data).pipe(Effect.repeat(Schedule.spaced(Duration.hours(1))), Effect.forkScoped)
  }),
)

export const node = makeGlobalNode({ name: "janitor", layer, deps: [Global.node] })
