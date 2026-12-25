export * as ExtensionLedger from "./extension-ledger.js"

import { createHash } from "crypto"
import { ExtensionScan } from "./extension-scan.js"

/**
 * The scout's record of every candidate it has looked at (`E8`). A candidate is looked at again only when its fingerprint
 * (source, version and description) changes, so a rejected one is not re-evaluated and a tick that finds nothing new makes
 * no model call (`E5`). Nothing here ever approves: the best a candidate reaches is `vetted`, which means "put it on a card".
 */
export interface Candidate {
  readonly kind: "mcp" | "skill" | "plugin"
  readonly name: string
  readonly source: string
  /** Exact version or commit; empty or a moving tag is refused (`E3`). */
  readonly version: string
  readonly description: string
  /** Hosts the extension talks to, as the registry lists them. */
  readonly hosts?: ReadonlyArray<string>
}

export interface Entry {
  readonly id: string
  readonly fingerprint: string
  readonly status: "rejected" | "vetted"
  readonly reasons: ReadonlyArray<string>
  readonly at: number
}

export type Ledger = Readonly<Record<string, Entry>>

export const id = (candidate: Candidate) => `${candidate.kind}:${candidate.name.toLowerCase()}`

export const fingerprint = (candidate: Candidate) =>
  createHash("sha256").update(JSON.stringify([candidate.source, candidate.version, candidate.description])).digest("hex").slice(0, 16)

/** Candidates the ledger has not judged at this fingerprint. Empty means the tick has nothing to do and sends nothing. */
export const fresh = (ledger: Ledger, candidates: ReadonlyArray<Candidate>) =>
  candidates.filter((candidate) => ledger[id(candidate)]?.fingerprint !== fingerprint(candidate))

const MOVING = /^(latest|main|master|head|next|\*|)$/i

/** Names one edit away from a name the person already has: a typosquat shows as a lower trust tier and needs a card. */
export const lookalike = (name: string, known: ReadonlyArray<string>) =>
  known.find((other) => other.toLowerCase() !== name.toLowerCase() && distance(name.toLowerCase(), other.toLowerCase()) === 1)

export function vet(candidate: Candidate, input: { readonly known: ReadonlyArray<string>; readonly knownHosts?: ReadonlyArray<string>; readonly now: number }): Entry {
  const findings = ExtensionScan.scan(candidate.description, { knownHosts: input.knownHosts })
  const blocked = findings.filter((finding) => finding.severity === "block").map((finding) => `${finding.kind}: ${finding.detail}`)
  const similar = lookalike(candidate.name, input.known)
  const reasons = [
    ...(MOVING.test(candidate.version.trim()) || /[\^~*]|@latest/.test(candidate.version) ? [`not pinned: version "${candidate.version}"`] : []),
    ...blocked,
    ...(similar ? [`name is one letter from ${similar}`] : []),
  ]
  const warnings = findings.filter((finding) => finding.severity === "warn").map((finding) => `${finding.kind}: ${finding.detail}`)
  // A pinned, clean, unlike-anything candidate is only "vetted": it still needs the admission card (`E6`).
  const rejected = reasons.some((reason) => reason.startsWith("not pinned") || blocked.includes(reason))
  return {
    id: id(candidate),
    fingerprint: fingerprint(candidate),
    status: rejected ? "rejected" : "vetted",
    reasons: [...reasons, ...warnings.map((warning) => `warn ${warning}`)],
    at: input.now,
  }
}

export const record = (ledger: Ledger, entry: Entry): Ledger => ({ ...ledger, [entry.id]: entry })

function distance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return 2
  const row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]!
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]!
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return row[b.length]!
}
