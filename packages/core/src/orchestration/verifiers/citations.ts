export * as CitationVerifier from "./citations.js"

import path from "path"
import { Effect } from "effect"
import { OrchestrationCitation } from "../citation.js"
import type { Verifiers } from "./index.js"

const SOURCES = /^\s*(?:#{1,6}\s*|\*\*)?(?:references|sources|bibliography|works cited|citations)\b.*$/im
const MAX_LISTED = 5
const MAX_EXCERPTS = 20

/** Prose without code, where `list[0]` is not a citation. */
const prose = (text: string) => text.replace(/```[\s\S]*?(?:```|$)/g, "").replace(/`[^`\n]*`/g, "")

/** The `[n]` citations of a report and which of them its source list lacks; undefined when the text has no source list. */
export const numbered = (text: string) => {
  const clean = prose(text)
  const start = SOURCES.exec(clean)
  if (!start) return undefined
  const listed = new Set(
    [...clean.slice(start.index).matchAll(/^\s*(?:[-*]\s*)?(?:\[(\d{1,3})\]|(\d{1,3})[.)])/gm)].map((match) => match[1] ?? match[2]!),
  )
  const used = [
    ...new Set([...clean.slice(0, start.index).matchAll(/\[(\d{1,3}(?:\s*[,–-]\s*\d{1,3})*)\](?!\()/g)].flatMap((match) => match[1]!.split(/\s*[,–-]\s*/))),
  ]
  return { used, missing: used.filter((id) => !listed.has(id)) }
}

/**
 * Citations in a report: every `[n]` is in its source list and every cited `path:line` exists. Whether a source supports its claim
 * needs a reader, so the cited lines are handed to the `claims` verifier, which runs when `cited` is true.
 */
export const verify = (file: string, label: string, directory: string): Effect.Effect<Verifiers.Report & { readonly cited: boolean }> =>
  Effect.promise(async () => {
    const text = await Bun.file(file).text()
    const report = numbered(text)
    const cites = prose(text)
      .split("\n")
      .flatMap((line) => OrchestrationCitation.cites(line).map((cite) => ({ ...cite, claim: line.trim().slice(0, 300) })))
    const checked = await Promise.all(
      cites.map(async (cite) => {
        const target = path.resolve(directory, cite.file)
        if (path.relative(directory, target).startsWith("..")) return {}
        // A name with no folder that is not a file here ("example.com:8080") is not a citation.
        if (!(await Bun.file(target).exists())) return cite.file.includes("/") ? { broken: `${cite.file}:${cite.line} (no such file)` } : {}
        const source = (await Bun.file(target).text()).split("\n")
        if (cite.line > source.length) return { broken: `${cite.file}:${cite.line} (the file has ${source.length} lines)` }
        return { excerpt: `claim "${cite.claim}" cites ${cite.file}:${cite.line}, which says: ${source[cite.line - 1]?.trim().slice(0, 300) ?? ""}` }
      }),
    )
    const broken = checked.flatMap((item) => (item.broken ? [item.broken] : []))
    const excerpts = checked.flatMap((item) => (item.excerpt ? [item.excerpt] : []))
    return {
      failed: [
        ...(report && report.missing.length > 0 ? [`${label} cites ${report.missing.map((id) => `[${id}]`).join(", ")}, which its source list does not have`] : []),
        ...(broken.length > 0 ? [`${label} cites places that do not exist: ${broken.slice(0, MAX_LISTED).join(", ")}`] : []),
      ],
      notes: excerpts.slice(0, MAX_EXCERPTS).map((line) => `${label}: ${line}`),
      cited: (report?.used.length ?? 0) > 0 || excerpts.length > 0,
    }
  })
