export * as EvolutionFingerprint from "./fingerprint.js"

import { createHash } from "crypto"

/**
 * Failure fingerprints (`H1.3.4`, Pillar 5). Two descriptions of the same trouble must hash alike, so numbers, paths, hashes
 * and quoted values are stripped before hashing: "Timeout after 31s on /tmp/x1" and "timeout after 12s on /tmp/y9" match.
 */

const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12)

export const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/(["'`]).*?\1/g, " ")
    .replace(/(?:[a-z]:)?(?:\/|\\)[\w./\\-]+/g, " ")
    .replace(/\b[0-9a-f]{7,}\b/g, " ")
    .replace(/\d+(?:\.\d+)*/g, " ")
    .replace(/[^a-z\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()

export const fingerprint = (text: string) => hash(normalize(text))

const STOP = new Set(["the", "a", "an", "to", "of", "and", "or", "for", "in", "on", "with", "so", "that", "it", "is", "be", "make", "add", "use", "using", "our", "my", "we", "i"])

/** A goal's fingerprint ignores word order and filler: "Cache the router lookups" equals "router lookups cache". */
export const goalFingerprint = (goal: string) =>
  hash(
    [...new Set(normalize(goal).split(" ").filter((word) => word.length > 2 && !STOP.has(word)))]
      .toSorted()
      .join(" "),
  )
