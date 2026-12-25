export * as OrchestrationWorkspace from "./workspace.js"

import fs from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import type { AppProcess } from "@opencode/util/process"
import { OrchestrationFanout } from "./fanout.js"
import { OrchestrationGuard } from "./guard.js"

/**
 * The project side of a specialist's boot context and its self-healing (`H6.3`, `.odt` sections 3, 4 and 6):
 *  - a compact Global Project Snapshot (`ARCH.md` when the project keeps one, otherwise a generated summary);
 *  - a per-role memory file each specialist grows as it finishes work in this project;
 *  - `LESSONS.md`, a human-readable mirror of the path-tagged lessons;
 *  - rollback of a failed node's changes to the state before it started.
 * Memory files live under `<git common dir>/opencode-agent/`, so they persist with the repository but never appear in its
 * history or working tree.
 */

/** Showing less than the whole is a choice about the prompt, never a loss: what is not shown stays on disk, with its path. */
export const SNAPSHOT_CHARS = 60000
export const ROLE_ENTRIES = 12
export const OUTPUT_LINES = 60

/**
 * Disposable paths: the configured disposable directories (experiments, benchmark runs, temp files) and any log file. They
 * are never shown to a model as part of the project, so a throwaway script cannot be mistaken for architecture. Only
 * `ARCH.md` and `INDEX.json` describe the project.
 */
export const ephemeral = (relative: string, roots: ReadonlyArray<string> = OrchestrationGuard.DEFAULT_DISPOSABLE) => {
  const clean = path.normalize(relative)
  return roots.includes(clean.split(path.sep)[0] ?? "") || clean.endsWith(".log")
}

/** `<git common dir>/opencode-agent`, shared by every worktree of the repository; undefined outside a repository. */
export const memoryDir = (proc: AppProcess.Interface, directory: string) =>
  OrchestrationFanout.git(proc, directory, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).pipe(
    Effect.map((output) => (output.exitCode === 0 ? path.join(output.stdout.trim(), "opencode-agent") : undefined)),
    Effect.orElseSucceed(() => undefined),
  )

const read = (file: string) => fs.readFile(file, "utf8").catch(() => undefined)

/**
 * The project at a glance: `ARCH.md` when present; otherwise the README's opening, the manifest and the layout. An
 * `ARCH.md` over `budget` is shown as an outline (every heading with its first line), so the whole document stays
 * visible in shape and the node reads the file for any section it needs.
 */
export const snapshot = (directory: string, budget = SNAPSHOT_CHARS, memory?: string, roots?: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    // The project's own ARCH.md wins; otherwise the one reconciliation refreshed after human commits (see `reconcile`).
    const arch = (await read(path.join(directory, "ARCH.md")) ?? (memory ? await read(path.join(memory, "ARCH.md")) : undefined))?.trim()
    if (arch) return arch.length <= budget ? arch : outline(arch, budget)
    const readme = (await read(path.join(directory, "README.md")))?.split("\n").slice(0, 20).join("\n").trim()
    const manifest = await read(path.join(directory, "package.json"))
    const pkg = manifest ? (JSON.parse(manifest) as { name?: string; scripts?: Record<string, string> }) : undefined
    const entries = (await fs.readdir(directory, { withFileTypes: true }).catch(() => []))
      .filter((entry) => !entry.name.startsWith(".") && entry.name !== "node_modules" && !ephemeral(entry.name, roots))
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .slice(0, 40)
      .map((entry) => `${entry.name}${entry.isDirectory() ? "/" : ""}`)
    return [
      readme ? `README:\n${readme}` : undefined,
      pkg ? `Package ${pkg.name ?? ""}; scripts: ${Object.entries(pkg.scripts ?? {}).map(([name, run]) => `${name}=${run}`).join(", ") || "none"}` : undefined,
      entries.length > 0 ? `Top level: ${entries.join(" ")}` : undefined,
    ]
      .filter((part): part is string => part !== undefined)
      .join("\n\n")
  }).pipe(Effect.orElseSucceed(() => ""))

/**
 * Startup drift check: the orchestrator never commits to the working branch, so a `HEAD` that moved since the last run
 * means a person committed while it was offline. The files they changed are announced to every role memory, and the
 * generated snapshot (`<memory>/ARCH.md`, used only when the project keeps no `ARCH.md` of its own) is rebuilt. The
 * project's own `ARCH.md` is never rewritten. Returns the drift, or undefined when there is none.
 */
export const reconcile = (proc: AppProcess.Interface, directory: string, memory: string | undefined, roots?: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (memory === undefined) return undefined
    const head = (yield* OrchestrationFanout.git(proc, directory, ["rev-parse", "--verify", "-q", "HEAD"])).stdout.trim()
    if (!head) return undefined
    const marker = path.join(memory, "last-head")
    const last = (yield* Effect.promise(() => read(marker)))?.trim()
    yield* Effect.promise(async () => {
      await fs.mkdir(memory, { recursive: true })
      await fs.writeFile(marker, `${head}\n`)
    })
    if (!last || last === head) return undefined
    // A rewritten history (rebase, reset) leaves `last` unknown: the files cannot be named, but the snapshot is still stale.
    const known = (yield* OrchestrationFanout.git(proc, directory, ["cat-file", "-e", `${last}^{commit}`])).exitCode === 0
    const changed = known
      ? (yield* OrchestrationFanout.git(proc, directory, ["diff", "--name-only", last, head])).stdout.split("\n").filter((name) => name && !ephemeral(name, roots))
      : []
    const note = `human commits ${last.slice(0, 8)}..${head.slice(0, 8)} while offline: ${changed.slice(0, 20).join(", ") || "history rewritten"}${changed.length > 20 ? ` (+${changed.length - 20} more)` : ""}`
    const roles = yield* Effect.promise(() => fs.readdir(path.join(memory, "roles")).catch(() => [] as string[]))
    yield* Effect.forEach(
      roles.filter((name) => name.endsWith(".md")),
      (name) => remember(memory, name.slice(0, -3), note),
      { discard: true },
    )
    const summary = yield* snapshot(directory, SNAPSHOT_CHARS, undefined, roots)
    yield* Effect.promise(() => fs.writeFile(path.join(memory, "ARCH.md"), `${summary}\n\n## Changed outside the orchestrator\n\n${note}\n`))
    return { from: last, to: head, changed }
  }).pipe(Effect.orElseSucceed(() => undefined))

/** Every heading with the first line under it; if even that exceeds the budget, headings alone. Never a mid-text cut. */
const outline = (text: string, budget: number) => {
  const lines = text.split("\n")
  const fixed = "(Outline of ARCH.md; read the file for the full text of any section.)"
  const headings = lines.flatMap((line, index) =>
    /^#{1,6}\s/.test(line)
      ? [{ heading: line, first: lines.slice(index + 1).find((next) => next.trim() && !/^#{1,6}\s/.test(next))?.trim() ?? "" }]
      : [],
  )
  const withFirst = [fixed, ...headings.map((item) => (item.first ? `${item.heading}\n  ${item.first}` : item.heading))].join("\n")
  return withFirst.length <= budget ? withFirst : [fixed, ...headings.map((item) => item.heading)].join("\n")
}

const roleFile = (memory: string, nodeID: string) => path.join(memory, "roles", `${nodeID.replace(/[^\w.-]+/g, "_")}.md`)

const words = (text: string) => new Set(text.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? [])

/**
 * The entries of a role's memory most relevant to `goal` (shared words, newest first on ties), shown oldest first. The
 * file keeps every entry; when some are not shown, the last line names the file so the node can read them all.
 */
export const roleMemory = (memory: string | undefined, nodeID: string, goal = "", limit = ROLE_ENTRIES) =>
  memory === undefined
    ? Effect.succeed([] as ReadonlyArray<string>)
    : Effect.promise(async () => {
        const entries = ((await read(roleFile(memory, nodeID))) ?? "")
          .split("\n")
          .filter((line) => line.startsWith("- "))
          .map((line, order) => ({ text: line.slice(2), order }))
        if (entries.length <= limit) return entries.map((entry) => entry.text)
        const wanted = words(goal)
        const chosen = entries
          .map((entry) => ({ ...entry, score: [...words(entry.text)].filter((word) => wanted.has(word)).length }))
          .toSorted((a, b) => b.score - a.score || b.order - a.order)
          .slice(0, limit)
          .toSorted((a, b) => a.order - b.order)
          .map((entry) => entry.text)
        return [...chosen, `(${entries.length - limit} more entries in ${roleFile(memory, nodeID)})`]
      })

/** Appends one line to a role's memory. The file keeps every entry; `roleMemory` decides which to show. */
export const remember = (memory: string | undefined, nodeID: string, line: string) =>
  memory === undefined
    ? Effect.void
    : Effect.promise(async () => {
        const file = roleFile(memory, nodeID)
        await fs.mkdir(path.dirname(file), { recursive: true })
        const lines = ((await read(file)) ?? `# Role memory: ${nodeID}\n`).split("\n").filter((item) => item.startsWith("- "))
        const next = [...lines, `- ${new Date().toISOString().slice(0, 10)} ${line.replace(/\s+/g, " ").trim()}`]
        await fs.writeFile(file, `# Role memory: ${nodeID}\n\n${next.join("\n")}\n`)
      })

/** Rewrites `LESSONS.md` from the active lessons, newest first, each tagged with its paths. */
export const writeLessons = (
  memory: string | undefined,
  lessons: ReadonlyArray<{ readonly text: string; readonly paths: ReadonlyArray<string>; readonly nodeID: string; readonly at: number }>,
) =>
  memory === undefined
    ? Effect.void
    : Effect.promise(async () => {
        await fs.mkdir(memory, { recursive: true })
        const body = lessons
          .map((lesson) => `- [paths: ${lesson.paths.join(", ") || "none"}] ${lesson.text.replace(/\s+/g, " ").slice(0, 400)} (${lesson.nodeID}, ${new Date(lesson.at).toISOString().slice(0, 10)})`)
          .join("\n")
        await fs.writeFile(
          path.join(memory, "LESSONS.md"),
          `# Lessons\n\nWhat went wrong before, tagged with the paths it is about. Outdated lessons are pruned when those paths change.\n\n${body}\n`,
        )
      })

export interface Checkpoint {
  readonly commit: string
  readonly untracked: ReadonlySet<string>
  /** `S6b`: for each untracked file inside the write scope that already existed, the git blob that holds its content. */
  readonly blobs: ReadonlyMap<string, string>
}

// A checkpoint keeps the content of untracked files in scope so a rollback can put them back; a huge file is not worth keeping.
const MAX_SAVED_UNTRACKED = 200
const MAX_SAVED_BYTES = 5_000_000

/**
 * The working tree before a node runs: `git stash create` records tracked changes as a commit without touching the tree
 * (HEAD when the tree is clean), plus the untracked files that already existed.
 */
export const checkpoint = (proc: AppProcess.Interface, directory: string, writeScope: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const head = yield* OrchestrationFanout.git(proc, directory, ["rev-parse", "--verify", "-q", "HEAD"])
    if (head.exitCode !== 0) return undefined
    const stash = (yield* OrchestrationFanout.git(proc, directory, ["stash", "create"])).stdout.trim()
    const untracked = (yield* OrchestrationFanout.git(proc, directory, ["ls-files", "--others", "--exclude-standard"])).stdout
      .split("\n")
      .filter(Boolean)
    const saved = yield* Effect.promise(async () =>
      (
        await Promise.all(
          untracked
            .filter((file) => writeScope.some((glob) => matcher(glob).test(file)))
            .slice(0, MAX_SAVED_UNTRACKED)
            .map(async (file) => ((await fs.stat(path.join(directory, file)).then((info) => info.size, () => Infinity)) <= MAX_SAVED_BYTES ? file : undefined)),
        )
      ).filter((file) => file !== undefined),
    )
    const hashes =
      saved.length === 0 ? [] : (yield* OrchestrationFanout.git(proc, directory, ["hash-object", "-w", "--", ...saved])).stdout.split("\n").filter(Boolean)
    return {
      commit: stash || head.stdout.trim(),
      untracked: new Set(untracked),
      blobs: new Map(saved.map((file, index) => [file, hashes[index]!] as const)),
    } satisfies Checkpoint
  }).pipe(Effect.orElseSucceed(() => undefined))

/** Converts a write-scope glob into a matcher (`**` crosses directories, `*` does not). */
const matcher = (glob: string) =>
  new RegExp(
    `^${glob
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*\//g, "\u0000")
      .replace(/\*\*/g, "\u0001")
      .replace(/\*/g, "[^/]*")
      .replace(/\?/g, "[^/]")
      .replace(/\u0000/g, "(?:.*/)?")
      .replace(/\u0001/g, ".*")}$`,
  )

/** What `progress` returns for a tree with no changes since the checkpoint. */
export const UNCHANGED = "unchanged"

/**
 * A fingerprint of what a node has changed since its checkpoint, content included: two calls return the same value only
 * when nothing was written in between, so a continuation is granted only for real progress.
 */
export const progress = (proc: AppProcess.Interface, directory: string, point: Checkpoint) =>
  Effect.gen(function* () {
    const diff = (yield* OrchestrationFanout.git(proc, directory, ["diff", "--binary", point.commit])).stdout
    const created = (yield* OrchestrationFanout.git(proc, directory, ["ls-files", "--others", "--exclude-standard"])).stdout
      .split("\n")
      .filter((file) => file && !point.untracked.has(file))
    if (diff === "" && created.length === 0) return UNCHANGED
    const hashes = created.length === 0 ? "" : (yield* OrchestrationFanout.git(proc, directory, ["hash-object", "--", ...created])).stdout
    return Bun.hash(`${diff}\0${created.join("\0")}\0${hashes}`).toString(36)
  }).pipe(Effect.orElseSucceed(() => UNCHANGED))

/**
 * Runs a check where it can run: `bun test packages/core/test/a.test.ts` from a monorepo root is turned into the same test
 * run inside the package that owns those files (`cd packages/core && bun test test/a.test.ts`), so a check written with
 * repository-relative paths works wherever the test runner must start from the package. Anything else, and anything
 * with shell operators, is left exactly as written.
 */
export const localizeCheck = (cwd: string, command: string) =>
  Effect.promise(async () => {
    const trimmed = command.trim()
    const match = /^bun\s+test(\s.*)?$/.exec(trimmed)
    if (!match || /[;&|<>`$()]/.test(trimmed)) return command
    const words = (match[1] ?? "").trim().split(/\s+/).filter(Boolean)
    const existing = await Promise.all(words.map((word) => (word.startsWith("-") ? false : fs.stat(path.resolve(cwd, word)).then(() => true, () => false))))
    const paths = words.filter((_, index) => existing[index])
    if (paths.length === 0) return command
    const owners = await Promise.all(paths.map((item) => owningPackage(path.resolve(cwd, item), cwd)))
    const owner = owners[0]
    if (!owner || owners.some((item) => item !== owner)) return command
    const relative = words.map((word, index) => (existing[index] ? path.relative(owner, path.resolve(cwd, word)) || "." : word))
    return `cd ${JSON.stringify(path.relative(cwd, owner))} && bun test ${relative.join(" ")}`
  }).pipe(Effect.orElseSucceed(() => command))

/** The nearest directory below `root` (never `root` itself) holding a package.json that contains `target`. */
async function owningPackage(target: string, root: string): Promise<string | undefined> {
  const dir = (await fs.stat(target).then((info) => info.isDirectory(), () => false)) ? target : path.dirname(target)
  const climb = async (current: string): Promise<string | undefined> => {
    const relative = path.relative(root, current)
    if (relative === "" || relative.startsWith("..")) return undefined
    if (await Bun.file(path.join(current, "package.json")).exists()) return current
    return climb(path.dirname(current))
  }
  return climb(dir)
}

/** Whether a file lies inside a write scope (the same matching the rollback uses). */
export const inScope = (file: string, writeScope: ReadonlyArray<string>) => writeScope.some((glob) => matcher(glob).test(file))

/**
 * What a node itself changed since its checkpoint: files whose content differs from the checkpoint, and files that are new
 * since then. Work already in the tree when the node started (a person's edits, untracked scratch files) is not in it, so a
 * write-scope check on the delta cannot blame the node for the developer's own state.
 */
/**
 * Without git there is no checkpoint, so what a worker changed inside its write scope is told by each matching file's size
 * and modification time before and after. Changes outside the scope cannot be seen this way.
 */
export const listing = (directory: string, writeScope: ReadonlyArray<string>) =>
  Effect.tryPromise(async () => {
    const found = await Promise.all(writeScope.map((glob) => Array.fromAsync(new Bun.Glob(glob).scan({ cwd: directory, onlyFiles: true, dot: true }))))
    const entries = await Promise.all(
      [...new Set(found.flat())].map(async (file) => {
        const stat = await fs.stat(path.join(directory, file)).catch(() => undefined)
        return [file, stat ? `${stat.size}:${stat.mtimeMs}` : "gone"] as const
      }),
    )
    return new Map(entries)
  }).pipe(Effect.orElseSucceed(() => new Map<string, string>()))

/** The files whose listing entry differs between `before` and `after`: written, created or removed. */
export const listed = (before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>) =>
  [...new Set([...before.keys(), ...after.keys()])].filter((file) => before.get(file) !== after.get(file)).toSorted()

/** Each file changed since `point`, with its size and modification time ("gone" once removed): what one tool call changed. */
export const fingerprint = (proc: AppProcess.Interface, directory: string, point: Checkpoint) =>
  delta(proc, directory, point).pipe(
    Effect.flatMap((files) =>
      Effect.promise(async () =>
        new Map(
          await Promise.all(
            files.map(async (file) => [file, await fs.stat(path.join(directory, file)).then((stat) => `${stat.size}:${stat.mtimeMs}`, () => "gone")] as const),
          ),
        ),
      ),
    ),
  )

export const delta = (proc: AppProcess.Interface, directory: string, point: Checkpoint) =>
  Effect.gen(function* () {
    const changed = (yield* OrchestrationFanout.git(proc, directory, ["diff", "--name-only", point.commit])).stdout.split("\n").filter(Boolean)
    const untracked = (yield* OrchestrationFanout.git(proc, directory, ["ls-files", "--others", "--exclude-standard"])).stdout
      .split("\n")
      .filter((file) => file && !point.untracked.has(file))
    return [...new Set([...changed, ...untracked])].toSorted()
  }).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>))

/**
 * Undoes a failed node (the `.odt`'s "git revert" step): every file inside its write scope that changed since the
 * checkpoint is restored, and files it created are removed. Changes outside the write scope are never touched, so a
 * person's own edits survive. Returns the files that were rolled back.
 */
export const rollback = (
  proc: AppProcess.Interface,
  directory: string,
  point: Checkpoint,
  writeScope: ReadonlyArray<string>,
  /** `S6a`: when given, only these files, the ones the worker's own tool calls changed, are touched; the rest of the scope is somebody else's. */
  own?: ReadonlySet<string>,
) =>
  Effect.gen(function* () {
    if (writeScope.length === 0) return [] as ReadonlyArray<string>
    const inScope = (file: string) => writeScope.some((glob) => matcher(glob).test(file)) && (own === undefined || own.has(file))
    const changed = (yield* OrchestrationFanout.git(proc, directory, ["diff", "--name-only", point.commit])).stdout.split("\n").filter(Boolean)
    // New files may be untracked or (after a fan-out merge) staged; either way they did not exist at the checkpoint.
    const staged = (yield* OrchestrationFanout.git(proc, directory, ["diff", "--cached", "--name-only", "--diff-filter=A"])).stdout.split("\n")
    const created = [
      ...(yield* OrchestrationFanout.git(proc, directory, ["ls-files", "--others", "--exclude-standard"])).stdout.split("\n"),
      ...staged,
    ].filter((file) => file && !point.untracked.has(file))
    const existed = new Set(
      (yield* OrchestrationFanout.git(proc, directory, ["ls-tree", "-r", "--name-only", point.commit])).stdout.split("\n").filter(Boolean),
    )
    const restore = changed.filter(inScope)
    // Only files that were nowhere at the checkpoint (not committed, not staged, not untracked) count as created.
    const remove = [...new Set(created)].filter((file) => inScope(file) && !existed.has(file))
    const back = restore.filter((file) => existed.has(file))
    // Index and working tree both: a merged fan-out had staged its files, and a half-rollback would leave them staged.
    if (back.length > 0) yield* OrchestrationFanout.git(proc, directory, ["restore", `--source=${point.commit}`, "--staged", "--worktree", "--", ...back])
    const gone = [...remove, ...restore.filter((file) => !existed.has(file))]
    if (gone.length > 0) yield* OrchestrationFanout.git(proc, directory, ["rm", "--cached", "--quiet", "--ignore-unmatch", "--", ...gone])
    yield* Effect.promise(() => Promise.all(gone.map((file) => fs.rm(path.join(directory, file), { force: true }))))
    // `S6b`: an untracked file that existed before the node and was changed or deleted by it is put back from its saved blob.
    const brought = yield* Effect.forEach(
      [...point.blobs].filter(([file]) => inScope(file)),
      ([file, blob]) =>
        Effect.gen(function* () {
          const now = (yield* OrchestrationFanout.git(proc, directory, ["hash-object", "--", file])).stdout.trim()
          if (now === blob) return []
          const content = yield* OrchestrationFanout.git(proc, directory, ["cat-file", "blob", blob])
          if (content.exitCode !== 0) return []
          yield* Effect.promise(() => Bun.write(path.join(directory, file), content.stdout))
          return [file]
        }),
    )
    return [...back, ...gone, ...brought.flat()]
  }).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>))

const SIGNAL = /fail|error|expect|assert|received|exception|✗|✘|panic|cannot|not found|undefined|\bat .*:\d+/i

/**
 * What a worker needs from a command's output: the exit status, then the lines that signal a failure (with the line
 * before each, which usually names the test), in order. Passing output is summarised by its last lines. The whole output is
 * saved to `logPath`, named in the digest, so shortening what is shown never loses anything.
 */
export const digest = (command: string, exitCode: number, output: string, logPath: string | undefined, maxLines = OUTPUT_LINES) => {
  const lines = output.split("\n").filter((line) => line.trim().length > 0)
  const where = logPath ? ` Full output: ${logPath}` : ""
  if (exitCode === 0) {
    const tail = lines.slice(-3).join(" | ")
    return `harness check \`${command}\` exit 0: ${lines.length} lines of output${tail ? `, ending: ${tail}` : ""}.${where}`
  }
  const picked = lines.flatMap((line, index) => (SIGNAL.test(line) ? (index > 0 ? [index - 1, index] : [index]) : []))
  const unique = [...new Set(picked)]
  // With no failure signal the last lines are the best evidence there is.
  const shown = (unique.length > 0 ? unique.map((index) => lines[index]!) : lines.slice(-maxLines)).slice(0, maxLines)
  const omitted = (unique.length > 0 ? unique.length : lines.length) - shown.length
  return `harness check \`${command}\` exit ${exitCode}:\n${shown.join("\n")}${omitted > 0 ? `\n(${omitted} more failure lines)` : ""}${where}`
}

/** Saves a check's full output under the memory directory and returns the path; undefined outside a repository. */
export const saveLog = (memory: string | undefined, name: string, text: string) =>
  memory === undefined
    ? Effect.succeed(undefined)
    : Effect.promise(async () => {
        const file = path.join(memory, "checks", `${name.replace(/[^\w.-]+/g, "_")}.log`)
        await fs.mkdir(path.dirname(file), { recursive: true })
        await fs.writeFile(file, text)
        return file
      }).pipe(Effect.orElseSucceed(() => undefined))

// ---- S6c: checkpoints that survive a crash -------------------------------------------------------------------------

const REFS = "refs/opencode/checkpoints"

/**
 * Keeps a node's checkpoint under `refs/opencode/checkpoints/<run>/<node>` (the tracked state) and `.../<node>.untracked`
 * (a blob listing each saved untracked file and its blob), so a crash does not lose it and git does not collect it.
 */
export const saveCheckpoint = (proc: AppProcess.Interface, directory: string, key: string, point: Checkpoint) =>
  Effect.gen(function* () {
    const manifest = JSON.stringify({ untracked: [...point.untracked], blobs: Object.fromEntries(point.blobs) })
    // `git hash-object` reads a file; the harness's git runner gives it no stdin.
    const file = path.join(yield* Effect.promise(() => fs.mkdtemp(path.join(os.tmpdir(), "checkpoint-"))), "manifest.json")
    yield* Effect.promise(() => Bun.write(file, manifest))
    const blob = (yield* OrchestrationFanout.git(proc, directory, ["hash-object", "-w", "--", file])).stdout.trim()
    yield* Effect.promise(() => fs.rm(path.dirname(file), { recursive: true, force: true }))
    yield* OrchestrationFanout.git(proc, directory, ["update-ref", `${REFS}/${key}`, point.commit])
    if (blob) yield* OrchestrationFanout.git(proc, directory, ["update-ref", `${REFS}/${key}.untracked`, blob])
  }).pipe(Effect.ignore)

/** Forgets a checkpoint once its node has ended and been judged. */
export const dropCheckpoint = (proc: AppProcess.Interface, directory: string, key: string) =>
  Effect.gen(function* () {
    yield* OrchestrationFanout.git(proc, directory, ["update-ref", "-d", `${REFS}/${key}`])
    yield* OrchestrationFanout.git(proc, directory, ["update-ref", "-d", `${REFS}/${key}.untracked`])
  }).pipe(Effect.ignore)

/** The keys of checkpoints that were saved and never dropped: nodes a crash cut short. */
export const savedCheckpoints = (proc: AppProcess.Interface, directory: string) =>
  OrchestrationFanout.git(proc, directory, ["for-each-ref", "--format=%(refname)", REFS]).pipe(
    Effect.map((out) =>
      out.stdout
        .split("\n")
        .filter((ref) => ref && !ref.endsWith(".untracked"))
        .map((ref) => ref.slice(REFS.length + 1)),
    ),
    Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
  )

/** Reads a saved checkpoint back, or undefined when it is gone. */
export const loadCheckpoint = (proc: AppProcess.Interface, directory: string, key: string) =>
  Effect.gen(function* () {
    const commit = (yield* OrchestrationFanout.git(proc, directory, ["rev-parse", "--verify", "-q", `${REFS}/${key}`])).stdout.trim()
    if (!commit) return undefined
    const read = yield* OrchestrationFanout.git(proc, directory, ["cat-file", "blob", `${REFS}/${key}.untracked`])
    const manifest = read.exitCode === 0 && read.stdout ? (JSON.parse(read.stdout) as { untracked?: string[]; blobs?: Record<string, string> }) : {}
    return { commit, untracked: new Set(manifest.untracked ?? []), blobs: new Map(Object.entries(manifest.blobs ?? {})) } satisfies Checkpoint
  }).pipe(Effect.orElseSucceed(() => undefined))
