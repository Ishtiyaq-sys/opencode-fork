export * as FindInstall from "./install.js"

import { createHash } from "crypto"
import fs from "fs"
import path from "path"
import { Effect, Option } from "effect"
import { applyEdits, modify, parse } from "jsonc-parser"
import { ExtensionLedger } from "../extension-ledger.js"
import { ExtensionManifest } from "../extension-manifest.js"
import { ExtensionScan } from "../extension-scan.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { SkillPool } from "../skill-pool/pool.js"
import { SkillRuntimes } from "../skill-runtime/runtime.js"
import { InstallError } from "./error.js"
import { FindInstalled } from "./installed.js"
import { FindSafety } from "./safety.js"
import type { FindAdapters } from "./adapters.js"
import { McpPlan } from "./mcp-plan.js"
import { SkillSource } from "./skill-source.js"

/**
 * `F6`: the one way something found becomes something installed. Three steps, and the model is in none of them:
 *
 * 1. `prepare` puts the bytes in quarantine (the harness home, never a place anything loads from), scans them, and returns a card.
 * 2. The person reads the card. Nothing has been placed.
 * 3. `place` takes the card's id, checks the quarantined copy is still the one the card describes, writes it where it loads
 *    from, admits it in the manifest and records who did it. A card with a blocking finding cannot be placed at all.
 *
 * A skill is its whole folder, from GitHub (pinned to the commit that was read, every file checked against it) or from this
 * machine. A newer version replaces one placed here earlier and `rollback` puts that one back. An MCP server is placed from its registry plan (`I3`).
 */
export { InstallError }

export type Plan =
  | { readonly type: "skill"
      readonly commit: string
      /** Of SKILL.md. */
      readonly sha256: string
      readonly bytes: number
      readonly files: ReadonlyArray<string>
      /** Over the whole folder: what is placed is what was read. */
      readonly digest: string
      readonly version?: string
      readonly runtime?: "python" | "node"
    }
  | { readonly type: "mcp"; readonly config: McpPlan.Config; readonly environment: ReadonlyArray<string> }
  /** An npm package at one version, as the `plugins` list of the config names it. */
  | { readonly type: "plugin"; readonly spec: string }

export interface Card {
  readonly id: string
  readonly kind: "skill" | "mcp" | "plugin"
  readonly name: string
  readonly source: string
  readonly sourceUrl: string
  readonly plan: Plan
  /** The text scan and the supply-chain checks (`F11`) together. */
  readonly findings: ReadonlyArray<{
    readonly severity: "block" | "warn"
    readonly kind: string
    readonly detail: string
  }>
  /** Rough tokens the extension adds to a session once it loads. */
  readonly tokens: number
  readonly blocked: boolean
  /** A name one letter from something already admitted, or already present where it would be placed. */
  readonly notes: ReadonlyArray<string>
}

export interface Placed {
  readonly id: string
  readonly kind: "skill" | "mcp" | "plugin"
  readonly name: string
  readonly path: string
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const SAFE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/
const NPM_NAME = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/
const NPM_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/
const quarantineDir = (id: string) => path.join(OrchestrationHome.dir(), "quarantine", id)
const sha = (text: string) => createHash("sha256").update(text).digest("hex")
const fail = (message: string) => new InstallError({ message })
const io = <A>(what: string, run: () => A) =>
  Effect.try({ try: run, catch: (cause) => fail(`${what}: ${cause instanceof Error ? cause.message : String(cause)}`) })

export const prepare = (
  candidate: FindAdapters.Candidate,
  input: { readonly fetcher: FindAdapters.Fetcher; readonly githubToken?: string },
) =>
  Effect.gen(function* () {
    if (candidate.kind === "plugin") return yield* preparePlugin(candidate, input.fetcher)
    if (candidate.kind !== "mcp" && candidate.kind !== "skill")
      return yield* fail(`${candidate.kind} entries are not installed by this command yet.`)
    const flags = yield* FindSafety.check(candidate, { fetcher: input.fetcher, now: Date.now() })
    return yield* candidate.kind === "mcp" ? prepareMcp(candidate, flags) : prepareSkill(candidate, input, flags)
  })

const prepareMcp = (candidate: FindAdapters.Candidate, flags: ReadonlyArray<FindSafety.Flag>) =>
  Effect.gen(function* () {
    const planned = McpPlan.plan(candidate)
    if (!planned.ok) return yield* fail(planned.reason)
    if (!SAFE_NAME.test(planned.name)) return yield* fail(`"${planned.name}" is not a usable config name.`)
    const target = planned.config.type === "remote" ? planned.config.url : planned.config.command.join(" ")
    const remoteHost = planned.config.type === "remote" ? [new URL(planned.config.url).hostname] : []
    const described = [candidate.description, target].join("\n")
    return yield* store({
      kind: "mcp",
      name: planned.name,
      candidate,
      plan: { type: "mcp", config: planned.config, environment: planned.environment },
      text: described,
      findings: ExtensionScan.scan(described, { knownHosts: remoteHost }),
      flags,
    })
  })

const preparePlugin = (candidate: FindAdapters.Candidate, fetcher: FindAdapters.Fetcher) =>
  Effect.gen(function* () {
    const name = candidate.installSpec
    const version = candidate.version
    if (candidate.source !== "npm" || !NPM_NAME.test(name) || !version || !NPM_VERSION.test(version))
      return yield* fail("Only a plugin published on npm with a version can be installed here. Open its page to read how it is installed.")
    const flags = yield* FindSafety.check(
      { ...candidate, mcp: { package: { type: "npm", identifier: name, version }, environment: [] } },
      { fetcher, now: Date.now() },
    )
    return yield* store({
      kind: "plugin",
      name,
      candidate,
      plan: { type: "plugin", spec: `${name}@${version}` },
      text: candidate.description,
      findings: ExtensionScan.scan(candidate.description, { knownHosts: [] }),
      flags: [
        ...flags,
        { severity: "warn", kind: "in-process", detail: "a plugin runs inside OpenCode with your own permissions; no sandbox confines it" },
      ],
    })
  })

const prepareSkill = (
  candidate: FindAdapters.Candidate,
  input: { readonly fetcher: FindAdapters.Fetcher; readonly githubToken?: string },
  flags: ReadonlyArray<FindSafety.Flag>,
) =>
  Effect.gen(function* () {
    const folder = yield* candidate.source === "local" ? SkillSource.local(candidate.sourceUrl) : SkillSource.github(candidate.sourceUrl, { ...input, name: candidate.name })
    const name = candidate.name
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
    if (!SAFE_NAME.test(name)) return yield* fail(`"${candidate.name}" is not a usable skill name.`)
    const body = SkillSource.text(folder.files.get("SKILL.md"))
    if (body === undefined) return yield* fail("SKILL.md is not a text file.")
    const seen = SkillSource.inspect(folder, ["github.com", "githubusercontent.com"])
    return yield* store({
      kind: "skill",
      name,
      candidate: folder.url ? { ...candidate, sourceUrl: folder.url } : candidate,
      plan: {
        type: "skill",
        commit: folder.commit,
        sha256: sha(body),
        bytes: body.length,
        files: [...folder.files.keys()].toSorted(),
        digest: SkillSource.digest(folder.files),
        ...(seen.manifest.version ? { version: seen.manifest.version } : {}),
        ...(seen.runtime ? { runtime: seen.runtime } : {}),
      },
      text: body,
      findings: seen.findings,
      notes: seen.notes,
      flags,
      files: folder.files,
    })
  })

const store = (input: {
  readonly kind: "skill" | "mcp" | "plugin"
  readonly name: string
  readonly candidate: FindAdapters.Candidate
  readonly plan: Plan
  readonly text: string
  readonly findings: ReadonlyArray<SkillSource.Finding>
  readonly notes?: ReadonlyArray<string>
  readonly flags: ReadonlyArray<FindSafety.Flag>
  readonly files?: SkillSource.Folder["files"]
}) =>
  io("could not write the quarantine copy", () => {
    const findings = [...input.findings, ...input.flags]
    const similar = ExtensionLedger.lookalike(input.name, ExtensionManifest.current()[input.kind])
    const card: Card = {
      id: sha(JSON.stringify([input.kind, input.name, input.plan])).slice(0, 16),
      kind: input.kind,
      name: input.name,
      source: input.candidate.source,
      sourceUrl: input.candidate.sourceUrl,
      plan: input.plan,
      findings,
      tokens: ExtensionScan.tokens(input.text),
      blocked: findings.some((finding) => finding.severity === "block"),
      notes: [
        ...(similar ? [`The name is one letter from "${similar}", which is already admitted.`] : []),
        ...(input.notes ?? []),
        ...(input.kind === "skill" && FindInstalled.list().some((entry) => entry.kind === "skill" && entry.name === input.name)
          ? ["Replaces the version installed now, which is kept and can be rolled back to."]
          : []),
      ],
    }
    const dir = quarantineDir(card.id)
    fs.rmSync(path.join(dir, "skill"), { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
    if (input.files) SkillSource.write(path.join(dir, "skill"), input.files)
    fs.writeFileSync(path.join(dir, "card.json"), JSON.stringify(card, null, 2))
    return card
  })

/** The card a quarantined id describes, so a card can be shown again or placed after the process restarted. */
export const read = (id: string) =>
  Effect.gen(function* () {
    if (!/^[0-9a-f]{16}$/.test(id)) return yield* fail("That is not a card id.")
    return yield* io(
      "no such card",
      () => JSON.parse(fs.readFileSync(path.join(quarantineDir(id), "card.json"), "utf8")) as Card,
    )
  })

export interface PlaceInput {
  readonly by: string
  readonly configDir: string
  /**
   * `F7`: values for the variables an MCP server reads, by name. Each goes to its own owner-only file in the harness home and
   * the config entry points at the file, so a key never sits in a config file that is shared, committed or read by the model.
   */
  readonly secrets?: Readonly<Record<string, string>>
}

export const place = (id: string, input: PlaceInput) =>
  Effect.gen(function* () {
    const card = yield* read(id)
    if (card.blocked) return yield* fail("This card has a blocking finding, so it cannot be placed.")
    if (card.plan.type === "skill") {
      const pool = yield* Effect.serviceOption(SkillPool.Service)
      const runtimes = yield* Effect.serviceOption(SkillRuntimes.Service)
      const plan = card.plan
      const read = yield* SkillSource.local(path.join(quarantineDir(card.id), "skill"))
      // The copy the card describes is the copy that is placed; a changed file in quarantine is never carried over.
      if (SkillSource.digest(read.files) !== plan.digest) return yield* fail("the quarantined copy changed after the card was made")
      const previousDigest = yield* placeable(card, plan, input)
      // Dependencies are installed while the skill is still in quarantine, so a failed install leaves nothing placed.
      if (plan.runtime && Option.isSome(pool) && Option.isSome(runtimes)) {
        const folder = path.join(quarantineDir(card.id), "skill")
        yield* runtimes.value
          .ensure({ sessionID: `install:${card.id}`, skillDirectory: folder, hash: yield* pool.value.hash(folder) })
          .pipe(Effect.mapError((error) => fail(`its dependencies could not be installed, so nothing was placed: ${error.message}`)))
      }
      const placed = yield* placeSkill(card, plan, input, read.files, previousDigest)
      // `P4`: an installed skill is also entered in the pool, so it has a content hash, a version record and a place in clash
      // checks like every other skill. The person already read the admit card, so it enters active, not as a draft.
      if (Option.isSome(pool)) yield* activate(pool.value, card.name, path.dirname(placed.path))
      return placed
    }
    if (card.plan.type === "plugin") return yield* placePlugin(card, card.plan.spec, input)
    return yield* placeMcp(card, card.plan, input)
  })

const installed = (name: string) => FindInstalled.list().find((entry) => entry.kind === "skill" && entry.name === name)
const folderOf = (name: string, input: PlaceInput) => path.join(input.configDir, "skills", name)

const digestOf = (folder: string) => SkillSource.local(folder).pipe(Effect.map((read) => SkillSource.digest(read.files)))

/** Free, or held by an unchanged version that find itself placed (whose digest is returned); anything else is the person's own and stays. */
const placeable = (card: Card, plan: Extract<Plan, { type: "skill" }>, input: PlaceInput) =>
  Effect.gen(function* () {
    const folder = folderOf(card.name, input)
    if (!fs.existsSync(folder)) return undefined
    const file = path.join(folder, "SKILL.md")
    const entry = installed(card.name)
    if (entry?.path !== file || entry.source?.digest === plan.digest) return yield* fail(`${file} already exists, and nothing is overwritten`)
    const digest = yield* digestOf(folder)
    if (entry.source?.digest && entry.source.digest !== digest)
      return yield* fail(`${folder} was changed after it was installed, so it is not replaced; move it away first`)
    return digest
  })

/**
 * The version just put in place loads from its own folder: an older pick of a version from here is dropped, and a copy the person
 * keeps elsewhere, or picked, is left as it is.
 */
const activate = (pool: SkillPool.Interface, name: string, folder: string) =>
  Effect.gen(function* () {
    const added = yield* pool.add(folder, "active")
    if (added.state !== "active") yield* pool.setState(name, added.hash, "active")
    yield* pool.unpin(name, folder)
  }).pipe(Effect.ignore)

/** Archives what is in a skill's folder and puts the next version there; when any step fails the folder and its admission are as before. */
const swap = (name: string, folder: string, by: string, next: (left: string | undefined) => void) => {
  const file = path.join(folder, "SKILL.md")
  const left = fs.existsSync(folder) ? FindInstalled.archive("skill", name, folder) : undefined
  try {
    next(left)
    return left
  } catch (cause) {
    fs.rmSync(folder, { recursive: true, force: true })
    if (left) FindInstalled.restore(left, folder)
    if (left) ExtensionManifest.admit("skill", name, by, { file, sha256: sha(fs.readFileSync(file, "utf8")) })
    if (!left) ExtensionManifest.revoke("skill", name, by)
    throw cause
  }
}

const placeSkill = (card: Card, plan: Extract<Plan, { type: "skill" }>, input: PlaceInput, files: SkillSource.Folder["files"], previousDigest: string | undefined) =>
  io("could not place the skill", () => {
    const folder = folderOf(card.name, input)
    const file = path.join(folder, "SKILL.md")
    // Written beside its place and moved in whole, so a loader never sees half a skill.
    const staging = path.join(input.configDir, "skills", `.${card.name}.installing`)
    fs.rmSync(staging, { recursive: true, force: true })
    SkillSource.write(staging, files)
    swap(card.name, folder, input.by, (previous) => {
      fs.renameSync(staging, folder)
      ExtensionManifest.admit("skill", card.name, input.by, { file, sha256: plan.sha256 })
      FindInstalled.record({
        at: Date.now(),
        action: "placed",
        kind: "skill",
        name: card.name,
        path: file,
        by: input.by,
        source: { url: card.sourceUrl, commit: plan.commit, digest: plan.digest },
        ...(previous ? { previous, previousDigest } : {}),
      })
    })
    return { id: card.id, kind: card.kind, name: card.name, path: file } satisfies Placed
  })

/**
 * Puts back the version an install replaced, or removes the skill when it was the first. The version that leaves is archived
 * too, so nothing is lost either way.
 */
export const rollback = (name: string, input: PlaceInput) =>
  Effect.gen(function* () {
    const entry = installed(name)
    if (!entry) return yield* fail(`skill "${name}" was not installed through find, so it is not rolled back here`)
    const folder = folderOf(name, input)
    if (entry.path !== path.join(folder, "SKILL.md")) return yield* fail(`${entry.path} is not under ${input.configDir}`)
    const previous = entry.previous
    if (!previous) return { archive: (yield* uninstall("skill", name, input)).archive, restored: false }
    if ((yield* digestOf(previous)) !== entry.previousDigest) return yield* fail(`the archived version at ${previous} was changed since it was replaced, so it is not put back`)
    const archive = yield* io("could not roll the skill back", () =>
      swap(name, folder, input.by, () => {
        FindInstalled.restore(previous, folder)
        ExtensionManifest.admit("skill", name, input.by, { file: entry.path, sha256: sha(fs.readFileSync(entry.path, "utf8")) })
        FindInstalled.record({ ...FindInstalled.earlier("skill", name, previous), at: Date.now(), action: "placed", kind: "skill", name, path: entry.path, by: input.by })
      }),
    )
    const pool = yield* Effect.serviceOption(SkillPool.Service)
    if (Option.isSome(pool)) yield* activate(pool.value, name, folder)
    return { archive: archive ?? "", restored: true }
  })

/** Removes what find installed, and with a skill its pick in the pool, so a copy the person keeps elsewhere loads again. */
export const uninstall = (kind: "skill" | "mcp" | "plugin", name: string, input: PlaceInput) =>
  Effect.gen(function* () {
    const removed = yield* FindInstalled.remove(kind, name, input)
    const pool = yield* Effect.serviceOption(SkillPool.Service)
    if (kind === "skill" && Option.isSome(pool)) yield* pool.value.unpin(name, folderOf(name, input))
    return removed
  })

const configFile = (configDir: string) =>
  ["opencode.jsonc", "opencode.json"].map((name) => path.join(configDir, name)).find(fs.existsSync) ?? path.join(configDir, "opencode.jsonc")

const placePlugin = (card: Card, spec: string, input: PlaceInput) =>
  io("could not place the plugin", () => {
    const file = configFile(input.configDir)
    const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "{}\n"
    const listed = FindInstalled.plugins(text, file)
    if (listed.some((entry) => FindInstalled.pluginName(entry) === card.name))
      throw new Error(`"${card.name}" is already configured in ${file}, and nothing is overwritten`)
    const updated = applyEdits(text, modify(text, ["plugins"], [...listed, spec], { formattingOptions: { tabSize: 2, insertSpaces: true } }))
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, updated.endsWith("\n") ? updated : `${updated}\n`)
    ExtensionManifest.admit("plugin", card.name, input.by)
    FindInstalled.record({ at: Date.now(), action: "placed", kind: "plugin", name: card.name, path: file, by: input.by, source: { url: card.sourceUrl } })
    return { id: card.id, kind: card.kind, name: card.name, path: file } satisfies Placed
  })

const placeMcp = (card: Card, plan: Extract<Plan, { type: "mcp" }>, input: PlaceInput) =>
  io("could not place the server", () => {
    const file = configFile(input.configDir)
    const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "{}\n"
    const existing: unknown = parse(text)
    const servers =
      typeof existing === "object" &&
      existing !== null &&
      "mcp" in existing &&
      typeof existing.mcp === "object" &&
      existing.mcp !== null &&
      "servers" in existing.mcp
        ? existing.mcp.servers
        : undefined
    if (typeof servers === "object" && servers !== null && card.name in servers)
      throw new Error(`"${card.name}" is already configured in ${file}, and nothing is overwritten`)
    const entries = Object.entries(input.secrets ?? {})
    // Names come from a registry listing, so they are checked before they become file names.
    for (const [variable, value] of entries) {
      if (!plan.environment.includes(variable)) throw new Error(`${variable} is not a variable this server reads`)
      if (!ENV_NAME.test(variable)) throw new Error(`${variable} is not a usable variable name`)
      if (value === "" || value.length > 4096) throw new Error(`The value for ${variable} must be 1 to 4096 characters`)
    }
    if (entries.length > 0 && plan.config.type !== "local") throw new Error("Only a local server reads variables")
    const environment = Object.fromEntries(
      entries.map(([variable]) => [variable, `{file:${path.join(FindInstalled.secretsDir(card.name), variable)}}`]),
    )
    const definition = entries.length > 0 ? { ...plan.config, environment } : plan.config
    const updated = applyEdits(
      text,
      modify(text, ["mcp", "servers", card.name], definition, {
        formattingOptions: { tabSize: 2, insertSpaces: true },
      }),
    )
    if (entries.length > 0) {
      fs.mkdirSync(FindInstalled.secretsDir(card.name), { recursive: true, mode: 0o700 })
      for (const [variable, value] of entries)
        fs.writeFileSync(path.join(FindInstalled.secretsDir(card.name), variable), value, { mode: 0o600 })
    }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, updated.endsWith("\n") ? updated : `${updated}\n`)
    // Admitted by name only: it is pinned as it is the first time it loads (trust on first use, `X2`).
    ExtensionManifest.admit("mcp", card.name, input.by)
    FindInstalled.record({
      at: Date.now(),
      action: "placed",
      kind: "mcp",
      name: card.name,
      path: file,
      by: input.by,
      source: { url: card.sourceUrl, config: plan.config },
    })
    return { id: card.id, kind: card.kind, name: card.name, path: file } satisfies Placed
  })
