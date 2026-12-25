export * as ProjectPlugins from "./project-plugins.js"

import { createHash } from "crypto"
import fs from "fs"
import path from "path"
import { Option, Schema } from "effect"
import { OrchestrationHome } from "../orchestration/home.js"

/**
 * A project's own plugins run inside OpenCode with the person's rights, so each one waits until the person approves it. The
 * approval is for its contents: a changed plugin asks again. The switch and the approvals live in the harness home, where
 * neither a project's config nor a task can write them.
 */
const Settings = Schema.Struct({
  ask: Schema.Boolean,
  approved: Schema.Record(Schema.String, Schema.Struct({ target: Schema.String, at: Schema.Number })),
})

export interface Waiting {
  readonly directory: string
  readonly target: string
  readonly digest: string
}

const waitingPlugins = new Map<string, Waiting>()
const listeners = new Set<() => void>()

/** Calls back after an approval or a change of the switch in this process. Returns the way to stop. */
export const onChange = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const file = () => path.join(OrchestrationHome.dir(), "project-plugins.json")

/** A missing or unreadable file asks and approves nothing. */
const read = (): typeof Settings.Type => {
  try {
    return Option.getOrThrow(Schema.decodeUnknownOption(Schema.fromJsonString(Settings))(fs.readFileSync(file(), "utf8")))
  } catch {
    return { ask: true, approved: {} }
  }
}

const write = (next: typeof Settings.Type) => {
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  const temp = `${file()}.${process.pid}.tmp`
  fs.writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600 })
  fs.renameSync(temp, file())
  for (const listener of listeners) listener()
}

export const asks = () => read().ask

export const setAsk = (ask: boolean) => write({ ...read(), ask })

/** The plugins in this process that wait for the person, for one project folder. */
export const waiting = (directory: string) => [...waitingPlugins.values()].filter((item) => item.directory === directory)

/** Approves a waiting plugin as it was when it was held. False when nothing with this digest waits. */
export const approve = (digest: string) => {
  const item = [...waitingPlugins.values()].find((entry) => entry.digest === digest)
  if (!item) return false
  const before = read()
  write({ ...before, approved: { ...before.approved, [digest]: { target: item.target, at: Date.now() } } })
  return true
}

/** Drops what waits for a project folder, when it closes. */
export const forget = (directory: string) => {
  for (const [key, item] of waitingPlugins) if (item.directory === directory) waitingPlugins.delete(key)
}

const HELD = "This plugin comes with the project and waits for your approval. Run /project-plugins to look at it."

/** Whether a listed plugin is only waiting for the person, and did not fail. */
export const held = (state: { readonly status: string; readonly error?: string }) => state.status === "failed" && state.error === HELD

/** Why a project's plugin may not load yet, or undefined when it may. */
export const check = (input: { readonly directory: string; readonly target: string; readonly options: unknown }) => {
  const key = `${input.directory}\0${input.target}`
  const settings = read()
  // For automation, where nobody can answer. Only the environment sets it, never a project.
  if (process.env.OPENCODE_PROJECT_PLUGINS === "allow" || !settings.ask) {
    waitingPlugins.delete(key)
    return undefined
  }
  const digest = fingerprint(input.target, input.options)
  if (Object.hasOwn(settings.approved, digest)) {
    waitingPlugins.delete(key)
    return undefined
  }
  waitingPlugins.set(key, { directory: input.directory, target: input.target, digest })
  return HELD
}

/** Whether a config folder belongs to the project at `directory` or a folder above it, and not to the person's own config. */
export const fromProject = (input: {
  readonly source: string | undefined
  readonly directory: string
  readonly own: ReadonlyArray<string>
}) => {
  if (!input.source) return false
  const source = real(input.source)
  if (input.own.some((dir) => within(source, real(dir)))) return false
  const owner = path.basename(source) === ".opencode" ? path.dirname(source) : source
  return within(real(input.directory), owner)
}

const within = (child: string, parent: string) => {
  const relative = path.relative(parent, child)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

const real = (target: string) => {
  try {
    return fs.realpathSync(target)
  } catch {
    return path.resolve(target)
  }
}

const SKIP = new Set(["node_modules", ".git"])
const SOURCE = /\.[cm]?[jt]sx?$/
const IMPORT = /(?:\bfrom|\bimport|\brequire)\s*\(?\s*["'`](\.{1,2}\/[^"'`]+)["'`]/g

/**
 * One hash over a plugin's options, every file in it, and every file those import by a relative path. A package is known by its spec.
 * shortcut: installed packages (`node_modules`) and paths built at run time are not followed; hash those too if a plugin is ever
 * attacked that way.
 */
const fingerprint = (target: string, options: unknown) => {
  const hash = createHash("sha256").update(JSON.stringify([target, options ?? {}]))
  if (!path.isAbsolute(target)) return hash.digest("hex")
  const seen = new Set<string>()
  const queue = [target]
  const contents: [string, string][] = []
  for (let item = queue.pop(); item !== undefined; item = queue.pop()) {
    const resolved = real(item)
    if (seen.has(resolved)) continue
    seen.add(resolved)
    const info = fs.statSync(resolved, { throwIfNoEntry: false })
    if (info?.isDirectory()) {
      queue.push(...fs.readdirSync(resolved).filter((name) => !SKIP.has(name)).map((name) => path.join(resolved, name)))
      continue
    }
    if (!info?.isFile()) continue
    const bytes = fs.readFileSync(resolved)
    contents.push([resolved, createHash("sha256").update(bytes).digest("hex")])
    if (!SOURCE.test(resolved)) continue
    for (const match of bytes.toString("utf8").matchAll(IMPORT)) {
      const found = resolveImport(path.resolve(path.dirname(resolved), match[1]!))
      if (found) queue.push(found)
    }
  }
  return hash.update(JSON.stringify(contents.toSorted(([a], [b]) => (a < b ? -1 : 1)))).digest("hex")
}

const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs", ".cts", ".cjs", ".json"]

/** The file an import names: as written, with an extension, the TypeScript source of a `.js` name, or a folder's index. */
const resolveImport = (target: string) =>
  [
    target,
    ...EXTENSIONS.map((extension) => target + extension),
    ...EXTENSIONS.map((extension) => target.replace(/\.[cm]?jsx?$/, "") + extension),
    ...EXTENSIONS.map((extension) => path.join(target, `index${extension}`)),
  ].find((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile())
