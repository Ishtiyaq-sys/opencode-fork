export * as HomeMemoryPlugin from "./home-memory.js"

import { define, type Context } from "@opencode/plugin/effect/plugin"
import { AbsolutePath } from "@opencode/schema/schema"
import { SessionID } from "@opencode/schema/session-id"
import type { SessionMessage } from "@opencode/schema/session-message"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Cause, Clock, DateTime, Effect, Option, Schema, Semaphore } from "effect"
import path from "path"
import { Environment } from "../environment/index.js"
import { Flag } from "../flag.js"
import { Reference } from "../reference.js"
import { PromptAssembler } from "../session/prompt-assembler.js"

const STATE = "state/global"
const DAY = 24 * 60 * 60 * 1000
const MESSAGE_LIMIT = 4_000
const MESSAGE_HEAD_LIMIT = 1_500
const MESSAGE_TAIL_LIMIT = 2_500
const SESSION_LIMIT = 40_000
const TOTAL_LIMIT = 200_000
const WHOLE_LIMIT = 6_000
const LISTED = 40
const SESSIONS = 500
export const MAINTENANCE_METADATA_KEY = "homeMemoryMaintenance"

const State = Schema.Struct({
  session: Schema.optional(SessionID),
  pending: Schema.optional(SessionID),
  last: Schema.Finite,
})
const decodeState = Schema.decodeUnknownOption(State)

// Serializes maintenance across concurrently active locations sharing one personal workspace. Plugin setup
// must not take this lock: a tick holding it prompts the home location, whose activation would wait on it.
const locks = new Map<string, Semaphore.Semaphore>()
const lockFor = (directory: string) => {
  const current = locks.get(directory)
  if (current) return current
  const created = Semaphore.makeUnsafe(1)
  locks.set(directory, created)
  return created
}

const description = (directory: string, skills: string, project: string) =>
  [
    "Your personal workspace for helping this user across all projects and sessions. It persists between conversations. The notes in memory/ about the user and this project are shown to you at the start of a conversation; the rest is not, so look here before asking the user something they may have told you before, and before redoing work.",
    `- ${path.join(directory, "memory")}: what you know about the user and want to remember: preferences, people, accounts, decisions, corrections they gave you. Notes that only apply to one project go in a folder per project, ${path.join(directory, "memory", "projects", "<name>")}, with the project's path in its .project file. Rules every contributor should follow belong in the project's own AGENTS.md instead.`,
    `- ${project}: the notes about the project you are in now; use exactly this folder. When the user asks you to remember something for this project, write it there. When a question about its conventions, decisions or history is not answered by the project's files, read this folder before you say you don't know.`,
    `- ${path.join(directory, "docs")}: documents you write or manage for the user.`,
    `- ${path.join(directory, "scripts")}: reusable scripts you build for recurring tasks.`,
    `- ${skills}: skills you write for the user's recurring workflows, one per ${path.join(skills, "<name>", "SKILL.md")} in the standard SKILL.md format. They load automatically as available skills across sessions.`,
    "Read, write, reorganize and delete anything in it whenever it helps. Keep files small and well named so grep finds them. Don't use it for throwaway scratch work.",
  ].join("\n")

export interface Note {
  readonly file: string
  readonly text: string
}

/** Notes of one folder: whole while they are short, else one line each with where to read the rest, so that none is unknown. */
const shown = (notes: ReadonlyArray<Note>) => {
  if (notes.reduce((sum, note) => sum + note.text.length, 0) <= WHOLE_LIMIT) return notes.map((note) => `<note file="${note.file}">\n${note.text.trim()}\n</note>`)
  const lines = notes.slice(0, LISTED).map((note) => {
    const words = note.text.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^#+\s*/gm, "").replace(/\s+/g, " ").trim()
    return `- ${note.file}: ${words.length > 200 ? `${words.slice(0, 200)}…` : words}`
  })
  return ["Only the beginning of each is shown. Read the ones that bear on the request before you act.", ...lines, ...(notes.length > LISTED ? [`- and ${notes.length - LISTED} more in the same folder`] : [])]
}

/** What earlier conversations left for this one. Without it a wish "for all my projects" was saved and never seen again. */
export const remembered = (everywhere: ReadonlyArray<Note>, project: ReadonlyArray<Note>): string | undefined => {
  const kept = [everywhere, project].map((notes) => notes.filter((note) => note.text.trim() !== ""))
  if (kept.every((notes) => notes.length === 0)) return undefined
  return [
    "# What you noted in earlier conversations",
    "Follow the person's wishes in these notes without being told again. What they ask now comes first; a fact here may be out of date, so check one that matters.",
    ...(kept[0]!.length > 0 ? ["## About the person, for every project", ...shown(kept[0]!)] : []),
    ...(kept[1]!.length > 0 ? ["## About this project", ...shown(kept[1]!)] : []),
  ].join("\n")
}

const OWNER = ".project"

/** The notes folder of a project. Its owner's path lies in it, so two projects whose folders share a name never read each other's notes. */
export const folderOf = Effect.fnUntraced(function* (fs: FSUtil.Interface, projects: string, directory: string) {
  const name = path.basename(directory) || "root"
  const plain = path.join(projects, name)
  const owner = yield* fs.readFileStringSafe(path.join(plain, OWNER)).pipe(Effect.orElseSucceed(() => undefined))
  const folder = owner === undefined || owner.trim() === directory ? plain : `${plain}-${Bun.hash(directory).toString(36).slice(0, 6)}`
  yield* fs.ensureDir(folder).pipe(
    Effect.andThen(owner?.trim() === directory ? Effect.void : fs.writeFileString(path.join(folder, OWNER), `${directory}\n`)),
    Effect.catchCause((cause) => Effect.logWarning("failed to prepare the project's notes folder", { cause })),
  )
  return folder
})

// Read once for each session: text that changed in the middle of one would make the provider read the whole prompt again, and
// an agent could write itself a wish of the person to pass a check.
const seen = new Map<string, string | undefined>()
/** The notes a session began with, for whoever judges its work. */
export const standing = (sessionID: string) => seen.get(sessionID)

const maintenance = (
  directory: string,
  skills: string,
  transcripts: string,
) => `Daily maintenance of your personal workspace. Nobody is watching; don't ask questions.

Your personal workspace is ${directory}, with memory/ (including memory/projects/<name>/ for notes that only apply to one project), docs/ and scripts/ folders, plus the skills you wrote for the user in ${skills}, one per <name>/SKILL.md, which load automatically. Below are the conversations the user had since the last run (user and assistant text only, long messages cut).

1. Pick up anything worth remembering that isn't saved yet: preferences, facts about the user and the people and things in their life, decisions, corrections, recurring tasks. Put details that only apply to one project in the folder of memory/projects/ whose .project file holds the path that project lies in; each conversation's directory tells you which one it came from. Never change a .project file, and never merge the folders of two projects. Skip one-off details and anything already saved.
2. Update what changed and delete what's stale or wrong.
3. Reorganize: merge duplicates, split files that grew too big, rename unclear files, keep the layout easy to grep.
4. Keep skills accurate and working: fix steps, paths and commands that changed, and turn recurring workflows into skills.

Work only inside ${directory} and ${skills}. Finish with a short summary of what you added, changed and removed.

<conversations>
${transcripts}
</conversations>`

export const Plugin = define({
  id: "opencode.home-memory",
  effect: Effect.fn("HomeMemoryPlugin")(function* (ctx) {
    if (!(yield* Flag.enabled("home_memory"))) return
    const environment = yield* Effect.serviceOption(Environment.Service)
    if (Option.isSome(environment) && !environment.value.local) return
    const global = yield* Global.Service
    const fs = yield* FSUtil.Service
    const directory = path.join(global.data, "files")
    const skills = path.join(global.config, "skills")
    const project = yield* folderOf(fs, path.join(directory, "memory", "projects"), ctx.location.project.directory)

    yield* Effect.forEach(
      [
        path.join(directory, "memory"),
        path.join(directory, "memory", "projects"),
        path.join(directory, "docs"),
        path.join(directory, "scripts"),
        skills,
      ],
      (target) => fs.ensureDir(target),
      { discard: true },
    ).pipe(Effect.catchCause((cause) => Effect.logWarning("failed to prepare files workspace folders", { cause })))

    yield* ctx.reference.transform((editor) => {
      editor.add(
        "files",
        Reference.LocalSource.make({
          type: "local",
          path: AbsolutePath.make(directory),
          description: description(directory, skills, project),
        }),
      )
    })

    const notes = (folder: string) =>
      fs.readDirectoryEntries(folder).pipe(
        Effect.flatMap((entries) =>
          Effect.forEach(
            entries.filter((entry) => entry.name.endsWith(".md")).toSorted((a, b) => a.name.localeCompare(b.name)),
            (entry) => fs.readFileString(path.join(folder, entry.name)).pipe(Effect.orElseSucceed(() => ""), Effect.map((text): Note => ({ file: path.join(folder, entry.name), text }))),
          ),
        ),
        Effect.orElseSucceed((): ReadonlyArray<Note> => []),
      )
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (Object.keys(event.tools).length === 0) return
        if (!seen.has(event.sessionID)) {
          if (seen.size >= SESSIONS) seen.delete(seen.keys().next().value!)
          seen.set(event.sessionID, remembered(yield* notes(path.join(directory, "memory")), yield* notes(project)))
        }
        const text = seen.get(event.sessionID)
        if (text) PromptAssembler.system(event, "memory", text)
      }),
    )

    // Locations unload when idle, so this runs at most daily while any local location is active.
    const tick = runMaintenance({
      storage: ctx.storage,
      session: ctx.session,
      directory,
      skills,
      home: AbsolutePath.make(global.home),
      lock: lockFor(directory),
    }).pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterrupts(cause),
        (cause) => Effect.logWarning("memory maintenance failed", { cause }),
      ),
    )

    yield* tick.pipe(Effect.andThen(Effect.sleep("1 hour")), Effect.forever, Effect.forkScoped)
  }),
})

function transcript(title: string, directory: string, messages: readonly SessionMessage.Info[]) {
  const lines = messages.flatMap((message) => {
    if (message.type === "user") return [`user: ${cut(message.text)}`]
    if (message.type !== "assistant") return []
    const text = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")
    return text.length === 0 ? [] : [`assistant: ${cut(text)}`]
  })
  if (!lines.some((line) => line.startsWith("user: "))) return ""
  const body = lines.join("\n")
  return `<conversation title="${title.replaceAll('"', "'")}" directory="${directory.replaceAll('"', "'")}">\n${body.length > SESSION_LIMIT ? body.slice(-SESSION_LIMIT) : body}\n</conversation>`
}

export type MaintenanceStorage = Pick<Context["storage"], "get" | "set">
export type MaintenanceSession = Pick<Context["session"], "list" | "context" | "get" | "create" | "update" | "prompt">

export function runMaintenance(deps: {
  readonly storage: MaintenanceStorage
  readonly session: MaintenanceSession
  readonly directory: string
  readonly skills: string
  readonly home: AbsolutePath
  readonly lock?: Semaphore.Semaphore
}) {
  const prepareMaintenanceSession = Effect.fnUntraced(function* (pending: SessionID | undefined) {
    if (pending) {
      const found = yield* deps.session.get({ sessionID: pending }).pipe(Effect.option)
      if (Option.isSome(found)) {
        if (!found.value.time.archived) yield* deps.session.update({ sessionID: pending, archived: true })
        return found.value.id
      }
    }
    const created = yield* deps.session.create({
      title: "Memory maintenance",
      location: { directory: deps.home },
      metadata: { [MAINTENANCE_METADATA_KEY]: true },
    })
    yield* deps.session.update({ sessionID: created.id, archived: true })
    return created.id
  })

  const collect = Effect.fnUntraced(function* (since: number, exclude: SessionID | undefined) {
    const page = yield* deps.session.list({
      parentID: null,
      order: "desc",
      limit: 100,
    })
    const recent = page.data.filter(
      (session) =>
        session.id !== exclude &&
        !isMaintenanceSession(session.metadata) &&
        DateTime.toEpochMillis(session.time.updated) > since,
    )
    const sections = yield* Effect.forEach(recent, (session) =>
      deps.session.context({ sessionID: session.id }).pipe(
        Effect.map((messages) => transcript(session.title ?? session.id, session.location.directory, messages)),
        Effect.orElseSucceed(() => ""),
      ),
    )
    return sections
      .filter((section) => section.length > 0)
      .reduce((all, section) => (all.length + section.length > TOTAL_LIMIT ? all : `${all}${section}\n\n`), "")
      .trim()
  })

  const body = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis
    const state = decodeState(yield* deps.storage.get(STATE)).pipe(Option.getOrUndefined)
    // The first run only marks where to start, since there's nothing to maintain yet.
    if (!state) return yield* deps.storage.set(STATE, { last: now })
    if (now - state.last < DAY) return
    const transcripts = yield* collect(state.last, state.session)
    if (transcripts.length === 0) return yield* deps.storage.set(STATE, { ...state, last: now })
    const session = yield* prepareMaintenanceSession(state.pending)
    // Remember an unprompted session without advancing `last` so repeated prompt failures don't orphan sessions.
    if (state.pending !== session) {
      yield* deps.storage.set(STATE, { ...state, pending: session })
    }
    yield* deps.session.prompt({
      sessionID: session,
      text: maintenance(deps.directory, deps.skills, transcripts),
      delivery: "queue",
    })
    // Commit the watermark and clear pending only after the prompt is accepted.
    yield* deps.storage.set(STATE, { session, last: now })
  })

  return deps.lock ? deps.lock.withPermit(body) : body
}

export function isMaintenanceSession(metadata: Readonly<Record<string, unknown>> | undefined): boolean {
  return metadata?.[MAINTENANCE_METADATA_KEY] === true
}

export function cut(text: string) {
  if (text.length <= MESSAGE_LIMIT) return text
  return `${text.slice(0, MESSAGE_HEAD_LIMIT)}\n[cut]\n${text.slice(-MESSAGE_TAIL_LIMIT)}`
}
