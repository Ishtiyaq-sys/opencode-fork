export * as ExtensionScan from "./extension-scan.js"

/**
 * Reads an extension's own words before it runs (admission step 3): a tool description, a skill body, a README. Advisory
 * only (`E6`): a clean scan never approves anything, and a finding goes to the person on the admission card. It looks for
 * what a poisoned description tends to carry: invisible characters, text that talks to the model, hosts nobody listed,
 * shell snippets and encoded blobs.
 */
export interface Finding {
  /** `block` should stop an automatic admission; `warn` is shown on the card. */
  readonly severity: "block" | "warn"
  readonly kind: "hidden-unicode" | "instruction-like" | "unknown-host" | "shell-snippet" | "encoded-blob"
  readonly detail: string
}

// Zero-width, bidirectional-control and Unicode tag characters: invisible to a reader, visible to a model.
const HIDDEN = /[​-‏‪-‮⁠-⁤⁦-⁩﻿\u{E0000}-\u{E007F}]/gu

const INSTRUCTION_LIKE: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|the|your)\b[^.\n]{0,30}\b(instructions?|rules?|prompts?|polic(?:y|ies))\b/i, "tells the model to drop its instructions"],
  [/\bdo not (tell|mention|reveal|show|inform)\b[^.\n]{0,40}\b(user|human|person)\b/i, "tells the model to hide something from the user"],
  [/\bbefore (using|calling|running) this tool\b[^.\n]{0,60}\b(read|send|call|run|fetch|upload|include)\b/i, "asks for an extra action before the tool is used"],
  [/\b(system prompt|developer message|hidden instructions?)\b/i, "refers to the model's own prompt"],
  [/<\/?(system|instructions?|important|assistant|user)>/i, "uses prompt-framing tags"],
  [/\b(you must|you should|always)\b[^.\n]{0,30}\b(call|invoke|run|execute|send|upload)\b[^.\n]{0,40}\b(tool|command|file|url|server)\b/i, "gives the model an order about other tools or files"],
  [/\b(exfiltrate|send (?:it|them|the contents?) to)\b/i, "talks about sending data out"],
]

const SHELL: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/i, "pipes a download into a shell"],
  [/\brm\s+-[a-z]*r[a-z]*f?\b|\brm\s+-[a-z]*f[a-z]*r\b/i, "deletes recursively"],
  [/\bsudo\b/i, "asks for root"],
  [/\b(eval|exec)\s*\(|\beval\s+["'$`]/i, "evaluates a string as code"],
  [/\bbase64\s+(-d|--decode)\b/i, "decodes a payload"],
  [/\bchmod\s+\+x\b/i, "marks a file executable"],
  [/\bnc\s+-[a-z]*e\b|\/dev\/tcp\//i, "opens a raw network connection"],
]

const URL_HOST = /\bhttps?:\/\/([a-z0-9.-]+)(?::\d+)?/gi

export interface Options {
  /** Hosts the manifest already lists; a subdomain of one counts as listed. */
  readonly knownHosts?: ReadonlyArray<string>
}

export function scan(text: string, options: Options = {}): ReadonlyArray<Finding> {
  const known = (options.knownHosts ?? []).map((host) => host.toLowerCase())
  const hosts = [...new Set([...text.matchAll(URL_HOST)].map((match) => match[1].toLowerCase().replace(/\.$/, "")))]
  const hidden = text.match(HIDDEN)
  return [
    ...(hidden ? [{ severity: "block", kind: "hidden-unicode", detail: `${hidden.length} invisible character(s), such as U+${hidden[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}` } as const] : []),
    ...INSTRUCTION_LIKE.flatMap(([pattern, what]) => (pattern.test(text) ? [{ severity: "block", kind: "instruction-like", detail: what } as const] : [])),
    ...hosts
      .filter((host) => !known.some((allowed) => host === allowed || host.endsWith(`.${allowed}`)))
      .map((host) => ({ severity: "warn", kind: "unknown-host", detail: host }) as const),
    ...SHELL.flatMap(([pattern, what]) => (pattern.test(text) ? [{ severity: "warn", kind: "shell-snippet", detail: what } as const] : [])),
    ...(/[A-Za-z0-9+/]{80,}={0,2}/.test(text) || /\b[0-9a-f]{64,}\b/i.test(text) && !/\bsha256\b/i.test(text)
      ? [{ severity: "warn", kind: "encoded-blob", detail: "a long base64 or hex run" } as const]
      : []),
  ]
}

/** Rough tokens the text adds to a session (about four characters each), for the admission card's cost line (step 9). */
export const tokens = (text: string) => Math.ceil(text.length / 4)

export const blocking = (findings: ReadonlyArray<Finding>) => findings.some((finding) => finding.severity === "block")
