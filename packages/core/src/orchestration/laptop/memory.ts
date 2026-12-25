export * as LaptopMemory from "./memory.js"

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "fs"
import path from "path"
import { Effect } from "effect"
import { FSUtil } from "@opencode/util/fs-util"
import { LaptopAudit } from "./audit.js"
import { LaptopMacro } from "./macro.js"
import { MemoryStore } from "../../memory/store.js"

/**
 * Persistent personal workspace memory (`H4.5.3`, feature #10): `MEMORY.md` holds facts and habits (folders, accounts, who
 * is who), `PREFS.md` holds preferences (apps, hotkeys, tone). Both are plain Markdown a person can edit; entries are
 * `- key: value` lines and anything else in the file is left alone. They live under the harness home, never in a
 * repository, so they cannot mix with the coding agent's `.agent/` feature memory.
 */

export type File = "memory" | "prefs"

const NAMES: Readonly<Record<File, string>> = { memory: "MEMORY.md", prefs: "PREFS.md" }
const HEADERS: Readonly<Record<File, string>> = {
  memory: "# Memory\n\nFacts and habits the laptop agent should remember. One `- key: value` per line.\n",
  prefs: "# Preferences\n\nHow you like things done: apps, hotkeys, tone. One `- key: value` per line.\n",
}

/** Most characters of both files put in front of the model at the start of a Session. */
export const BOOT_LIMIT = 4000

export const file = (which: File) => path.join(LaptopMacro.home(), NAMES[which])

const ENTRY = /^- ([^:\n]+): (.*)$/

/** `- key: value` lines of a document. A later line for the same key wins. */
export const parse = (text: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    text.split("\n").flatMap((line) => {
      const match = ENTRY.exec(line)
      return match?.[1] !== undefined && match[2] !== undefined ? [[match[1].trim(), match[2].trim()] as const] : []
    }),
  )

/** Sets, replaces or (with `undefined`) removes one entry, leaving every other line as it was. */
export const edit = (text: string, key: string, value: string | undefined) => {
  const lines = text.split("\n")
  const index = lines.findIndex((line) => ENTRY.exec(line)?.[1]?.trim() === key)
  // A value is one line; newlines would let one note forge another entry.
  const line = value === undefined ? undefined : `- ${key}: ${value.replace(/\s*\n\s*/g, " ")}`
  if (index >= 0) return (line === undefined ? lines.filter((_, at) => at !== index) : lines.map((item, at) => (at === index ? line : item))).join("\n")
  if (line === undefined) return text
  return `${text.endsWith("\n") || text === "" ? text : `${text}\n`}${line}\n`
}

const validKey = (key: string) => key.length > 0 && key.length <= 80 && !/[:\n]/.test(key)

/**
 * The memory store (`X5`) when the process has one: the laptop files are imported into it once and from then on only the
 * store is read and written. Without a store (scripts, the daemon) the Markdown files are used as before.
 */
const store = Effect.gen(function* () {
  const found = yield* Effect.serviceOption(MemoryStore.Service)
  if (found._tag === "None") return undefined
  yield* found.value.importLegacy({ laptop: LaptopMacro.home() })
  return found.value
})

const fromStore = (rows: ReadonlyArray<MemoryStore.Entry>) => Object.fromEntries(rows.map((row) => [row.key, row.value]))

export const recall = (which: File = "memory") =>
  Effect.gen(function* () {
    const memory = yield* store
    if (memory) return fromStore(yield* memory.list(`laptop:${which}`))
    const fs = yield* FSUtil.Service
    return parse((yield* fs.readFileStringSafe(file(which))) ?? "")
  })

export const remember = (which: File, key: string, value: string | undefined) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    if (!validKey(key)) return yield* Effect.fail({ message: "A key is 1-80 characters without a colon or newline" })
    const memory = yield* store
    if (memory) {
      if (value === undefined) yield* memory.remove(`laptop:${which}`, key)
      else yield* memory.put({ scope: `laptop:${which}`, key, value, source: "laptop" })
      return fromStore(yield* memory.list(`laptop:${which}`))
    }
    const current = (yield* fs.readFileStringSafe(file(which))) ?? HEADERS[which]
    yield* fs.writeWithDirs(file(which), edit(current, key, value), 0o600)
    return parse(edit(current, key, value))
  })

/** The text both files (and per-app notes) contribute to a new Session's prompt, trimmed to `BOOT_LIMIT`. */
export const bootContext = () =>
  Effect.gen(function* () {
    const prefs = yield* recall("prefs")
    const memory = yield* recall("memory")
    // shortcut: per-app notes are imported into the store but still read and written as files; move them when the laptop app notes get a store scope reader.
    const appNotes = yield* allAppNotes()
    const render = (title: string, entries: Readonly<Record<string, string>>) =>
      Object.keys(entries).length === 0 ? "" : `${title}\n${Object.entries(entries).map(([key, value]) => `- ${key}: ${value}`).join("\n")}`
    const appBlocks = Object.entries(appNotes)
      .filter(([, entries]) => Object.keys(entries).length > 0)
      .map(([app, entries]) => render(`App notes (${app}):`, entries))
    const text = [render("User preferences:", prefs), render("Remembered about the user:", memory), ...appBlocks]
      .filter(Boolean)
      .join("\n\n")
    const where =
      appBlocks.length > 0
        ? `${file("prefs")}, ${file("memory")} and ${appsDir()}`
        : `${file("prefs")} and ${file("memory")}`
    return fitBoot(text, where)
  })

/** Whole when it fits; otherwise whole lines up to the limit and a pointer to the files that hold the rest (`CH-18`). */
export const fitBoot = (text: string, where: string) => {
  if (text.length <= BOOT_LIMIT) return text
  const lines = text.split("\n")
  const kept: string[] = []
  let used = 0
  for (const line of lines) {
    if (used + line.length + 1 > BOOT_LIMIT) break
    kept.push(line)
    used += line.length + 1
  }
  return `${kept.join("\n")}\n(${lines.length - kept.length} more lines not shown; read ${where})`
}

// ---- per-app notes and preferences (`I4`) ----------------------------------------------------------------------------

const safeSlug = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "app"

export const appsDir = () => path.join(LaptopMacro.home(), "apps")

export const appNoteFile = (app: string) => path.join(appsDir(), `${safeSlug(app)}.md`)

/** Reads all `- key: value` notes for one application (`I4`). */
export const recallApp = (app: string) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    return parse((yield* fs.readFileStringSafe(appNoteFile(app))) ?? "")
  })

/** Sets, updates, or removes one shortcut/quirk note for an application (`I4`). */
export const rememberApp = (app: string, key: string, value: string | undefined) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    if (!validKey(key)) return yield* Effect.fail({ message: "A key is 1-80 characters without a colon or newline" })
    const target = appNoteFile(app)
    const header = `# App Notes: ${app.trim()}\n\nShortcuts and quirks learned for ${app.trim()}. One \`- key: value\` per line.\n`
    const current = (yield* fs.readFileStringSafe(target)) ?? header
    const next = edit(current, key, value)
    yield* fs.writeWithDirs(target, next, 0o600)
    return parse(next)
  })

/** Lists every application that has persisted per-app notes (`I4`). */
export const listAppNotes = (): Effect.Effect<ReadonlyArray<string>> =>
  Effect.sync(() => {
    const dir = appsDir()
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter((name) => name.endsWith(".md"))
      .map((name) => name.slice(0, -3))
      .toSorted()
  })

/** Reads all per-app notes into a map keyed by app slug (`I4`). */
export const allAppNotes = () =>
  Effect.gen(function* () {
    const apps = yield* listAppNotes()
    const entries = yield* Effect.forEach(apps, (app) => recallApp(app).pipe(Effect.map((notes) => [app, notes] as const)))
    return Object.fromEntries(entries) as Readonly<Record<string, Readonly<Record<string, string>>>>
  })

// ---- context management, working notes & step-boundary compaction (`F3`, aligned with session rollover `L1`–`L8`) ----

export interface ContextTurn {
  readonly id: string
  readonly stepId?: string
  readonly role: "user" | "assistant" | "tool"
  readonly text: string
  /** Inline base64 or large screenshot payload that can be dropped after use while keeping `screenshotPath`. */
  readonly screenshotData?: string
  readonly screenshotPath?: string
  readonly at: string
}

export interface CompactionResult {
  readonly compacted: boolean
  readonly reason: string
  readonly turns: ReadonlyArray<ContextTurn>
  readonly droppedScreenshots: number
  readonly archivedTurns: number
  readonly rawHistoryFile?: string
  readonly workingNotesFile?: string
  readonly handoffFile?: string
  readonly handoffSummary?: string
}

export const taskRunsDir = (taskID: string, rootDir = path.join(LaptopMacro.home(), "runs")) =>
  path.join(rootDir, safeSlug(taskID))

export const workingNotesFile = (taskID: string, rootDir?: string) =>
  path.join(taskRunsDir(taskID, rootDir), "WORKING_NOTES.md")

/** Reads the plain-text working-notes file for a long task (`F3`). */
export const readWorkingNotes = (taskID: string, rootDir?: string): string => {
  const file = workingNotesFile(taskID, rootDir)
  return existsSync(file) ? readFileSync(file, "utf8") : ""
}

/** Appends a durable secret-redacted fact to the task's `WORKING_NOTES.md` so it survives compaction (`F3`). */
export const appendWorkingNote = (taskID: string, note: string, rootDir?: string): string => {
  const file = workingNotesFile(taskID, rootDir)
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  if (!existsSync(file)) {
    writeFileSync(file, `# Working Notes (${taskID})\n\nDurable task facts preserved across compactions.\n\n`, { mode: 0o600 })
  }
  const clean = LaptopAudit.redactText(note).replace(/\s*\n\s*/g, " ").trim()
  appendFileSync(file, `- ${clean}\n`, { mode: 0o600 })
  return file
}

/**
 * Drops inline screenshot payloads from older turns while keeping their on-disk `screenshotPath` and the most recent
 * `keepRecent` screenshots (`F3`).
 */
export const pruneOldScreenshots = (
  turns: ReadonlyArray<ContextTurn>,
  keepRecent = 1,
): { readonly turns: ReadonlyArray<ContextTurn>; readonly dropped: number } => {
  const withImage = turns
    .map((turn, index) => (turn.screenshotData ? index : -1))
    .filter((index) => index >= 0)
  const keepIndices = new Set(withImage.slice(-Math.max(0, keepRecent)))
  let dropped = 0
  const next = turns.map((turn, index) => {
    if (!turn.screenshotData || keepIndices.has(index)) return turn
    dropped += 1
    const { screenshotData: _removed, ...rest } = turn
    return rest
  })
  return { turns: next, dropped }
}

/**
 * Compacts context ONLY at a stable step boundary (`F3`), aligned with harness session rollover (`L1`–`L8`):
 * - Refuses to compact mid-step (`stepBoundary === false`).
 * - Persists the full raw history to `<runsDir>/<taskID>/raw-history.jsonl` so nothing is ever lost.
 * - Drops old screenshot payloads after use while keeping paths and the newest frame.
 * - Writes a rollover `handoff.md` file pointing to both `raw-history.jsonl` and `WORKING_NOTES.md`.
 */
export const compactAtBoundary = (input: {
  readonly taskID: string
  readonly stepBoundary: boolean
  readonly turns: ReadonlyArray<ContextTurn>
  readonly maxInlineTurns?: number
  readonly keepRecentScreenshots?: number
  readonly rootDir?: string
}): CompactionResult => {
  if (!input.stepBoundary) {
    return {
      compacted: false,
      reason: "Skipped compaction: cannot compact mid-step (wait for a stable step boundary)",
      turns: input.turns,
      droppedScreenshots: 0,
      archivedTurns: 0,
    }
  }
  const maxInline = Math.max(2, input.maxInlineTurns ?? 8)
  const keepShots = input.keepRecentScreenshots ?? 1
  const pruned = pruneOldScreenshots(input.turns, keepShots)
  const dir = taskRunsDir(input.taskID, input.rootDir)
  const rawFile = path.join(dir, "raw-history.jsonl")
  const notesFile = workingNotesFile(input.taskID, input.rootDir)
  const handoffPath = path.join(dir, "handoff.md")

  if (pruned.turns.length <= maxInline && pruned.dropped === 0) {
    return {
      compacted: false,
      reason: "Context already within inline budget",
      turns: pruned.turns,
      droppedScreenshots: 0,
      archivedTurns: 0,
    }
  }

  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const rawLines = input.turns.map((turn) =>
    JSON.stringify({
      ...turn,
      text: LaptopAudit.redactText(turn.text),
      ...(turn.screenshotData ? { screenshotData: `[omitted ${turn.screenshotData.length} bytes; see ${turn.screenshotPath ?? "capture"}]` } : {}),
    }),
  )
  writeFileSync(rawFile, `${rawLines.join("\n")}\n`, { mode: 0o600 })

  const archiveCount = Math.max(0, pruned.turns.length - maxInline)
  const archived = pruned.turns.slice(0, archiveCount)
  const kept = pruned.turns.slice(archiveCount)
  const notes = readWorkingNotes(input.taskID, input.rootDir).trim()

  const summaryLines = [
    `# Session Rollover Handoff (${input.taskID})`,
    "",
    `- Archived turns: ${archived.length} (full raw history: ${rawFile})`,
    `- Working notes: ${existsSync(notesFile) ? notesFile : "(none yet)"}`,
    `- Dropped old inline screenshots: ${pruned.dropped}`,
    "",
    "## Archived Step Highlights",
    ...archived.slice(-12).map((turn) => `- [${turn.stepId ?? turn.role}] ${LaptopAudit.redactText(turn.text).slice(0, 180)}`),
    ...(notes ? ["", "## Working Notes Snapshot", notes] : []),
  ]
  const handoffSummary = summaryLines.join("\n")
  writeFileSync(handoffPath, `${handoffSummary}\n`, { mode: 0o600 })

  const summaryTurn: ContextTurn = {
    id: `handoff_${Date.now().toString(36)}`,
    role: "assistant",
    text: handoffSummary,
    at: new Date().toISOString(),
  }

  return {
    compacted: true,
    reason: `Compacted ${archived.length} turn(s) at step boundary and dropped ${pruned.dropped} old screenshot(s)`,
    turns: archiveCount > 0 ? [summaryTurn, ...kept] : kept,
    droppedScreenshots: pruned.dropped,
    archivedTurns: archived.length,
    rawHistoryFile: rawFile,
    workingNotesFile: notesFile,
    handoffFile: handoffPath,
    handoffSummary,
  }
}
