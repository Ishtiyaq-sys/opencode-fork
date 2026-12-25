export * as SkillSource from "./skill-source.js"

import { createHash } from "crypto"
import fs from "fs"
import path from "path"
import { Effect, Option, Schema } from "effect"
import { ExtensionScan } from "../extension-scan.js"
import { SkillManifest } from "../skill-pool/manifest.js"
import { SkillRuntimes } from "../skill-runtime/runtime.js"
import type { FindAdapters } from "./adapters.js"
import { InstallError } from "./error.js"

/** A skill's whole folder in memory: every file it ships, by its path inside the folder. Nothing is written or run here. */
export interface Folder {
  /** The commit it was read at, or `local`. */
  readonly commit: string
  /** The skill's own address, when it was found inside a repository that was named as a whole. */
  readonly url?: string
  readonly files: ReadonlyMap<string, File>
}
export interface File {
  readonly bytes: Uint8Array
  readonly executable: boolean
}
export type Finding = { readonly severity: "block" | "warn"; readonly kind: string; readonly detail: string }

const MAX_FILES = 200
const MAX_BYTES = 5 * 1024 * 1024
const SKIPPED = new Set([".git", "node_modules", ".venv", "__pycache__"])
const GITHUB = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:\/tree\/([^/\s]+)\/([^\s#?]+?))?\/?$/
const fail = (message: string) => new InstallError({ message })
const skipped = (file: string) => file.split("/").some((part) => SKIPPED.has(part))

const Commit = Schema.fromJsonString(Schema.Struct({ sha: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)) }))
const Tree = Schema.fromJsonString(
  Schema.Struct({
    truncated: Schema.optional(Schema.Boolean),
    tree: Schema.Array(Schema.Struct({ path: Schema.String, mode: Schema.String, type: Schema.String, sha: Schema.String, size: Schema.optional(Schema.Number) })),
  }),
)
const Blob = Schema.fromJsonString(Schema.Struct({ content: Schema.String, encoding: Schema.Literal("base64") }))

/** Git's own name for a file's content, so what was downloaded is provably what the commit holds. */
const gitSha = (bytes: Uint8Array) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")

export const github = (url: string, input: { readonly fetcher: FindAdapters.Fetcher; readonly githubToken?: string; readonly name?: string }) =>
  Effect.gen(function* () {
    const match = GITHUB.exec(url)
    if (!match) return yield* fail("Only skills hosted on GitHub, or in a folder on this machine, can be installed here.")
    const [, owner, repo, ref = "HEAD", named = ""] = match
    const api = `https://api.github.com/repos/${owner}/${repo}`
    const headers = { accept: "application/vnd.github+json", ...(input.githubToken ? { authorization: `Bearer ${input.githubToken}` } : {}) }
    const get = (target: string, extra: Readonly<Record<string, string>>) =>
      input.fetcher(target, extra).pipe(
        Effect.mapError((error) => fail(error.message)),
        Effect.flatMap((response) => (response.status === 200 ? Effect.succeed(response.body) : Effect.fail(fail(`${target} answered HTTP ${response.status}`)))),
      )
    const json = <A>(schema: Schema.Codec<A, string>, target: string) =>
      get(target, headers).pipe(
        Effect.flatMap((body) => Option.match(Schema.decodeUnknownOption(schema)(body), { onNone: () => Effect.fail(fail(`GitHub gave an unreadable answer for ${target}.`)), onSome: Effect.succeed })),
      )
    // The commit is resolved once, so what is scanned is exactly what is placed, and later pushes change nothing.
    const commit = (yield* json(Commit, `${api}/commits/${encodeURIComponent(ref)}`)).sha
    const listing = yield* json(Tree, `${api}/git/trees/${commit}?recursive=1`)
    if (listing.truncated) return yield* fail("The repository is too large to list; name the skill's own folder.")
    const rawUrl = (file: string) => `https://raw.githubusercontent.com/${owner}/${repo}/${commit}/${file.split("/").map(encodeURIComponent).join("/")}`
    const folder = named || (yield* locate(listing.tree.filter((entry) => entry.type === "blob").map((entry) => entry.path), input.name, (file) => get(rawUrl(file), {})))
    const prefix = folder ? `${folder}/` : ""
    const entries = listing.tree.flatMap((entry) => (entry.type !== "tree" && entry.path.startsWith(prefix) ? [{ ...entry, file: entry.path.slice(prefix.length) }] : [])).filter((entry) => !skipped(entry.file))
    const link = entries.find((entry) => entry.type !== "blob" || entry.mode === "120000")
    if (link) return yield* fail(`${link.file} is a link or a submodule, which a skill folder may not hold.`)
    yield* limits(entries.map((entry) => ({ file: entry.file, size: entry.size ?? 0 })))
    const files = yield* Effect.forEach(
      entries,
      (entry) =>
        Effect.gen(function* () {
          const raw = new TextEncoder().encode(yield* get(rawUrl(entry.path), {}))
          // A binary file does not survive being read as text; its blob carries it as base64.
          const bytes = gitSha(raw) === entry.sha ? raw : new Uint8Array(Buffer.from((yield* json(Blob, `${api}/git/blobs/${entry.sha}`)).content, "base64"))
          if (gitSha(bytes) !== entry.sha) return yield* fail(`${entry.file} does not match the commit it was read from.`)
          return [entry.file, { bytes, executable: entry.mode === "100755" }] as const
        }),
      { concurrency: 6 },
    )
    return { commit, ...(folder && !named ? { url: `https://github.com/${owner}/${repo}/tree/${ref}/${folder}` } : {}), files: new Map(files) } satisfies Folder
  })

/** Which folder of a repository holds the skill: its root, the folder of that name, or the one whose SKILL.md says that name. */
const locate = (paths: ReadonlyArray<string>, name: string | undefined, read: (file: string) => Effect.Effect<string, InstallError>) =>
  Effect.gen(function* () {
    const found = paths
      .filter((file) => file === "SKILL.md" || (file.endsWith("/SKILL.md") && !skipped(file)))
      .map((file) => path.posix.dirname(file))
      .toSorted((a, b) => a.length - b.length)
    if (found.length === 0) return ""
    const wanted = name?.toLowerCase()
    const same = found.find((folder) => path.posix.basename(folder).toLowerCase() === wanted)
    if (same) return same
    if (found.includes(".")) return ""
    if (found.length === 1) return found[0]!
    const titled = wanted
      ? yield* Effect.forEach(found, (folder) => read(`${folder}/SKILL.md`).pipe(Effect.map((text) => ({ folder, name: /^name:\s*["']?([^"'\r\n]+)/m.exec(text)?.[1]?.trim().toLowerCase() }))), { concurrency: 6 })
      : []
    const match = titled.find((item) => item.name === wanted)
    if (match) return match.folder
    return yield* fail(`The repository holds ${found.length} skills and none is called "${name ?? ""}". Name one by its folder: ${found.join(", ")}`)
  })

export const local = (folder: string) =>
  Effect.try({
    try: (): Folder => {
      if (!path.isAbsolute(folder)) throw new Error("Give the folder's full path.")
      const root = fs.realpathSync(folder)
      if (!fs.existsSync(path.join(root, "SKILL.md"))) throw new Error("The folder has no SKILL.md.")
      const names = walk(root)
      const over = excess(names.map((entry) => ({ file: entry.file, size: entry.stat.size })))
      if (over) throw new Error(over)
      return { commit: "local", files: new Map(names.map((entry) => [entry.file, { bytes: new Uint8Array(fs.readFileSync(path.join(root, entry.file))), executable: (entry.stat.mode & 0o111) !== 0 }])) }
    },
    catch: (cause) => fail(cause instanceof Error ? cause.message : String(cause)),
  })

/** Every file under a folder, stopping once there are too many, so naming a home directory cannot hold the server up. */
const walk = (root: string) => {
  const found: Array<{ readonly file: string; readonly stat: fs.Stats }> = []
  const folders = [""]
  let seen = 0
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    for (const entry of fs.readdirSync(path.join(root, folder), { withFileTypes: true })) {
      const file = path.posix.join(folder, entry.name)
      if (skipped(file)) continue
      if (++seen > MAX_FILES * 2) throw new Error(`The folder holds too many files; a skill may ship ${MAX_FILES}. Name the skill's own folder.`)
      if (entry.isDirectory()) folders.push(file)
      else if (!entry.isFile()) throw new Error(`${file} is a link or a special file, which a skill folder may not hold.`)
      else found.push({ file, stat: fs.statSync(path.join(root, file)) })
    }
  }
  return found
}

const excess = (files: ReadonlyArray<{ readonly file: string; readonly size: number }>) => {
  const unsafe = files.find((entry) => path.posix.normalize(entry.file) !== entry.file || entry.file.startsWith("../") || path.isAbsolute(entry.file) || entry.file.includes("\\"))
  if (unsafe) return `${unsafe.file} is not a safe file name.`
  if (!files.some((entry) => entry.file === "SKILL.md")) return "The folder has no SKILL.md."
  if (files.length > MAX_FILES) return `The folder holds ${files.length} files; a skill may ship ${MAX_FILES}. Name the skill's own folder.`
  if (files.reduce((sum, entry) => sum + entry.size, 0) > MAX_BYTES) return "The folder is larger than 5 MB."
  return undefined
}
const limits = (files: ReadonlyArray<{ readonly file: string; readonly size: number }>) => {
  const over = excess(files)
  return over ? Effect.fail(fail(over)) : Effect.void
}

export const text = (file: File | undefined) => (file && !file.bytes.includes(0) ? new TextDecoder().decode(file.bytes) : undefined)

/** One hash over every file's path, content and executable bit. */
export const digest = (files: Folder["files"]) => {
  const hash = createHash("sha256")
  for (const [file, item] of [...files].toSorted(([a], [b]) => (a < b ? -1 : 1))) hash.update(`${file}\0${item.executable ? "x" : "-"}\0${createHash("sha256").update(item.bytes).digest("hex")}\n`)
  return hash.digest("hex")
}

/** Everything a person should know before the folder is placed. Words a model will read can block; code only warns, except for hidden characters. */
export const inspect = (folder: Folder, knownHosts: ReadonlyArray<string>) => {
  const manifest = SkillManifest.parse(text(folder.files.get("SKILL.md")) ?? "")
  const findings = [...folder.files].flatMap(([file, item]): ReadonlyArray<Finding> => {
    const body = text(item)
    if (body === undefined) return item.executable || /\.(so|dll|dylib|exe|node|wasm|pyc)$/i.test(file) ? [{ severity: "warn", kind: "binary-file", detail: `${file} is compiled code nobody can read here` }] : []
    const prose = /\.(md|mdx|txt|rst)$/i.test(file)
    return ExtensionScan.scan(body, { knownHosts }).map((finding) => ({
      ...finding,
      severity: finding.severity === "block" && !prose && finding.kind !== "hidden-unicode" ? ("warn" as const) : finding.severity,
      detail: file === "SKILL.md" ? finding.detail : `${file}: ${finding.detail}`,
    }))
  })
  const runtime = folder.files.has("requirements.txt") ? ("python" as const) : folder.files.has("package.json") ? ("node" as const) : undefined
  const unsafe = runtime === "python" ? SkillRuntimes.requirements(text(folder.files.get("requirements.txt")) ?? "\0").unsafe : undefined
  return {
    manifest,
    runtime,
    findings: [
      ...(unsafe ? [{ severity: "block" as const, kind: "requirements", detail: `requirements.txt may only name packages and versions; "${unsafe}" is neither` }] : []),
      ...manifest.problems.map((detail) => ({ severity: "block" as const, kind: "manifest", detail })), ...findings],
    notes: [
      ...(manifest.requires.skills.length > 0 ? [`Builds on the skills ${manifest.requires.skills.join(", ")}; it is not allocated until they are installed.`] : []),
      ...(manifest.requires.capabilities.length > 0 ? [`Uses the capabilities ${manifest.requires.capabilities.join(", ")}.`] : []),
      ...(runtime ? [`Installs its ${runtime === "python" ? "Python packages with uv" : "packages with bun"} in a private folder; no install script runs.`] : []),
    ],
  }
}

export const write = (directory: string, files: Folder["files"]) => {
  for (const [file, item] of files) {
    const target = path.join(directory, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, item.bytes, { mode: item.executable ? 0o755 : 0o644 })
  }
}
