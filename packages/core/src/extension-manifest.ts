export * as ExtensionManifest from "./extension-manifest.js"

import { createHash } from "crypto"
import fs from "fs"
import path from "path"
import { Option, Schema } from "effect"
import type { ConfigPolicy } from "@opencode/schema/config/policy"
import { OrchestrationHome } from "./orchestration/home.js"

/**
 * The reviewed set of MCP servers, skills and plugins (`CH-94`, `CH-97`). With `admission` on, anything not listed here
 * is denied by default through the same policy statements config already uses, and a person's own deny in config still
 * wins. The manifest and its ledger live in the harness home and are written write-then-rename, so a kill mid-write
 * leaves the previous complete file.
 */
const Manifest = Schema.Struct({
  version: Schema.Number,
  mcp: Schema.Array(Schema.String),
  skill: Schema.Array(Schema.String),
  plugin: Schema.Array(Schema.String),
  /** A skill admitted with `--scan` is pinned to the folder it was read from and the hash of its SKILL.md (`CH-90`). */
  pins: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Struct({ file: Schema.optionalKey(Schema.String), sha256: Schema.String })),
  ),
})
export type Manifest = typeof Manifest.Type
export type Kind = "mcp" | "skill" | "plugin"

const empty: Manifest = { version: 1, mcp: [], skill: [], plugin: [] }
const manifestFile = () => path.join(OrchestrationHome.dir(), "extensions.json")
const ledgerFile = () => path.join(OrchestrationHome.dir(), "extensions.ledger.jsonl")

/** An unreadable manifest reads as empty, which under `admission` means nothing is admitted: it fails closed. */
export const load = (): Manifest => {
  const text = fs.readFileSync(manifestFile(), "utf8") ?? ""
  return Option.getOrElse(Schema.decodeUnknownOption(Schema.fromJsonString(Manifest))(text), () => empty)
}

const read = (): Manifest => {
  try {
    return load()
  } catch {
    return empty
  }
}
export { read as current }

export const hash = (manifest: Manifest) => createHash("sha256").update(JSON.stringify(manifest)).digest("hex")

/** Deny every extension by default, then allow the listed ones. Put these before config statements so config can still deny. */
export const policies = (manifest: Manifest): ConfigPolicy.Info[] => [
  ...(["mcp", "skill", "plugin"] as const).flatMap((kind) => [
    { action: `${kind}.use` as const, resource: "*", effect: "deny" as const },
    ...manifest[kind].map((name) => ({ action: `${kind}.use` as const, resource: name, effect: "allow" as const })),
  ]),
]

/** Adds one extension and records who admitted it and the manifest hash after, in an append-only ledger. */
export const admit = (kind: Kind, name: string, by: string, pin?: { readonly file?: string; readonly sha256: string }) => {
  const before = read()
  const known = before[kind].includes(name)
  // Admitting a new version of a known name moves its pin; without a new pin there is nothing to change.
  if (known && (!pin || before.pins?.[pinKey(kind, name)]?.sha256 === pin.sha256)) return before
  const next: Manifest = {
    ...before,
    [kind]: known ? before[kind] : [...before[kind], name].toSorted(),
    ...(pin ? { pins: { ...before.pins, [pinKey(kind, name)]: pin } } : {}),
  }
  fs.mkdirSync(OrchestrationHome.dir(), { recursive: true })
  const temp = `${manifestFile()}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(next, null, 2))
  fs.renameSync(temp, manifestFile())
  fs.appendFileSync(ledgerFile(), `${JSON.stringify({ at: Date.now(), kind, name, by, manifest: hash(next) })}\n`)
  return next
}

/** Drops one extension from the manifest (`E9`), recorded in the same ledger. Anything granted by name stops matching the allow list. */
export const revoke = (kind: Kind, name: string, by: string) => {
  const before = read()
  if (!before[kind].includes(name)) return before
  const pins = Object.fromEntries(Object.entries(before.pins ?? {}).filter(([pinned]) => pinned !== pinKey(kind, name)))
  const next: Manifest = { ...before, [kind]: before[kind].filter((item) => item !== name), pins }
  const temp = `${manifestFile()}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(next, null, 2))
  fs.renameSync(temp, manifestFile())
  fs.appendFileSync(ledgerFile(), `${JSON.stringify({ at: Date.now(), kind, name, by, action: "revoke", manifest: hash(next) })}\n`)
  return next
}

/**
 * Why an admitted skill no longer matches what was reviewed, or undefined when it matches or was never pinned: it is loaded
 * from another file than the one admitted, or its SKILL.md changed since (`CH-90`). A skill's scripts are covered separately
 * by their own grants (`CH-92`).
 */
export const pinProblem = (manifest: Manifest, name: string, file: string) => {
  const pin = manifest.pins?.[name]
  if (!pin?.file) return undefined
  if (path.resolve(file) !== path.resolve(pin.file)) return `loaded from ${file}, admitted from ${pin.file}`
  const digest = createHash("sha256").update(fs.readFileSync(file)).digest("hex")
  return digest === pin.sha256 ? undefined : "SKILL.md changed since it was admitted"
}

/** A skill's pin is keyed by its bare name, as before; an MCP server's or plugin's by `kind:name`, so the names cannot collide. */
export const pinKey = (kind: Kind, name: string) => (kind === "skill" ? name : `${kind}:${name}`)

const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]))
      : value

/** The hash an MCP server's or plugin's definition is pinned by: key order does not matter. */
export const definitionHash = (definition: unknown) => createHash("sha256").update(JSON.stringify(canonical(definition))).digest("hex")

/**
 * `X2`: what an MCP server or plugin was admitted as is what runs. `unpinned` for one admitted by name only, `changed` when its
 * definition (command, URL, arguments, package and version) is not the one pinned.
 */
export const drift = (manifest: Manifest, kind: Exclude<Kind, "skill">, name: string, definition: unknown) => {
  const pin = manifest.pins?.[pinKey(kind, name)]
  if (!pin) return "unpinned" as const
  return pin.sha256 === definitionHash(definition) ? ("match" as const) : ("changed" as const)
}

/** Records the pin of an admitted MCP server or plugin that has none yet, in the same ledger. Does not admit anything. */
export const pin = (kind: Exclude<Kind, "skill">, name: string, definition: unknown, by: string) => {
  const before = read()
  if (!before[kind].includes(name) || before.pins?.[pinKey(kind, name)]) return before
  const next: Manifest = { ...before, pins: { ...before.pins, [pinKey(kind, name)]: { sha256: definitionHash(definition) } } }
  fs.mkdirSync(OrchestrationHome.dir(), { recursive: true })
  const temp = `${manifestFile()}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(next, null, 2))
  fs.renameSync(temp, manifestFile())
  fs.appendFileSync(ledgerFile(), `${JSON.stringify({ at: Date.now(), kind, name, by, action: "pin", manifest: hash(next) })}\n`)
  return next
}
