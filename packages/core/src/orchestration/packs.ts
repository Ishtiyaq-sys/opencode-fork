export * as OrchestrationPacks from "./packs.js"

import path from "path"
import { Effect, Option, Schema } from "effect"
import { FSUtil } from "@opencode/util/fs-util"

/**
 * Domain packs (`H6.4`): one small JSON file per occupation family under `<data directory>/packs/`, holding what an expert in
 * that field would add to the generic prompt: working rules and the checks a result must pass. A pack is data, never code,
 * and is bounded, so a bad file cannot bloat or redirect a node.
 */

export const Pack = Schema.Struct({
  /** Matches node ids by prefix: `15-` is every computing occupation, `15-1252` one of them. */
  domain: Schema.String.check(Schema.isPattern(/^[0-9A-Za-z.-]{2,16}$/)),
  title: Schema.String.check(Schema.isMaxLength(80)),
  notes: Schema.Array(Schema.String.check(Schema.isMaxLength(300))).check(Schema.isMaxLength(12)),
  checks: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isMaxLength(200))).check(Schema.isMaxLength(8))),
  /** Tools a worker in this domain may not call, enforced as session permission denies (for example `webfetch`). */
  /** Skill ids a worker in this domain may load; every other skill is hidden and refused (skill isolation). */
  skills: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isMaxLength(80))).check(Schema.isMaxLength(8))),
  deny: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/))).check(Schema.isMaxLength(12))),
}).annotate({ identifier: "Orchestration.Pack" })
export type Pack = typeof Pack.Type

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Pack))

export const parse = (text: string) => Option.getOrUndefined(decode(text))

/** Every valid pack in the directory; an unreadable or invalid file is skipped, not fatal. */
export const load = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const dir = path.join(directory, "packs")
    if (!(yield* fs.isDir(dir).pipe(Effect.orElseSucceed(() => false)))) return [] as ReadonlyArray<Pack>
    const names = (yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => [] as string[]))).filter((name) => name.endsWith(".json")).toSorted()
    const packs = yield* Effect.forEach(names, (name) =>
      fs.readFileStringSafe(path.join(dir, name)).pipe(Effect.map((text) => (text === undefined ? undefined : parse(text)))),
    )
    return packs.flatMap((pack) => (pack ? [pack] : []))
  })

/** The most specific pack for a node: the longest matching domain prefix. */
export const forNode = (packs: ReadonlyArray<Pack>, nodeID: string): Pack | undefined =>
  packs.filter((pack) => nodeID.startsWith(pack.domain)).toSorted((a, b) => b.domain.length - a.domain.length)[0]
