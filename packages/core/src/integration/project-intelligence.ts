export * as ProjectIntelligence from "./project-intelligence.js"

import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import type { Intelligence } from "@opencode/schema/intelligence"
import { Context, Duration, Effect, Layer, Option, Schema } from "effect"
import { Flag } from "../flag.js"
import { Instructions } from "../instructions/index.js"
import { Location } from "../location.js"
import { ProjectDetect } from "./project-detect.js"

/**
 * Item `2.1`: the location's project profile. Scans run off the request path: `peek` answers from memory or the profile
 * saved by an earlier session and starts a background rescan when the answer is stale, so a simple request is never
 * held up. A rescan is incremental (only changed manifests are read again). The last profile is saved under the data
 * directory, keyed by the project's real path, so a reopened project is recognised and its drift since then is known.
 */

export interface Interface {
  /** The newest profile without waiting; starts a background rescan when it is stale or missing. */
  readonly peek: () => Effect.Effect<Intelligence.ProjectProfile | undefined>
  /** A fresh profile (waits for a scan when the cached one is stale, or always with `refresh`). */
  readonly profile: (options?: { readonly refresh?: boolean }) => Effect.Effect<Intelligence.ProjectProfile | undefined>
  /** The `core/workspace` prompt entry: the profile summary, once a scan has finished. */
  readonly instructions: () => Effect.Effect<Instructions.List>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ProjectIntelligence") {}

const FRESH_MS = 60_000
/** How long a prompt waits for a first scan before going without the workspace entry this turn. */
const PROMPT_WAIT = Duration.millis(250)

export const view = (profile: ProjectDetect.Profile, previous: ProjectDetect.Profile | undefined): Intelligence.ProjectProfile => ({
  root: profile.root,
  fingerprint: profile.fingerprint,
  scannedAt: profile.scannedAt,
  findings: profile.findings,
  projects: profile.projects,
  monorepo: profile.monorepo,
  workloads: profile.workloads,
  recommendations: profile.recommendations,
  requirements: profile.requirements,
  extensions: profile.extensions,
  warnings: profile.warnings,
  stats: profile.stats,
  known: previous !== undefined,
  ...(previous ? { drift: ProjectDetect.drift(previous, profile) } : {}),
  summary: ProjectDetect.summary(profile),
})

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const location = yield* Location.Service
    const global = yield* Global.Service
    const flags = yield* Flag.Service
    const dir = path.join(global.data, "project-intel")
    const file = path.join(dir, `${createHash("sha256").update(location.directory).digest("hex").slice(0, 24)}.json`)

    let saved: ProjectDetect.Profile | undefined
    let loaded = false
    let current: { raw: ProjectDetect.Profile; view: Intelligence.ProjectProfile } | undefined
    let inflight: Promise<Intelligence.ProjectProfile | undefined> | undefined

    const loadSaved = async () => {
      if (loaded) return saved
      loaded = true
      saved = await Bun.file(file)
        .json()
        .then((data: ProjectDetect.Profile) => (data && data.root && data.parsed ? data : undefined))
        .catch(() => undefined)
      return saved
    }

    const run = () => {
      if (inflight) return inflight
      inflight = (async () => {
        const previous = await loadSaved()
        const raw = await ProjectDetect.scan(location.directory, { previous: current?.raw ?? previous })
        // Drift is always against the profile the last session left, so it reads "since you were last here".
        current = { raw, view: view(raw, previous) }
        await fs.mkdir(dir, { recursive: true })
        await Bun.write(file, JSON.stringify(raw))
        return current.view
      })()
        .catch(() => current?.view)
        .finally(() => {
          inflight = undefined
        })
      return inflight
    }

    const stale = () => !current || Date.now() - current.raw.scannedAt > FRESH_MS

    const peek: Interface["peek"] = () =>
      Effect.promise(async () => {
        if (stale()) void run()
        if (current) return current.view
        const previous = await loadSaved()
        return previous ? view(previous, undefined) : undefined
      })

    const profile: Interface["profile"] = (options) =>
      Effect.promise(() => (options?.refresh || stale() ? run() : Promise.resolve(current?.view)))

    const Summary = Schema.Struct({ summary: Schema.String })
    return Service.of({
      peek,
      profile,
      instructions: () =>
        Effect.succeed(
          Instructions.make({
            key: Instructions.Key.make("core/workspace"),
            codec: Schema.toCodecJson(Summary),
            read: Effect.gen(function* () {
              if (!(yield* flags.enabled("workspace_intel"))) return Instructions.removed
              const found = Option.getOrUndefined(yield* profile().pipe(Effect.timeoutOption(PROMPT_WAIT))) ?? (yield* peek())
              if (!found?.summary) return Instructions.removed
              return { summary: found.summary }
            }),
            render: {
              initial: (value) => format(value.summary),
              changed: (_previous, value) => ["The workspace scan changed:", format(value.summary)].join("\n"),
              removed: () => "No workspace scan is available.",
            },
          }),
        ),
    })
  }),
)

const format = (summary: string) =>
  ["<workspace>", "A local scan of the project's manifests found (file evidence only; confirm before relying on it):", summary, "</workspace>"].join("\n")

export const node = makeLocationNode({ service: Service, layer, deps: [Location.node, Global.node, Flag.node] })
