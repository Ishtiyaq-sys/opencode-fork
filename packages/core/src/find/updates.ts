export * as FindUpdates from "./updates.js"

import { Effect, Option, Schema } from "effect"
import type { FindAdapters } from "./adapters.js"
import { FindInstalled } from "./installed.js"

/**
 * `F9`: for each thing placed through `/find`, whether the place it came from has moved on. It only reports. Nothing is
 * pulled or replaced: a newer version goes through `prepare`, the scan and a card again, like a new install.
 */
export interface Report {
  readonly kind: "skill" | "mcp" | "plugin"
  readonly name: string
  readonly status: "current" | "newer" | "unknown"
  readonly detail: string
}

const Sha = Schema.Struct({ sha: Schema.String })
const NpmLatest = Schema.Struct({ version: Schema.String })
const decodeSha = Schema.decodeUnknownOption(Schema.fromJsonString(Sha))
const decodeNpm = Schema.decodeUnknownOption(Schema.fromJsonString(NpmLatest))
const GITHUB = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:\/|$)/

export const report = (input: { readonly fetcher: FindAdapters.Fetcher; readonly githubToken?: string }) =>
  Effect.forEach(FindInstalled.list(), (entry) => check(entry, input), { concurrency: 4 })

const check = (
  entry: FindInstalled.Entry,
  input: { readonly fetcher: FindAdapters.Fetcher; readonly githubToken?: string },
): Effect.Effect<Report> => {
  const unknown = (detail: string): Report => ({ kind: entry.kind, name: entry.name, status: "unknown", detail })
  const body = (url: string, headers?: Readonly<Record<string, string>>) =>
    input.fetcher(url, headers).pipe(
      Effect.map((response) => (response.status === 200 ? Option.some(response.body) : Option.none<string>())),
      Effect.orElseSucceed(() => Option.none<string>()),
    )
  const github = entry.source ? GITHUB.exec(entry.source.url) : null
  if (entry.kind === "skill" && github && entry.source?.commit !== undefined) {
    const pinned = entry.source.commit
    return body(`https://api.github.com/repos/${github[1]}/${github[2]}/commits/HEAD`, {
      accept: "application/vnd.github+json",
      ...(input.githubToken ? { authorization: `Bearer ${input.githubToken}` } : {}),
    }).pipe(
      Effect.map((text) => Option.flatMap(text, decodeSha)),
      Effect.map((latest) =>
        Option.isNone(latest)
          ? unknown("could not read the repository's latest commit")
          : latest.value.sha === pinned
            ? { kind: entry.kind, name: entry.name, status: "current" as const, detail: `at ${pinned.slice(0, 12)}` }
            : {
                kind: entry.kind,
                name: entry.name,
                status: "newer" as const,
                detail: `${pinned.slice(0, 12)} is behind ${latest.value.sha.slice(0, 12)}`,
              },
      ),
    )
  }
  const launched = entry.source?.config?.type === "local" ? npmPackage(entry.source.config.command) : undefined
  if (entry.kind === "mcp" && launched) {
    return body(`https://registry.npmjs.org/${encodeURIComponent(launched.name)}/latest`).pipe(
      Effect.map((text) => Option.flatMap(text, decodeNpm)),
      Effect.map((latest) =>
        Option.isNone(latest)
          ? unknown("could not read the npm registry")
          : latest.value.version === launched.version
            ? {
                kind: entry.kind,
                name: entry.name,
                status: "current" as const,
                detail: `${launched.name}@${launched.version}`,
              }
            : {
                kind: entry.kind,
                name: entry.name,
                status: "newer" as const,
                detail: `${launched.name}@${launched.version} is behind ${latest.value.version}`,
              },
      ),
    )
  }
  return Effect.succeed(unknown("this kind of source has no version to compare"))
}

/** `npx -y name@version` as `I3` writes it. A launcher that is not npx, or a package with no pinned version, has nothing to compare. */
export const npmPackage = (command: ReadonlyArray<string>) => {
  if (command[0] !== "npx") return undefined
  const spec = command.at(-1)
  const at = spec?.lastIndexOf("@") ?? -1
  return spec !== undefined && at > 0 ? { name: spec.slice(0, at), version: spec.slice(at + 1) } : undefined
}
