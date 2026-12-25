export * as WorkloadPacks from "./workload-packs.js"

import path from "path"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { SkillPool } from "./skill-pool/pool.js"

/**
 * `I13`: a workload pack bundles what one kind of work needs: the skills to have active and the MCP servers to have configured.
 * One small JSON file each under `<data directory>/workload-packs/`. A pack is data. Applying one only turns on skills the pool
 * already holds (a library version becomes active); it never installs anything, never lifts a draft out of review, and names what
 * is missing so the person can find and admit it through `/find`. These are not the domain packs of `H6.4`, which shape a node's prompt.
 */

export const Pack = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,63}$/)),
  description: Schema.String,
  skills: Schema.Array(Schema.String),
  /** Servers the pack expects; informational, since a server is added only through an admit card. */
  mcp: Schema.Array(Schema.String).pipe(Schema.optionalKey),
  /** `2.5D`: the pack's own version, so an update is visible. */
  version: Schema.String.pipe(Schema.optionalKey),
  /** Project workloads the pack fits (software, finance, research, design, operations); a scan finding one suggests it. */
  workloads: Schema.Array(Schema.String).pipe(Schema.optionalKey),
  /** Capability ids the pack needs beyond its skills, such as `pandoc` or `app:github`; checked against the registry. */
  requires: Schema.Array(Schema.String).pipe(Schema.optionalKey),
}).annotate({ identifier: "WorkloadPack" })
export type Pack = typeof Pack.Type

export type SkillStanding = "active" | "library" | "draft" | "disabled" | "missing"

export interface Listed {
  readonly name: string
  readonly description: string
  readonly skills: ReadonlyArray<{ readonly name: string; readonly standing: SkillStanding }>
  readonly mcp: ReadonlyArray<string>
  /** Every skill is already active. */
  readonly ready: boolean
  readonly version?: string
  readonly workloads: ReadonlyArray<string>
  readonly requires: ReadonlyArray<string>
}

export interface Applied {
  readonly name: string
  readonly activated: ReadonlyArray<string>
  readonly alreadyActive: ReadonlyArray<string>
  /** In the pool, but a draft or disabled: a person lifts those, a pack does not. */
  readonly held: ReadonlyArray<string>
  /** Not in the pool at all. */
  readonly missing: ReadonlyArray<string>
}

export interface Interface {
  readonly list: () => Effect.Effect<ReadonlyArray<Listed>>
  /** Undefined when no pack has this name. */
  readonly apply: (name: string) => Effect.Effect<Applied | undefined>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/WorkloadPacks") {}

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Pack))

/** Every valid pack file; an unreadable or invalid one is skipped, not fatal. */
export const load = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const dir = path.join(directory, "workload-packs")
    const names = (yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => [] as string[]))).filter((name) => name.endsWith(".json")).toSorted()
    const packs = yield* Effect.forEach(names, (name) =>
      fs.readFileStringSafe(path.join(dir, name)).pipe(Effect.orElseSucceed(() => undefined), Effect.map((text) => (text === undefined ? undefined : Option.getOrUndefined(decode(text))))),
    )
    return packs.flatMap((pack) => (pack ? [pack] : []))
  })

/** `2.5D`: packs that ship with the harness, one per workload the project scan detects. A user file of the same name wins. */
export const BUILTIN: ReadonlyArray<Pack> = [
  { name: "engineering", description: "Software: tests first, reviews, architecture.", version: "1.0.0", workloads: ["software"], skills: ["test-driven-development", "github-pr-review", "codebase-architecture"], requires: ["app:github"] },
  { name: "documents", description: "Word, PDF and slide documents.", version: "1.0.0", workloads: ["documents", "business"], skills: ["docx", "pdf", "pptx"], requires: ["pandoc", "typst"] },
  { name: "finance", description: "Spreadsheets, models and charts.", version: "1.0.0", workloads: ["finance"], skills: ["xlsx", "data-visualization"], requires: ["openpyxl"] },
  { name: "research", description: "Sources, citations and PDF reports.", version: "1.0.0", workloads: ["research"], skills: ["mp-research", "pdf"], requires: ["typst", "poppler"] },
  { name: "design", description: "Interfaces, design systems and visual review.", version: "1.0.0", workloads: ["design"], skills: ["frontend-design", "design-system", "ui-design"] },
  { name: "data", description: "Notebooks, datasets and charts.", version: "1.0.0", workloads: ["data-science"], skills: ["jupyter", "data-visualization"] },
  { name: "media", description: "Video, audio and captions.", version: "1.0.0", workloads: ["media"], skills: ["creator-edit", "creator-captions"], requires: ["ffmpeg", "whisper"] },
]

/** The user's packs, then each built-in they have not replaced. */
export const withBuiltins = (own: ReadonlyArray<Pack>): ReadonlyArray<Pack> => [...own, ...BUILTIN.filter((b) => !own.some((o) => o.name === b.name))]

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const pool = yield* SkillPool.Service
    const global = yield* Global.Service
    const fsutil = yield* FSUtil.Service
    const packs = load(global.data).pipe(Effect.map(withBuiltins), Effect.provideService(FSUtil.Service, fsutil))
    const standing = (rows: ReadonlyArray<SkillPool.Entry>): SkillStanding =>
      rows.some((row) => row.state === "active") ? "active" : rows.some((row) => row.state === "library") ? "library" : rows.some((row) => row.state === "draft") ? "draft" : rows.length > 0 ? "disabled" : "missing"

    const service: Interface = {
      list: () =>
        Effect.gen(function* () {
          const rows = Map.groupBy(yield* pool.list(), (row) => row.name)
          return (yield* packs).map((pack): Listed => {
            const skills = pack.skills.map((name) => ({ name, standing: standing(rows.get(name) ?? []) }))
            return {
              name: pack.name,
              description: pack.description,
              skills,
              mcp: pack.mcp ?? [],
              ready: skills.every((skill) => skill.standing === "active"),
              ...(pack.version ? { version: pack.version } : {}),
              workloads: pack.workloads ?? [],
              requires: pack.requires ?? [],
            }
          })
        }),
      apply: (name) =>
        Effect.gen(function* () {
          const pack = (yield* packs).find((item) => item.name === name)
          if (!pack) return undefined
          const rows = Map.groupBy(yield* pool.list(), (row) => row.name)
          const result = { activated: [] as string[], alreadyActive: [] as string[], held: [] as string[], missing: [] as string[] }
          for (const skill of pack.skills) {
            const versions = rows.get(skill) ?? []
            const kind = standing(versions)
            if (kind === "active") result.alreadyActive.push(skill)
            else if (kind === "library") {
              // The chosen version if there is one, else the newest.
              const pick = versions.filter((row) => row.state === "library").toSorted((a, b) => Number(b.chosen) - Number(a.chosen) || b.imported_at - a.imported_at)[0]!
              if (yield* pool.setState(skill, pick.hash, "active")) result.activated.push(skill)
            } else if (kind === "missing") result.missing.push(skill)
            else result.held.push(skill)
          }
          return { name: pack.name, ...result }
        }),
    }
    return Service.of(service)
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [SkillPool.node, FSUtil.node, Global.node] })

export interface Assessed {
  readonly name: string
  readonly version?: string
  readonly ready: boolean
  /** The project scan found a workload this pack fits. */
  readonly detected?: { readonly workload: string; readonly reason: string }
  readonly requires: ReadonlyArray<{ readonly id: string; readonly usable: boolean; readonly reason?: string }>
}

/** `2.5D`: each pack against the project's workloads and the capability registry. `app:github` matches any GitHub account. */
export function assess(
  packs: ReadonlyArray<Listed>,
  workloads: ReadonlyArray<{ readonly id: string; readonly evidence: ReadonlyArray<string> }>,
  capabilities: ReadonlyArray<{ readonly id: string; readonly usable: boolean; readonly reason?: string }>,
): Assessed[] {
  return packs.map((pack) => {
    const hit = workloads.find((w) => pack.workloads.includes(w.id))
    return {
      name: pack.name,
      ...(pack.version ? { version: pack.version } : {}),
      ready: pack.ready,
      ...(hit ? { detected: { workload: hit.id, reason: hit.evidence.slice(0, 2).join("; ") } } : {}),
      requires: pack.requires.map((id) => {
        const matches = capabilities.filter((c) => c.id === id || c.id.startsWith(`${id}:`))
        const ok = matches.find((c) => c.usable)
        return ok ? { id, usable: true } : { id, usable: false, reason: matches[0]?.reason ?? "not in the capability registry" }
      }),
    }
  })
}
