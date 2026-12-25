export * as FindSafety from "./safety.js"

import { Effect, Option, Schema } from "effect"
import type { FindAdapters } from "./adapters.js"

/**
 * `F11`: what to look at before an install card is shown, besides the text itself (`ExtensionScan` reads that). These are
 * facts about where the thing comes from, taken from the listing and, for an npm package, from the registry's own record of
 * the exact version that would run. A flag never approves anything, and a failed check is itself a flag: a card is never
 * "clean" because a lookup did not answer.
 */
export interface Flag {
  /** `block` cannot be placed; `warn` is shown and the card is no longer pre-selected. */
  readonly severity: "block" | "warn"
  readonly kind: "archived" | "stale" | "unpinned" | "no-license" | "in-process" | "install-script" | "not-runnable" | "deprecated" | "unchecked"
  readonly detail: string
}

const STALE_DAYS = 730
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall"] as const

const NpmVersion = Schema.Struct({
  deprecated: Schema.optional(Schema.String),
  scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  bin: Schema.optional(Schema.Unknown),
})
const decodeNpmVersion = Schema.decodeUnknownOption(Schema.fromJsonString(NpmVersion))

export const check = (
  candidate: FindAdapters.Candidate,
  input: { readonly fetcher: FindAdapters.Fetcher; readonly now: number },
) =>
  Effect.gen(function* () {
    const pkg = candidate.mcp?.package
    const stale =
      candidate.lastPush === undefined
        ? undefined
        : Math.floor((input.now - Date.parse(candidate.lastPush)) / 86_400_000)
    const listing: ReadonlyArray<Flag> = [
      ...(candidate.archived
        ? [{ severity: "warn", kind: "archived", detail: "the listing says it is archived or deprecated" } as const]
        : []),
      ...(stale !== undefined && stale > STALE_DAYS
        ? [{ severity: "warn", kind: "stale", detail: `no push for ${stale} days` } as const]
        : []),
      ...(candidate.source === "github" && candidate.license === undefined
        ? [{ severity: "warn", kind: "no-license", detail: "the repository states no license" } as const]
        : []),
      ...(candidate.source === "npm" && candidate.kind === "mcp"
        ? [{ severity: "warn", kind: "unchecked", detail: "npm does not say which keys or settings this server needs; its page does" } as const]
        : []),
      // `npx pkg` with no version runs whatever is newest on the day, so a later release changes what runs.
      ...(pkg !== undefined && pkg.version === undefined
        ? [
            {
              severity: "block",
              kind: "unpinned",
              detail: `${pkg.identifier} has no version, so what runs would change with each release`,
            } as const,
          ]
        : []),
    ]
    if (pkg?.type !== "npm" || pkg.version === undefined) return listing
    const url = `https://registry.npmjs.org/${encodeURIComponent(pkg.identifier)}/${encodeURIComponent(pkg.version)}`
    const record = yield* input.fetcher(url).pipe(
      Effect.map((response) => (response.status === 200 ? decodeNpmVersion(response.body) : Option.none())),
      Effect.orElseSucceed(() => Option.none<typeof NpmVersion.Type>()),
    )
    if (Option.isNone(record))
      return [
        ...listing,
        {
          severity: "warn",
          kind: "unchecked",
          detail: `the npm record of ${pkg.identifier}@${pkg.version} could not be read`,
        } as const,
      ]
    const scripts = INSTALL_SCRIPTS.flatMap((name) =>
      record.value.scripts?.[name] === undefined ? [] : [`${name}: ${record.value.scripts[name]!.slice(0, 80)}`],
    )
    return [
      ...listing,
      ...(record.value.deprecated === undefined
        ? []
        : [{ severity: "warn", kind: "deprecated", detail: record.value.deprecated.slice(0, 120) } as const]),
      ...(candidate.kind === "mcp" && record.value.bin === undefined
        ? [{ severity: "block", kind: "not-runnable", detail: `${pkg.identifier} ships no command, so it cannot be started as a server` } as const]
        : []),
      ...(scripts.length === 0
        ? []
        : [
            {
              severity: "warn",
              kind: "install-script",
              detail: `runs code when installed (${scripts.join("; ")})`,
            } as const,
          ]),
    ]
  })
