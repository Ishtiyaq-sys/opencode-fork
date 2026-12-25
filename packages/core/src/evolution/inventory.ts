export * as EvolutionInventory from "./inventory.js"

import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import type { Evolution } from "@opencode/schema/evolution"

/**
 * The release inventory's rules (`§8.15`), kept pure so the controller, the recovery launcher's index and the tests share
 * them: how a migration affects older code, whether a retained release can read the database as it is now, which
 * configuration differs, and the manifest's integrity seal.
 */

/** SQL statements quoted in a migration file's `statements` list (the generator writes each as one string). */
export const statementsOf = (source: string) => {
  const list = /statements\s*:\s*\[([\s\S]*?)\]\s*,?\s*\}/.exec(source)?.[1]
  if (list === undefined) return undefined
  return [...list.matchAll(/`((?:\\`|[^`])*)`|"((?:\\"|[^"])*)"|'((?:\\'|[^'])*)'/g)].map((match) => (match[1] ?? match[2] ?? match[3] ?? "").replace(/\s+/g, " ").trim()).filter(Boolean)
}

/**
 * Whether code that predates a migration can still read the data after it. Creating tables and indexes, dropping an
 * index and adding a column that may be empty or has a default only widen the schema (expand); anything that drops,
 * renames, rebuilds or rewrites data is a contraction older code may not survive; code-driven migrations are unknown in
 * advance and counted as contractions too.
 */
export const classify = (id: string, source: string | undefined): Evolution.MigrationCompatibility => {
  if (source === undefined) return { id, kind: "unknown", reason: "its migration file could not be read" }
  const statements = statementsOf(source)
  if (statements === undefined) return { id, kind: "imperative", reason: "it runs code, so what older versions can still read is not known" }
  // One statement each: anything after a `;` (outside quotes) is judged on its own.
  const parts = statements.flatMap((statement) => splitStatements(statement))
  for (const statement of parts) {
    const upper = statement.toUpperCase()
    // A new unique index can make older code's inserts fail; dropping an index can break older upserts on it.
    if (/^CREATE INDEX\b/.test(upper)) continue
    if (/^CREATE TABLE\b/.test(upper) && !/__NEW_/.test(upper)) continue
    if (/^ALTER TABLE \S+ ADD( COLUMN)?\b/.test(upper) && !/\b(UNIQUE|PRIMARY KEY|REFERENCES|CHECK)\b/.test(upper) && (!/\bNOT NULL\b/.test(upper) || /\bDEFAULT\b/.test(upper))) continue
    return { id, kind: "contract", reason: `it changes existing data or structure: ${statement.slice(0, 120)}` }
  }
  return { id, kind: "expand", reason: "it only adds tables, columns or indexes" }
}

/** Splits SQL on `;` outside quotes, dropping empty pieces. */
export const splitStatements = (sql: string) => {
  const out: string[] = []
  let current = ""
  let quote: string | undefined
  for (const char of sql) {
    if (quote) {
      current += char
      if (char === quote) quote = undefined
      continue
    }
    if (char === "'" || char === '"' || char === "`") {
      quote = char
      current += char
      continue
    }
    if (char === ";") {
      if (current.trim()) out.push(current.trim())
      current = ""
      continue
    }
    current += char
  }
  if (current.trim()) out.push(current.trim())
  return out
}

/**
 * Whether a retained release can run on the database as it is: every migration applied since that release must be an
 * expansion. A contraction blocks the rollback with the precise migration and why; lossless rollback is never assumed.
 */
export const compatibility = (input: {
  readonly journal: ReadonlyArray<string>
  readonly release: ReadonlyArray<string>
  readonly classify: (id: string) => Evolution.MigrationCompatibility
}) => {
  const known = new Set(input.release)
  const newer = input.journal.filter((id) => !known.has(id)).map(input.classify)
  const problems = newer
    .filter((item) => item.kind !== "expand")
    .map((item) => `the database has migration ${item.id}, which this release predates and cannot safely read past: ${item.reason}`)
  return { newer, problems }
}

/** Configuration files whose content now differs from the retained release's (by SHA-256; a missing file counts). */
export const configConflicts = (release: Readonly<Record<string, string>>, current: Readonly<Record<string, string>>) =>
  [...new Set([...Object.keys(release), ...Object.keys(current)])].filter((file) => release[file] !== current[file]).sort()

export const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")

const canonical = (manifest: Omit<Evolution.ReleaseManifest, "signature">) => {
  const sorted = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted((value as Record<string, unknown>)[key])])) : value
  return JSON.stringify(sorted(manifest))
}

/** Seals a manifest with the engine's key. */
export const seal = (key: Uint8Array, manifest: Omit<Evolution.ReleaseManifest, "signature">): Evolution.ReleaseManifest => ({
  ...manifest,
  signature: createHmac("sha256", key).update(canonical(manifest)).digest("hex"),
})

/** Whether a manifest is exactly what the engine sealed. */
export const intact = (key: Uint8Array, manifest: Evolution.ReleaseManifest) => {
  const { signature, ...rest } = manifest
  const expected = Buffer.from(createHmac("sha256", key).update(canonical(rest)).digest("hex"))
  const actual = Buffer.from(String(signature))
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/**
 * A retained build's content hash: every file's path and size, and the content of every file outside `node_modules`
 * (installed dependencies are covered by the lockfile hash and their sizes). A changed build no longer matches.
 */
export const hashBuild = async (folder: string) => {
  const lines: string[] = []
  const walk = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(path.join(folder, dir), { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const relative = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(relative)
        continue
      }
      if (entry.isSymbolicLink()) {
        lines.push(`${relative}\0link\0${await fs.readlink(path.join(folder, relative)).catch(() => "")}`)
        continue
      }
      if (!entry.isFile()) continue
      const full = path.join(folder, relative)
      const stat = await fs.stat(full)
      lines.push(relative.split(path.sep).includes("node_modules") ? `${relative}\0${stat.size}` : `${relative}\0${stat.size}\0${sha(await fs.readFile(full))}`)
    }
  }
  await walk("")
  return sha(lines.join("\n"))
}

/** Seals the recovery launcher's index the same way, so a changed index is refused. */
export const sealIndex = (key: Uint8Array, body: unknown) => createHmac("sha256", key).update(JSON.stringify(body)).digest("hex")
