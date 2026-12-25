export * as SkillRuntimes from "./runtime.js"

import fs from "fs/promises"
import path from "path"
import { Context, Effect, Layer } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"

/**
 * The installed dependencies of one skill version (`X16`). The skill text is covered by its content hash, but the packages
 * its scripts import are not part of that text, so they are installed once per hash under the data folder and reused by every
 * session that loads that version. A changed skill has a new hash and so builds a new runtime. A skill with no
 * `requirements.txt` or `package.json` has none.
 */
export interface Runtime {
  readonly kind: "python" | "node"
  readonly directory: string
  /** Variables for a shell the skill's scripts run in: the runtime's tools first on PATH. */
  readonly env: Readonly<Record<string, string>>
}

export interface Interface {
  /** Build the runtime for this skill version unless it is already built, and remember it for the session. A failed build is reported and leaves nothing behind. */
  readonly ensure: (input: { readonly sessionID: string; readonly skillDirectory: string; readonly hash: string }) => Effect.Effect<Runtime | undefined, Error>
  /** The runtimes the session has loaded, as one environment to merge into its shell (later loads win on a clash). */
  readonly env: (sessionID: string) => Effect.Effect<Readonly<Record<string, string>>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SkillRuntimes") {}

const BUILD_TIMEOUT = 5 * 60_000
const READY = "ready"

const exists = (file: string) => fs.stat(file).then(() => true, () => false)

const run = async (command: string[], cwd: string) => {
  const proc = Bun.spawn(command, { env: process.env, cwd, stdout: "pipe", stderr: "pipe", timeout: BUILD_TIMEOUT })
  const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
  if (code !== 0) throw new Error(`${command.join(" ")} failed (${code}): ${err.trim().slice(-400)}`)
}

const environment = (kind: Runtime["kind"], directory: string): Runtime["env"] =>
  kind === "python"
    ? { VIRTUAL_ENV: path.join(directory, "venv"), PATH: path.join(directory, "venv", "bin") }
    : { NODE_PATH: path.join(directory, "node_modules"), PATH: path.join(directory, "node_modules", ".bin") }

const NAME = String.raw`[A-Za-z0-9][\w.-]*(?: *\[[\w ,.-]*\])?`
const VERSION = String.raw`(?:===|[<>=!~]=|<|>) *[\w.*+!-]+`
const VERSIONS = String.raw`${VERSION}(?: *, *${VERSION})*`
// A dash after a space would start an option, so a marker may not hold one.
const MARKER = String.raw`;(?: (?!-)|[\w.,'"<>=!~()])*`
const HASH = String.raw` --hash=sha(?:256|384|512):[0-9a-f]+`
const REQUIREMENT = new RegExp(`^${NAME} *(?:${VERSIONS}|\\( *${VERSIONS} *\\))? *(?:${MARKER})?(?:${HASH})*$`)

/**
 * The packages a requirements.txt asks for, one per line, or the first line that is more than a name, a version, a marker and
 * hashes. Options can turn source builds back on, and a URL or path names code no index vetted; either would run a package's own
 * code while it installs. Installers split lines on more characters than a newline, so every one of them ends a line here too.
 */
export const requirements = (text: string): { readonly lines: ReadonlyArray<string>; readonly unsafe?: string } => {
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\\\r?\n/g, " ")
    .split(/[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)
    .map((line) => line.replace(/(^|\s)#.*$/, "").replace(/[ \t]+/g, " ").trim())
    .filter((line) => line !== "")
  const unsafe = lines.find((line) => !REQUIREMENT.test(line))
  return unsafe === undefined ? { lines } : { lines: [], unsafe }
}

export const build = async (root: string, skillDirectory: string, hash: string): Promise<Runtime | undefined> => {
  const kind = (await exists(path.join(skillDirectory, "requirements.txt"))) ? "python" : (await exists(path.join(skillDirectory, "package.json"))) ? "node" : undefined
  if (!kind) return undefined
  const wanted = kind === "python" ? requirements(await Bun.file(path.join(skillDirectory, "requirements.txt")).text()) : undefined
  if (wanted?.unsafe) throw new Error(`requirements.txt may only name packages and versions; "${wanted.unsafe}" is neither`)
  const directory = path.join(root, hash.replace(/[^\w.-]+/g, "_"))
  const runtime: Runtime = { kind, directory, env: environment(kind, directory) }
  if (await exists(path.join(directory, READY))) return runtime
  // A venv records its own path, so it is built where it stays. A directory without the marker is a build that died.
  await fs.rm(directory, { recursive: true, force: true })
  await fs.mkdir(directory, { recursive: true })
  // The installer reads the lines that were checked, never the original file.
  const list = path.join(directory, "requirements.txt")
  if (wanted) await Bun.write(list, `${wanted.lines.join("\n")}\n`)
  await (kind === "python"
    ? // Wheels only: building a source package runs its code before anyone allowed it to run.
      Bun.which("uv")
      ? run(["uv", "venv", "--quiet", "venv"], directory).then(() =>
          run(["uv", "pip", "install", "--quiet", "--only-binary", ":all:", "--python", path.join(directory, "venv", "bin", "python"), "-r", list], directory),
        )
      : run(["python3", "-m", "venv", "venv"], directory).then(() =>
          run([path.join(directory, "venv", "bin", "pip"), "install", "--quiet", "--only-binary", ":all:", "-r", list], directory),
        )
    : Promise.all(
        ["package.json", "bun.lock", "bun.lockb", "package-lock.json"].map(async (file) => {
          if (await exists(path.join(skillDirectory, file))) await fs.copyFile(path.join(skillDirectory, file), path.join(directory, file))
        }),
      ).then(() => run(["bun", "install", "--silent", "--ignore-scripts"], directory))
  ).catch(async (error) => {
    await fs.rm(directory, { recursive: true, force: true })
    throw error
  })
  await Bun.write(path.join(directory, READY), String(Date.now()))
  return runtime
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const root = path.join((yield* Global.Service).data, "skill-runtime")
    const loaded = new Map<string, Map<string, Runtime>>()
    // shortcut: builds of one hash are serialised inside this process only; two processes first-loading the same new version
    // may build it twice and one removes the other's half-built folder. Add a lock file when that shows up.
    const building = new Map<string, Promise<Runtime | undefined>>()
    return Service.of({
      ensure: (input) =>
        Effect.tryPromise({
          try: async () => {
            const key = input.hash
            const pending = building.get(key) ?? build(root, input.skillDirectory, input.hash).finally(() => building.delete(key))
            building.set(key, pending)
            const runtime = await pending
            if (runtime) loaded.set(input.sessionID, new Map([...(loaded.get(input.sessionID) ?? []), [input.hash, runtime]]))
            return runtime
          },
          catch: (error) => (error instanceof Error ? error : new Error(String(error))),
        }),
      env: (sessionID) =>
        Effect.sync(() => {
          const runtimes = [...(loaded.get(sessionID)?.values() ?? [])]
          return {
            ...Object.assign({}, ...runtimes.map((runtime) => runtime.env)),
            ...(runtimes.length === 0 ? {} : { PATH: runtimes.map((runtime) => runtime.env.PATH).toReversed().join(":") }),
          }
        }),
    })
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Global.node] })
