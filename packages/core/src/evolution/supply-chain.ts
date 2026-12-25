export * as EvolutionSupplyChain from "./supply-chain.js"

import fs from "node:fs/promises"
import path from "node:path"
import { createHash } from "node:crypto"
import type { Evolution } from "@opencode/schema/evolution"

/**
 * Supply-chain inspection for a candidate or a release (`§8.16`, SLSA- and TUF-style checks with no new
 * infrastructure): the resolved dependency inventory from the lockfile, what a change adds or replaces, whether new
 * dependencies are pinned and integrity-protected, where they come from, their licenses, and advisories they introduce.
 */

export interface Resolved {
  readonly name: string
  readonly version: string
  /** Where it comes from: the registry, a git or GitHub reference, a tarball URL, a workspace or a local path. */
  readonly source: "registry" | "git" | "github" | "tarball" | "workspace" | "local"
  readonly integrity: string
}

/** JSON text, or undefined when it does not parse. */
const json = <T>(text: string): T | undefined => {
  // The one place a parse error is turned into "not readable".
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

interface LockFile {
  readonly packages?: Record<string, ReadonlyArray<unknown>>
  readonly trustedDependencies?: unknown
  readonly overrides?: unknown
  readonly patchedDependencies?: unknown
}

/** Commas that close an object or array, outside strings: the lockfile is JSON with trailing commas. */
const stripTrailingCommas = (text: string) => {
  const out: string[] = []
  const state = { string: false, escaped: false, pending: -1 }
  for (const char of text) {
    if (state.string) {
      out.push(char)
      const escaped = state.escaped
      state.escaped = !escaped && char === "\\"
      if (char === '"' && !escaped) state.string = false
      continue
    }
    if (char === '"') {
      state.pending = -1
      state.string = true
      out.push(char)
      continue
    }
    if ((char === "}" || char === "]") && state.pending >= 0) out[state.pending] = ""
    if (char === ",") state.pending = out.length
    if (char !== "," && !/\s/.test(char)) state.pending = -1
    out.push(char)
  }
  return out.join("")
}

/**
 * Keys of the lockfile's top-level `packages` object, as written, so a key given twice is seen (a JSON parse keeps only
 * one of them). A small scanner: strings are skipped whole, and only keys directly inside `packages` are collected.
 */
const packageKeys = (text: string) => {
  const keys: string[] = []
  const state = { depth: 0, inside: -1, string: false, escaped: false, current: "", last: "", lastAtDepth: -1 }
  for (const char of text) {
    if (state.string) {
      if (state.escaped) {
        state.escaped = false
        state.current += char
        continue
      }
      if (char === "\\") {
        state.escaped = true
        state.current += char
        continue
      }
      if (char === '"') {
        state.string = false
        state.last = state.current
        state.lastAtDepth = state.depth
        continue
      }
      state.current += char
      continue
    }
    if (char === '"') {
      state.string = true
      state.current = ""
      continue
    }
    if (char === ":" && state.lastAtDepth === state.depth && state.inside >= 0 && state.depth === state.inside + 1) keys.push(state.last)
    if (char === "{" || char === "[") {
      // The `packages` object opens right after its key, directly inside the top-level object.
      if (char === "{" && state.depth === 1 && state.last === "packages" && state.lastAtDepth === 1 && state.inside < 0) state.inside = state.depth
      state.depth += 1
    }
    if (char === "}" || char === "]") {
      state.depth -= 1
      if (state.depth === state.inside) state.inside = -2
    }
    if (char !== ":" && !/\s/.test(char)) state.lastAtDepth = -1
  }
  return keys
}

const parseLockText = (text: string) => {
  const parsed = json<LockFile>(stripTrailingCommas(text))
  if (!parsed?.packages) return parsed
  const keys = packageKeys(text)
  // A package listed twice could hide one of its two sources from the comparison: refuse the lockfile.
  if (new Set(keys).size !== keys.length) return undefined
  return parsed
}

const REGISTRY = /^https:\/\/registry\.(npmjs\.org|yarnpkg\.com)\//
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/

/**
 * Where a resolved package comes from. Only a plain version with no download address (or the public registry's) is the
 * registry: anything else, such as a tarball URL in the second field, is not, because the install downloads from there.
 */
const sourceOf = (spec: string, version: string, entry: ReadonlyArray<unknown>): Resolved["source"] => {
  if (spec.includes("@workspace:")) return "workspace"
  if (/@(file|link):/.test(spec)) return "local"
  if (/@github:/.test(spec)) return "github"
  if (/@git(\+[a-z]+)?:/.test(spec)) return "git"
  const address = entry[1]
  const registry = (address === "" || (typeof address === "string" && REGISTRY.test(address))) && SEMVER.test(version)
  return registry ? "registry" : "tarball"
}

/** Every package the lockfile resolves, keyed by its lockfile path (a name, or a nested `parent/name`). */
export const parseLock = (text: string) => {
  const parsed = parseLockText(text)
  if (!parsed?.packages) return undefined
  const out = new Map<string, Resolved>()
  for (const [key, entry] of Object.entries(parsed.packages)) {
    const spec = String(entry[0] ?? "")
    const at = spec.lastIndexOf("@")
    const name = at > 0 ? spec.slice(0, at) : spec
    const version = at > 0 ? spec.slice(at + 1) : ""
    const integrity = entry.find((value) => typeof value === "string" && /^sha(256|384|512)-/.test(value))
    out.set(key, { name, version, source: sourceOf(spec, version, entry), integrity: typeof integrity === "string" ? integrity : "" })
  }
  return out
}

/** What a change does to the resolved dependencies. */
export const diffLock = (before: ReadonlyMap<string, Resolved>, after: ReadonlyMap<string, Resolved>) => ({
  added: [...after.entries()].filter(([key]) => !before.has(key)).map(([, value]) => value),
  removed: [...before.entries()].filter(([key]) => !after.has(key)).map(([, value]) => value),
  changed: [...after.entries()].flatMap(([key, value]) => {
    const was = before.get(key)
    return was && (was.version !== value.version || was.integrity !== value.integrity || was.source !== value.source) ? [{ before: was, after: value }] : []
  }),
})

/** What a change brings in: packages added, and packages whose version, hash or source changed. */
export const incomingOf = (lockBefore: string | undefined, lockAfter: string | undefined) => {
  const diff = diffLock((lockBefore ? parseLock(lockBefore) : undefined) ?? new Map(), (lockAfter ? parseLock(lockAfter) : undefined) ?? new Map())
  return [...diff.added, ...diff.changed.map((item) => item.after)]
}

/** Lockfile settings that change what is installed or run, compared between two lockfiles. */
export const lockSettingIssues = (lockBefore: string | undefined, lockAfter: string | undefined) => {
  const before = (lockBefore ? parseLockText(lockBefore) : undefined) ?? {}
  const after = (lockAfter ? parseLockText(lockAfter) : undefined) ?? {}
  const same = (field: keyof LockFile) => JSON.stringify(before[field] ?? null) === JSON.stringify(after[field] ?? null)
  return {
    failures: same("trustedDependencies") ? [] : ["the lockfile's trustedDependencies changed: it lets packages run install scripts"],
    warnings: [...(same("overrides") ? [] : ["the lockfile's overrides changed"]), ...(same("patchedDependencies") ? [] : ["the lockfile's patchedDependencies changed"])],
  }
}

/** Problems with packages a change brings in: no integrity hash, or a source other than the registry. */
export const provenanceIssues = (incoming: ReadonlyArray<Resolved>) =>
  incoming.flatMap((item) => [
    ...(item.source !== "workspace" && item.source !== "local" && !item.integrity ? [`${item.name}@${item.version} has no integrity hash in the lockfile`] : []),
    ...(item.source === "git" || item.source === "github" || item.source === "tarball" ? [`${item.name} comes from a ${item.source} source, not the registry`] : []),
  ])

/** A version range that can resolve to something else tomorrow: anything but one exact version (an `npm:` alias included). */
export const unpinned = (range: string) => {
  const value = range.trim()
  const alias = /^npm:(?:@[^/@]+\/)?[^@]+@(.+)$/.exec(value)
  return !SEMVER.test(alias ? alias[1]! : value)
}

type Manifest = Record<string, Record<string, string> | ReadonlyArray<string> | undefined>

/**
 * What a change does to a manifest: direct dependency ranges it adds or alters that are not exact versions (warnings),
 * and changes to the fields that let packages run install scripts (failures) or swap what is installed (warnings).
 */
export const manifestIssues = (file: string, before: string, after: string) => {
  const was = json<Manifest>(before) ?? {}
  const now = json<Manifest>(after) ?? {}
  const deps = (manifest: Manifest) => ({ ...(manifest.dependencies as object), ...(manifest.devDependencies as object), ...(manifest.optionalDependencies as object) }) as Record<string, string>
  const previous = deps(was)
  const same = (field: string) => JSON.stringify(was[field] ?? null) === JSON.stringify(now[field] ?? null)
  return {
    failures: same("trustedDependencies") ? [] : [`${file}: trustedDependencies changed (lets packages run install scripts)`],
    warnings: [
      ...Object.entries(deps(now))
        .filter(([name, range]) => previous[name] !== range && !/^(workspace|catalog|file|link):/.test(range) && unpinned(range))
        .map(([name, range]) => `${file}: ${name} is not pinned (${range})`),
      ...["overrides", "resolutions", "patchedDependencies", "peerDependencies"].filter((field) => !same(field)).map((field) => `${file}: ${field} changed`),
    ],
  }
}

/** Direct dependency ranges a change adds or alters in a manifest, that are not exact versions. */
export const rangeIssues = (file: string, before: string, after: string) => manifestIssues(file, before, after).warnings.filter((line) => line.includes(" is not pinned "))

/** Files that tell the package manager where to install from and how. */
const INSTALL_CONFIG = /(^|\/)(\.npmrc|bunfig\.toml|\.yarnrc(\.yml)?)$/

const PACKAGE_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i

const COPYLEFT = /\b(A?GPL|SSPL|EUPL|OSL|CC-BY-SA)\b/i

/** Licenses of packages a change brings in, read from their installed manifests. */
export const licenses = async (root: string, incoming: ReadonlyArray<Resolved>) =>
  Promise.all(
    incoming
      .filter((item) => item.source !== "workspace" && item.source !== "local")
      .map(async (item) => {
        // A name from the lockfile goes into a path only when it is a package name, never `../` or an absolute path.
        const text = PACKAGE_NAME.test(item.name) ? await fs.readFile(path.join(root, "node_modules", item.name, "package.json"), "utf8").catch(() => undefined) : undefined
        const manifest = text ? json<{ readonly version?: unknown; readonly license?: unknown; readonly licenses?: ReadonlyArray<{ readonly type?: string }> }>(text) : undefined
        // The hoisted copy may be another version than the one brought in: its license says nothing about this one.
        const matches = manifest !== undefined && (manifest.version === undefined || manifest.version === item.version)
        const license = !manifest || !matches
          ? undefined
          : typeof manifest.license === "string"
            ? manifest.license
            : manifest.license && typeof manifest.license === "object"
              ? String((manifest.license as { readonly type?: string }).type ?? "")
              : manifest.licenses?.map((entry) => entry.type).join(" OR ")
        return { name: item.name, version: item.version, license: license || "unknown" }
      }),
  )

export const licenseIssues = (found: ReadonlyArray<{ readonly name: string; readonly version: string; readonly license: string }>) =>
  found.flatMap((item) =>
    item.license === "unknown" ? [`${item.name}@${item.version} has no license we could read`] : COPYLEFT.test(item.license) ? [`${item.name}@${item.version} is ${item.license} (copyleft: review before release)`] : [],
  )

export interface Advisory {
  readonly package: string
  readonly id: string
  readonly severity: string
  readonly title: string
}

/**
 * `bun audit --json` output: package → advisories. Anything else (an error object, a value that is not a list, an exit
 * other than 0 "none found" or 1 "found some") is not an audit, so it reads as unreachable rather than clean.
 */
export const parseAudit = (output: string, exit?: number): ReadonlyArray<Advisory> | undefined => {
  if (exit !== undefined && exit !== 0 && exit !== 1) return undefined
  const start = output.indexOf("{")
  if (start < 0) return undefined
  const parsed = json<Record<string, unknown>>(output.slice(start))
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined
  const entries = Object.entries(parsed)
  if (entries.some(([, list]) => !Array.isArray(list))) return undefined
  return entries.flatMap(([name, list]) =>
    (list as ReadonlyArray<{ readonly id?: unknown; readonly severity?: unknown; readonly title?: unknown }>).map((item) => ({ package: name, id: String(item.id ?? ""), severity: String(item.severity ?? "unknown"), title: String(item.title ?? "") })),
  )
}

/** Advisories a change introduces (not present before). */
export const newAdvisories = (before: ReadonlyArray<Advisory>, after: ReadonlyArray<Advisory>) => {
  const known = new Set(before.map((item) => `${item.package}#${item.id}`))
  return after.filter((item) => !known.has(`${item.package}#${item.id}`))
}

/** The full dependency inventory as stored beside a release manifest, and its hash. */
export const inventoryOf = (lock: ReadonlyMap<string, Resolved>) => {
  const sorted = [...lock.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, value]) => ({ key, ...value }))
  const text = JSON.stringify(sorted, null, 1)
  return { text, hash: createHash("sha256").update(text).digest("hex") }
}

/**
 * The supply-chain check for a change, from the evidence gathered: fails on integrity-less or non-registry packages and
 * on new high or critical advisories; warns on unpinned ranges, copyleft or unreadable licenses, other new advisories, or
 * an advisory database that could not be reached.
 */
export const check = (input: {
  readonly lockBefore?: string
  readonly lockAfter?: string
  readonly manifests: ReadonlyArray<{ readonly file: string; readonly before: string; readonly after: string }>
  readonly licenses: ReadonlyArray<{ readonly name: string; readonly version: string; readonly license: string }>
  readonly auditBefore?: ReadonlyArray<Advisory>
  readonly auditAfter?: ReadonlyArray<Advisory>
  /** Changed files of the change, to see install settings (registry, scopes, scripts) it alters. */
  readonly changedFiles?: ReadonlyArray<string>
  readonly evidence: ReadonlyArray<Evolution.CommandEvidence>
}): Evolution.VerificationCheck => {
  const before = input.lockBefore ? parseLock(input.lockBefore) : new Map<string, Resolved>()
  const after = input.lockAfter ? parseLock(input.lockAfter) : new Map<string, Resolved>()
  if (input.lockAfter && !after) return { category: "supply_chain", status: "failed", summary: "the lockfile could not be read", details: [], evidence: [...input.evidence] }
  if (input.lockBefore && !input.lockAfter) return { category: "supply_chain", status: "failed", summary: "the change deletes the lockfile", details: [], evidence: [...input.evidence] }
  const diff = diffLock(before ?? new Map(), after ?? new Map())
  const incoming = [...diff.added, ...diff.changed.map((item) => item.after)]
  const provenance = provenanceIssues(incoming)
  const manifests = input.manifests.map((item) => manifestIssues(item.file, item.before, item.after))
  const settings = lockSettingIssues(input.lockBefore, input.lockAfter)
  const installSettings = (input.changedFiles ?? []).filter((file) => INSTALL_CONFIG.test(file)).map((file) => `${file} changed: it can change where packages are installed from`)
  const ranges = [...manifests.flatMap((item) => item.warnings), ...settings.warnings, ...installSettings]
  const scripts = [...manifests.flatMap((item) => item.failures), ...settings.failures]
  const license = licenseIssues(input.licenses)
  const introduced = input.auditBefore && input.auditAfter ? newAdvisories(input.auditBefore, input.auditAfter) : undefined
  const serious = (introduced ?? []).filter((item) => /^(high|critical)$/i.test(item.severity))
  const failed = provenance.length > 0 || serious.length > 0 || scripts.length > 0
  const warned = ranges.length > 0 || license.length > 0 || (introduced ?? []).length > 0 || (!introduced && incoming.length > 0)
  const details = [
    ...provenance,
    ...scripts,
    ...(introduced ?? []).map((item) => `new ${item.severity} advisory ${item.id} in ${item.package}: ${item.title}`),
    ...(introduced || incoming.length === 0 ? [] : ["the advisory database could not be reached; vulnerabilities were not checked"]),
    ...ranges,
    ...license,
    ...diff.added.slice(0, 30).map((item) => `added ${item.name}@${item.version} (${item.source})`),
    ...diff.changed.slice(0, 30).map((item) => `${item.after.name} ${item.before.version} → ${item.after.version}`),
    ...diff.removed.slice(0, 30).map((item) => `removed ${item.name}@${item.version}`),
  ]
  return {
    category: "supply_chain",
    status: failed ? "failed" : warned ? "warning" : "passed",
    summary:
      incoming.length === 0 && diff.removed.length === 0 && scripts.length === 0 && ranges.length === 0
        ? "no dependency change"
        : `${diff.added.length} added, ${diff.changed.length} changed, ${diff.removed.length} removed${serious.length > 0 ? `; ${serious.length} new high or critical advisory(ies)` : ""}${provenance.length > 0 ? `; ${provenance.length} provenance problem(s)` : ""}${scripts.length > 0 ? "; install-script trust changed" : ""}`,
    details,
    evidence: [...input.evidence],
  }
}

/**
 * Gathers the evidence for `check` and runs it: the lockfiles and manifests before and after, licenses from the
 * installed packages, and the advisories that the caller gathered with `bun audit` (see `auditFolder`) when the change
 * brings packages in.
 */
export const inspect = async (input: {
  readonly lockBefore: string | undefined
  readonly lockAfter: string | undefined
  readonly manifests: ReadonlyArray<{ readonly file: string; readonly before: string; readonly after: string }>
  /** Where the changed tree's dependencies are installed. */
  readonly installed: string
  /** `bun audit --json` of the lockfile before and after the change. */
  readonly audits?: { readonly before: Evolution.CommandEvidence; readonly after: Evolution.CommandEvidence }
  readonly changedFiles?: ReadonlyArray<string>
}) => {
  const incoming = incomingOf(input.lockBefore, input.lockAfter)
  const found = await licenses(input.installed, incoming)
  const auditBefore = input.audits ? parseAudit(input.audits.before.output, input.audits.before.exit) : undefined
  const auditAfter = input.audits ? parseAudit(input.audits.after.output, input.audits.after.exit) : undefined
  return check({
    ...(input.lockBefore ? { lockBefore: input.lockBefore } : {}),
    ...(input.lockAfter ? { lockAfter: input.lockAfter } : {}),
    manifests: input.manifests,
    licenses: found,
    ...(input.changedFiles ? { changedFiles: input.changedFiles } : {}),
    ...(auditBefore && auditAfter ? { auditBefore, auditAfter } : {}),
    // Advisory output can be long: the command and exit are kept, the output is summarized in the details.
    evidence: input.audits ? [input.audits.before, input.audits.after].map((item) => ({ ...item, output: item.output.slice(0, 2000) })) : [],
  })
}

/**
 * A neutral folder to audit a lockfile in: just the lockfile, the root manifest and an empty `bunfig.toml`, so the tree
 * being judged cannot point the audit at another advisory source or change how it runs.
 */
export const auditFolder = async (parent: string, lock: string, manifest: string) => {
  const folder = await fs.mkdtemp(path.join(parent, "audit-"))
  await fs.writeFile(path.join(folder, "bun.lock"), lock)
  await fs.writeFile(path.join(folder, "package.json"), manifest)
  await fs.writeFile(path.join(folder, "bunfig.toml"), "")
  return folder
}
