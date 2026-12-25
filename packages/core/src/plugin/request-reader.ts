export * as RequestReaderPlugin from "./request-reader.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Orchestration } from "@opencode/schema/orchestration"
import { Clock, Duration, Effect, Option, Schema } from "effect"
import { Config } from "../config.js"
import { ConfigEntryObserver } from "../config/plugin/entry-observer.js"
import { Flag } from "../flag.js"
import { Generate } from "../generate.js"
import { Model } from "../model.js"
import { OrchestrationExecutive } from "../orchestration/executive.js"
import { OrchestrationSkills } from "../orchestration/skills.js"
import { Session } from "../session.js"
import { Skill } from "../skill.js"
import { SkillLibrary } from "../skill-pool/library.js"
import { SkillPool } from "../skill-pool/pool.js"

const JOBS: Readonly<Record<string, string>> = {
  writing: "humanizer",
  spreadsheet: "xlsx",
  slides: "pptx",
  word: "docx",
  pdf: "pdf",
  page: "frontend-design",
  debugging: "systematic-debugging",
  tests: "test-driven-development",
  review: "code-review",
  security: "audit-security",
}

/** Every installed skill, named with the first sentence of what it says of itself: a shortlist by words lost one right skill in eight. */
const listed = (skills: ReadonlyArray<{ readonly id: string; readonly description?: string }>) =>
  skills.map((skill) => `${skill.id}: ${(skill.description ?? "").replace(/\s+/g, " ").split(/(?<=[.!?])\s/)[0]!.trim()}`).join("\n")

export const question = (request: string, skills: ReadonlyArray<Pick<Skill.Info, "id" | "description">> = []) => `${skills.length === 0 ? "" : `Installed skills, each a guide for one kind of work:
${listed(skills)}

`}Sort one request a person typed to a coding and office assistant. The request may be in any language and have typos.
Reply with JSON only: {"kind": "open" | "find" | "question" | "small" | "work", "parts": <number of separate things to make>, "jobs": [...], "agents": true | false, "certain": true | false, "craft": "..."${skills.length === 0 ? "" : `, "skills": [...]`}}

kind: "open" when something that already exists on the person's computer (a folder, file, project, app, page, window) is to be opened or shown; "find" when it is only to be located; "question" when it only asks to be told something; "small" for one quick edit or command; "work" for anything that takes several steps.
parts: 1 unless it asks for separate things (a page and a report), or for both the server and the user interface of an app.
jobs, only those the request clearly needs, and none for "open" or "find", from: ${Object.keys(JOBS).join(", ")}. "writing" is a text people read (letter, post, readme); "page" is anything seen in a browser; "debugging" is something that does not work.
agents: true only when it asks for several agents or workers.
certain: true only when it asks to be sure, exact or double-checked, or would destroy data that cannot be brought back.
craft: one to three plain English words for the platform, program, file format or craft a specialist's guide would help with ("helm chart", "openscad", "notion"). "" for everyday programming, for the jobs above, and for small things. Never a name of a person, company or project, and nothing private: it is looked up in public.${skills.length === 0 ? "" : `
skills: ids from the list above whose guide a person who knows this work would open for this request, the one that fits best first. Match the work that is asked for, not a word it shares. When several do the same job, give only the best one; a second one only for a different part of the same request. [] for a question, a small edit, a rename, a setting, small talk, and whenever no skill is about this work.`}

Request: ${JSON.stringify(request.slice(0, 2_000))}`

/** Asked only when no installed skill fits: the library is long, and most requests never need it. */
export const libraryQuestion = (request: string, skills: ReadonlyArray<{ readonly id: string; readonly description?: string }>) => `A library of guides, each for one kind of work:
${listed(skills)}

Which one would a person who knows the work open for the request below? Match the work itself, its platform and its result, not a word it shares. Most requests need none: then answer "".
Reply with JSON only: {"skill": "<id from the list, or empty>"}

Request: ${JSON.stringify(request.slice(0, 2_000))}`
const Pick = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ skill: Schema.String })))
export const parsePick = (text: string) => Option.getOrUndefined(Pick(/\{[\s\S]*\}/.exec(text)?.[0]))?.skill.trim() || undefined

const Answer = Schema.fromJsonString(
  Schema.Struct({
    kind: Schema.Literals(["open", "find", "question", "small", "work"]),
    parts: Schema.Number,
    jobs: Schema.Array(Schema.String),
    agents: Schema.Boolean,
    certain: Schema.Boolean,
    craft: Schema.optionalKey(Schema.String),
    skills: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
)

const CRAFT = /^[\p{L}\p{N}+#.-]+(?: [\p{L}\p{N}+#.-]+){0,2}$/u

export const parse = (text: string): OrchestrationSkills.Reading | undefined => {
  const answer = Schema.decodeUnknownOption(Answer)(/\{[\s\S]*\}/.exec(text)?.[0])
  if (Option.isNone(answer)) return undefined
  const { kind, parts, jobs, agents, certain } = answer.value
  const craft = answer.value.craft?.trim() ?? ""
  if (kind === "open" || kind === "find") return { jobs: [], errand: kind, work: false, several: false, certain }
  if (kind === "question") return { jobs: [], work: false, several: false, certain: false }
  const skills = (answer.value.skills ?? []).map((id) => id.trim()).filter((id) => id !== "")
  return { jobs: jobs.flatMap((job) => JOBS[job] ?? []), work: kind === "work", several: agents || parts > 1, certain, ...(craft.length >= 3 && CRAFT.test(craft) ? { craft } : {}), ...(skills.length > 0 ? { skills } : {}) }
}

const SMALL_TALK = /^(?:hi|hello|hey|yo|thanks?|thx|nice|cool|great|good|wow|lol|ok(?:ay)?|yes|yeah|no|sure)\b(?:[\s,.!]+\S+){0,4}$/i

/**
 * The word rules found no job in a request that is not plainly a question, small talk or a follow-up, or only a noun of one:
 * "mera website wala folder kholo" names a website, and no word they know says to make or to open it.
 */
export const unsure = (text: string) => {
  if (text.trim().split(/\s+/).length < 3 || SMALL_TALK.test(text.trim()) || OrchestrationExecutive.followUp(text) !== undefined || OrchestrationExecutive.isQuestionOnly(text)) return false
  const { decision, emergencyMarkers, injectionDetected } = OrchestrationExecutive.plan({ prompt: text })
  const { errand, jobs, deliverables } = OrchestrationSkills.described(text)
  if (errand) return false
  const nounOnly = jobs.length > 0 && jobs.length === deliverables.length && !OrchestrationSkills.makes(text)
  return emergencyMarkers.length === 0 && !injectionDetected && (decision.mode === "direct" || decision.mode === "specialized") && (jobs.length === 0 || nounOnly)
}

const Stored = Schema.Struct({ jobs: Schema.Array(Schema.String), errand: Schema.optionalKey(Schema.Literals(["open", "find"])), work: Schema.Boolean, several: Schema.Boolean, certain: Schema.Boolean, craft: Schema.optionalKey(Schema.String), skills: Schema.optionalKey(Schema.Array(Schema.String)), library: Schema.optionalKey(Schema.String) })
/** The reading alone is kept, never the request: forgetting a project must not leave its words here. */
const keyOf = (sessionID: string) => `reading:${sessionID}`

/** The request a kept reading belongs to: the newest one the wordings do not know. */
export const readRequest = (typed: ReadonlyArray<string>) => typed.find(unsure)

const CHEAP = /flash|lite|mini|nano|haiku|luna/i
const LIMIT = Duration.seconds(8)
const REST_MS = 10 * 60_000
/** How many models are asked for one request before the wordings have to do. */
const TRIES = 3

/** A second reading of a request by a small model, where the fixed English wordings of the first say nothing. Without an answer the rules stand. */
export const Plugin = define({
  id: "opencode.request.reader",
  effect: (ctx) =>
    Effect.gen(function* () {
      const config = yield* Config.Service
      const flags = yield* Flag.Service
      const generate = yield* Generate.Service
      const models = yield* Model.Service
      const sessions = yield* Session.Service
      const installed = yield* Skill.Service
      const pool = yield* Effect.serviceOption(SkillPool.Service)
      const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, Effect.void)
      /** Until when a model that gave no usable answer is not asked again: its quota may be used up while the next one's is not. */
      const resting = new Map<string, number>()
      const nameOf = (ref: Model.Ref) => `${ref.providerID}/${ref.id}`
      /** The small models of the conversation's own provider, then the conversation's model: a request is read by nobody else. */
      const readers = (session: Session.Info) =>
        Effect.gen(function* () {
          const providerID = session.model?.providerID ?? (yield* models.default())?.providerID
          if (!providerID) return []
          const small = yield* models.small(providerID)
          const cheap = (yield* models.available()).filter((model) => model.providerID === providerID && CHEAP.test(model.id))
          const refs = [...(small ? [small] : []), ...cheap].map((model) => Model.Ref.make({ providerID: model.providerID, id: model.id }))
          const own = session.model ? [Model.Ref.make({ providerID: session.model.providerID, id: session.model.id })] : []
          const now = yield* Clock.currentTimeMillis
          const unique = [...new Map([...refs, ...own].map((ref) => [nameOf(ref), ref])).values()].filter((ref) => now >= (resting.get(nameOf(ref)) ?? 0))
          // The conversation's own model is asked last, and always has a turn.
          return [...unique.slice(0, TRIES - 1), ...own.filter((ref) => now >= (resting.get(nameOf(ref)) ?? 0) && !unique.slice(0, TRIES - 1).some((item) => nameOf(item) === nameOf(ref)))]
        })
      const ask = <A>(prompt: string, refs: ReadonlyArray<Model.Ref>, read: (text: string) => A | undefined) =>
        Effect.gen(function* () {
          for (const ref of refs) {
            const answer = yield* generate.text({ prompt, model: ref }).pipe(Effect.timeoutOption(LIMIT), Effect.orElseSucceed(() => Option.none<string>()))
            const value = Option.isSome(answer) ? read(answer.value) : undefined
            if (value !== undefined) return value
            resting.set(nameOf(ref), (yield* Clock.currentTimeMillis) + REST_MS)
          }
          return undefined
        })
      const read = (request: string, session: Session.Info) =>
        Effect.gen(function* () {
          const refs = yield* readers(session)
          if (refs.length === 0) return undefined
          const listing = yield* installed.list().pipe(Effect.orElseSucceed(() => []))
          const first = yield* ask(question(request, listing), refs, parse)
          const library = first?.work && !first.skills && first.jobs.length === 0 && Option.isSome(pool) ? SkillLibrary.near(request, yield* SkillLibrary.held(pool.value, listing.map((skill) => skill.id))) : []
          const id = library.length === 0 ? undefined : yield* ask(libraryQuestion(request, library), yield* readers(session), (text) => parsePick(text) ?? "")
          const found = library.find((skill) => skill.id === id)
          return first && found ? { ...first, library: SkillLibrary.offer(found) } : first
        })
      const keep = (request: string, session: Session.Info) =>
        Effect.gen(function* () {
          const reading = yield* read(request, session)
          if (!reading) return
          OrchestrationSkills.learn(request, { ...reading, skills: reading.skills ?? [] })
          yield* ctx.storage.set(keyOf(session.id), { ...reading, jobs: [...reading.jobs], ...(reading.skills ? { skills: [...reading.skills] } : {}) })
        })
      const unset = OrchestrationSkills.setReader((request, sessionID) =>
        Effect.gen(function* () {
          const resolved = flags.resolve(loaded.entries)
          if (!resolved.request_reader.enabled || !resolved.executive_kernel.enabled) return
          const reading = yield* read(request, yield* sessions.get(sessionID as Session.ID))
          // For its skill only: a helper's brief never changes how its parent's request is handled.
          if (reading) OrchestrationSkills.learn(request, { ...reading, skills: reading.skills ?? [] })
        }).pipe(Effect.ignore),
      )
      yield* Effect.addFinalizer(() => Effect.sync(unset))
      yield* ctx.session.hook("prompt", (event) =>
        Effect.gen(function* () {
          const resolved = flags.resolve(loaded.entries)
          if (!resolved.request_reader.enabled || !resolved.executive_kernel.enabled || Orchestration.isNodeSession(event.sessionID)) return
          if (OrchestrationExecutive.followUp(event.prompt.text)) {
            const typed = (yield* sessions.messages({ sessionID: event.sessionID, type: "user", order: "desc", limit: 50 })).flatMap((message) => (message.type === "user" ? [message.text] : []))
            const request = readRequest(typed)
            if (!request || OrchestrationSkills.wasRead(request)) return
            const kept = Schema.decodeUnknownOption(Stored)(yield* ctx.storage.get(keyOf(event.sessionID)))
            if (Option.isSome(kept)) return OrchestrationSkills.learn(request, kept.value)
            // Nobody could read it then, as when the provider's quota was used up; the person may have chosen another model since.
            const session = yield* sessions.get(event.sessionID)
            if (!session.parentID && !session.time.archived) yield* keep(request, session)
            return
          }
          if (!unsure(event.prompt.text)) return
          yield* ctx.storage.remove(keyOf(event.sessionID))
          const session = yield* sessions.get(event.sessionID)
          // A helper's brief, and the harness's own archived chores, are not a person's words.
          if (session.parentID || session.time.archived) return
          yield* keep(event.prompt.text, session)
        }).pipe(Effect.ignore),
      )
    }),
})
