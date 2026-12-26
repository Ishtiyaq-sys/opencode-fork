export * as ConfigRecordPlugin from "./config-record.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Event, type Entry } from "@opencode/schema/config"
import { Effect, Ref, Stream } from "effect"
import { Bus } from "../bus.js"
import { Config } from "../config.js"
import { HarnessVersions } from "../version/record.js"

type Kind = Extract<HarnessVersions.Kind, "mcp" | "plugin" | "flag" | "config">

/** The part of the merged config each version kind owns. Everything else counts as plain config. */
const split = (entries: ReadonlyArray<Entry>): Record<Kind, string> => {
  const infos = entries.flatMap((entry) => (entry.type === "document" ? [entry.info as Record<string, unknown>] : []))
  // A document without this part is left out: otherwise adding any config file would change every part ([{}] to [{},{}]).
  const part = (pick: (key: string) => boolean) =>
    JSON.stringify(
      infos.flatMap((info) => {
        const kept = Object.entries(info).filter(([key, value]) => pick(key) && value !== undefined)
        return kept.length > 0 ? [Object.fromEntries(kept)] : []
      }),
    )
  return {
    mcp: part((key) => key === "mcp"),
    plugin: part((key) => key === "plugins"),
    flag: part((key) => key === "experimental"),
    config: part((key) => !["mcp", "plugins", "experimental"].includes(key)),
  }
}

/**
 * `V4`: a change to config, an MCP server, a plugin or a flag gets a version record, one per kind that changed. Until the
 * owner captures `hv_0000` (`V3`) nothing is recorded, so the first config edit cannot become the factory baseline.
 */
export const Plugin = define({
  id: "opencode.config-record",
  effect: () =>
    Effect.gen(function* () {
      const bus = yield* Bus.Service
      const config = yield* Config.Service
      const versions = yield* HarnessVersions.Service
      const seen = yield* Ref.make(split(yield* config.entries()))
      yield* bus.subscribe(Event.Updated).pipe(
        Stream.runForEach(() =>
          Effect.gen(function* () {
            const next = split(yield* config.entries())
            const before = yield* Ref.getAndSet(seen, next)
            if ((yield* versions.history(1)).length === 0) return
            yield* Effect.forEach(
              (Object.keys(next) as Kind[]).filter((kind) => next[kind] !== before[kind]),
              (kind) =>
                versions.record({
                  kind,
                  what: kind === "config" ? "Config changed" : `${kind === "flag" ? "Flags" : kind === "mcp" ? "MCP servers" : "Plugins"} changed in config`,
                  why: "config.updated",
                  madeBy: "config",
                }),
              { discard: true },
            )
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )
    }),
})
