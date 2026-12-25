export * as FindInstalled from "./installed.js"

import fs from "fs"
import path from "path"
import { Effect } from "effect"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"
import { ExtensionManifest } from "../extension-manifest.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { InstallError } from "./error.js"
import type { McpPlan } from "./mcp-plan.js"

/**
 * What `place` put on this machine, kept as an append-only list in the harness home (`F10`). Uninstall only touches what is
 * listed here, so a skill or server the person added by hand is never removed through `/find`. Nothing is deleted: a removed
 * skill folder, a removed config entry and its secrets move to the archive next to the list, and the list keeps the history.
 */
export interface Entry {
  readonly at: number
  readonly action: "placed" | "removed"
  readonly kind: "skill" | "mcp" | "plugin"
  readonly name: string
  /** The `SKILL.md` for a skill, the config file for a server. */
  readonly path: string
  readonly by: string
  readonly source?: { readonly url: string; readonly commit?: string; readonly digest?: string; readonly config?: McpPlan.Config }
  /** Where the version this one replaced is kept, for a rollback. */
  readonly previous?: string
  /** What was in that folder when it was archived; only the same content is put back. */
  readonly previousDigest?: string
}

const file = () => path.join(OrchestrationHome.dir(), "find-installed.jsonl")
const archiveDir = () => path.join(OrchestrationHome.dir(), "archive", "uninstalled")
export const secretsDir = (name: string) => path.join(OrchestrationHome.dir(), "secrets", name)

export const record = (entry: Entry) => {
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  fs.appendFileSync(file(), `${JSON.stringify(entry)}\n`)
}

/** Moves a placed folder into the archive and says where it went. */
export const archive = (kind: Entry["kind"], name: string, folder: string) => {
  const target = path.join(archiveDir(), `${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomUUID().slice(0, 8)}-${kind}-${name}`, "skill")
  fs.mkdirSync(path.dirname(target), { recursive: true })
  move(folder, target)
  return target
}

/** Copies an archived folder back; the archive keeps its own copy. */
export const restore = (archived: string, folder: string) => fs.cpSync(archived, folder, { recursive: true })

/** The record of the version now archived at `archived`: the last one placed before the install that archived it. */
export const earlier = (kind: Entry["kind"], name: string, archived: string): Partial<Entry> => {
  const all = history().filter((entry) => entry.kind === kind && entry.name === name && entry.action === "placed")
  return all[all.findIndex((entry) => entry.previous === archived) - 1] ?? {}
}

const history = (): ReadonlyArray<Entry> =>
  fs.existsSync(file()) ? fs.readFileSync(file(), "utf8").split("\n").flatMap((line) => (line.trim() === "" ? [] : [JSON.parse(line) as Entry])) : []

/** Everything placed and not removed since, newest placement per name. */
export const list = (): ReadonlyArray<Entry> => {
  const latest = new Map<string, Entry>()
  for (const entry of history()) {
    const key = `${entry.kind}:${entry.name}`
    if (entry.action === "removed") latest.delete(key)
    else latest.set(key, entry)
  }
  return [...latest.values()]
}

/** The `plugins` list of a config text; a file that is not a config is refused rather than rewritten. */
export const plugins = (text: string, file: string): ReadonlyArray<unknown> => {
  const errors: ParseError[] = []
  const config: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length > 0 || typeof config !== "object" || config === null || Array.isArray(config)) throw new Error(`${file} is not a valid config file`)
  const listed = "plugins" in config ? config.plugins : []
  if (!Array.isArray(listed)) throw new Error(`"plugins" in ${file} is not a list`)
  return listed
}

/** The package an entry of that list names, without its version. */
export const pluginName = (entry: unknown) => {
  const spec = typeof entry === "string" ? entry : typeof entry === "object" && entry !== null && "package" in entry ? String(entry.package) : ""
  return spec.replace(/(?<=.)@[^@/]*$/, "")
}

export const remove = (
  kind: "skill" | "mcp" | "plugin",
  name: string,
  input: { readonly by: string; readonly configDir: string },
) =>
  Effect.try({
    try: () => {
      const entry = list().find((item) => item.kind === kind && item.name === name)
      if (!entry) throw new Error(`${kind} "${name}" was not installed through find, so it is not removed here`)
      const stamp = new Date().toISOString().replace(/[:.]/g, "-")
      const archive = path.join(archiveDir(), `${stamp}-${kind}-${name.replaceAll("/", "-")}`)
      fs.mkdirSync(archive, { recursive: true })
      if (kind === "skill") {
        const folder = path.dirname(entry.path)
        if (path.dirname(folder) !== path.join(input.configDir, "skills"))
          throw new Error(`${folder} is not a skill folder under ${input.configDir}`)
        move(folder, path.join(archive, "skill"))
      } else if (kind === "plugin") {
        const text = fs.readFileSync(entry.path, "utf8")
        const kept = plugins(text, entry.path).filter((item) => pluginName(item) !== name)
        fs.writeFileSync(path.join(archive, "config-before.jsonc"), text)
        fs.writeFileSync(entry.path, applyEdits(text, modify(text, ["plugins"], kept, { formattingOptions: { tabSize: 2, insertSpaces: true } })))
      } else {
        const text = fs.readFileSync(entry.path, "utf8")
        const edits = modify(text, ["mcp", "servers", name], undefined, {
          formattingOptions: { tabSize: 2, insertSpaces: true },
        })
        fs.writeFileSync(path.join(archive, "config-before.jsonc"), text)
        fs.writeFileSync(entry.path, applyEdits(text, edits))
        if (fs.existsSync(secretsDir(name))) move(secretsDir(name), path.join(archive, "secrets"))
      }
      ExtensionManifest.revoke(kind, name, input.by)
      record({ ...entry, at: Date.now(), action: "removed", by: input.by })
      return { archive }
    },
    catch: (cause) => new InstallError({ message: cause instanceof Error ? cause.message : String(cause) }),
  })

// A rename cannot cross file systems; then the folder is copied whole before the original goes.
function move(from: string, to: string) {
  try {
    fs.renameSync(from, to)
  } catch (cause) {
    if (!(cause instanceof Error) || !("code" in cause) || cause.code !== "EXDEV") throw cause
    fs.cpSync(from, to, { recursive: true })
    fs.rmSync(from, { recursive: true })
  }
}
