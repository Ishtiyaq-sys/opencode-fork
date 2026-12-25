export * as OrchestrationPreflight from "./preflight.js"

import { Schema } from "effect"

/**
 * The contract's problems that are knowable before any worker is spent. The checks that need the repository (do the named files
 * exist, can each check start) run in `OrchestrationRun`; this file holds the parts that only read text.
 */

const CHANGE_VERB =
  /\b(fix|add|implement|create|write|update|change|refactor|rename|delete|remove|build|migrate|replace|move|edit|rewrite|patch|generate|install|modify|introduce|extract|port|convert)\b/i
const READ_ONLY =
  /\bread-only\b|\b(?:do not|don't|never)\s+(?:change|edit|modify|write)\b|\bwithout\s+(?:changing|editing|modifying|writing)\b|\b(?:only|just)\s+(?:report|review|analy[sz]e|investigate|explain|list|summari[sz]e|audit|inspect)\b/i

// Orchestration also runs work that touches no repository (a plumbing job, a legal brief), so a verb alone is not enough.
const CODE_SUBJECT =
  /\b(code|files?|functions?|methods?|class(?:es)?|modules?|components?|tests?|bugs?|repo(?:sitory)?|scripts?|packages?|endpoints?|api|config(?:uration)?|schema|handlers?|plugins?|source|typecheck|lint|build)\b|\b[\w-]+\.(?:ts|tsx|js|jsx|json|py|rs|go|md|css|html|sh|sql)\b/i

/** shortcut: a code change is recognised by a change verb in the first ten words plus a code noun anywhere; upgrade when a mission carries an explicit kind. */
export const wantsChange = (mission: string) =>
  CHANGE_VERB.test(mission.trim().split(/\s+/).slice(0, 10).join(" ")) && CODE_SUBJECT.test(mission) && !READ_ONLY.test(mission)

/** Repository paths a text names: a directory and a file name with an extension, not a URL, an absolute path or one that leaves the repository. */
export const namedPaths = (texts: ReadonlyArray<string>) => [
  ...new Set(
    texts
      .flatMap((text) => text.match(/(?<![\w:/.~@<>$-])(?:\.\/)?[\w.-]+(?:\/[\w.-]+)+\.[A-Za-z]\w{0,5}(?![\w/])/g) ?? [])
      .map((item) => item.replace(/^\.\//, ""))
      .filter((item) => !item.startsWith("..")),
  ),
]

/** Exit 126 (not executable, or refused by the Keel gate) and 127 (not found) mean the command cannot run at all; any other code is the check's own answer. */
export const unrunnable = (exitCode: number) => exitCode === 126 || exitCode === 127

export const message = (problems: ReadonlyArray<string>) =>
  `Contract preflight failed; no worker was started. Fix the contract and call again:\n${problems.map((item) => `- ${item}`).join("\n")}`

/** A package.json's `scripts` as one comparable string, or undefined when the text is not a package manifest. */
export const scriptsOf = (text: string) => {
  const manifest = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)) })))(text)
  return manifest._tag === "Some" ? JSON.stringify(Object.entries(manifest.value.scripts ?? {}).toSorted(([a], [b]) => a.localeCompare(b))) : undefined
}

/** Whether a file is a test or spec file by path. */
export const isTestFile = (file: string) => /(^|\/)(tests?|__tests__)\/|\.(test|spec)\./.test(file)

/**
 * `K4`: the Keel check that fits a file by its type, for output no test can judge. Code has no entry here: the contract's own
 * commands judge it. `prose_style` is the one-argument prose check; `prose` compares a draft with a source and needs two files.
 */
export const keelCheckFor = (file: string) => {
  const extension = /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase()
  if (extension === "pdf" || extension === "docx") return "doc"
  if (extension === "md" || extension === "mdx" || extension === "txt" || extension === "rst") return "prose_style"
  if (extension === "html" || extension === "htm") return "web"
  if (extension === "xlsx") return "xlsx"
  if (extension === "json") return "json"
  return undefined
}
