export * as SkillIsolationPlugin from "./skill-isolation-plugin.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import type { SessionContext as SessionContextEvent } from "@opencode/plugin/effect/session"
import { Effect, Option, Schema } from "effect"
import { Agent } from "@opencode/schema/agent"
import path from "path"
import { Config } from "../config.js"
import { Flag } from "../flag.js"
import { Model } from "../model.js"
import { Registry } from "../registry/registry.js"
import { Session } from "../session.js"
import { Skill } from "../skill.js"
import { SkillTool } from "../tool/plugin/skill.js"
import { SkillIsolation } from "./skill-isolation.js"
import { PromptAssembler } from "../session/prompt-assembler.js"
import { PromptImproverCore } from "../plugin/prompt-improver-core.js"

/**
 * Keeps one conversation's skills whole and apart (flag `skill_isolation`). Each Session is its own conversation, so the skills it
 * loads are tracked under its own id: a worker started with `skills: [...]` has a fresh context and a fresh set.
 *
 * A load is the `skill` tool, a `read` of a `SKILL.md` (the skill library and `keel use --mode read`), `keel use`, or a skill the
 * person invoked. A load's result is never truncated; a read that stopped short of the end is replaced by the whole file. A skill
 * loaded again is not repeated, and one that does a job a loaded skill owns is told so beside its result. On every request the
 * loaded skills and their scopes are restated, and any whose text a compaction dropped is put back whole.
 *
 * When a skill with known text joins others, one model call reads it beside each loaded skill it has not been read with, in a
 * short-lived child Session so the conversation's history is neither sent nor changed, and names the rules that contradict.
 */

const decodeSkillInput = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }))
const decodeReadInput = Schema.decodeUnknownOption(Schema.Struct({ path: Schema.String }))
const KEEL_USE = /\bkeel\s+use\s+(?:--\S+\s+)*([\w./~-]+)/

export const Plugin = {
  id: "opencode.skill-isolation",
  effect: Effect.fn("SkillIsolationPlugin.Plugin")(function* (ctx: Context) {
    const skills = yield* Skill.Service
    const flags = yield* Flag.Service
    const sessions = yield* Session.Service
    const config = yield* Config.Service
    const registry = yield* Effect.serviceOption(Registry.Service)
    // `P5`: pairs read in an earlier run are not read again.
    if (Option.isSome(registry))
      for (const row of yield* registry.value.verdicts())
        if (!SkillIsolation.checked.has(row.key)) SkillIsolation.checked.set(row.key, row.clashes as ReadonlyArray<SkillIsolation.Clash>)
    // The model each Session's last request used: a Session need not store one, and the check uses the same model.
    const models = new Map<string, Model.Ref>()
    /** Reads `next` beside `partners` in the scratch Session and records what clashes; a reason when the check could not run. */
    const compare = (scratchID: Session.ID, next: SkillIsolation.Active, partners: ReadonlyArray<SkillIsolation.Active>) =>
      Effect.gen(function* () {
        const answer = yield* sessions
          .generate({ sessionID: scratchID, prompt: SkillIsolation.checkPrompt(next, partners) })
          .pipe(Effect.ensuring(sessions.remove(scratchID).pipe(Effect.ignore)))
        const clashes = SkillIsolation.record(answer.text, next, partners)
        if (clashes !== undefined && Option.isSome(registry))
          yield* Effect.forEach(
            partners,
            (partner) => {
              const key = SkillIsolation.pairKey(partner, next)
              return registry.value.saveVerdict(key, SkillIsolation.checked.get(key) ?? [])
            },
            { discard: true },
          )
        return clashes === undefined ? { failed: "the model's answer was not the JSON asked for" } : { clashes }
      }).pipe(Effect.catchCause(() => Effect.succeed({ failed: "the model call failed" })))

    /** At a load: a short-lived child Session of the conversation, on its own model. */
    const check = (sessionID: Session.ID, next: SkillIsolation.Active, partners: ReadonlyArray<SkillIsolation.Active>) =>
      Effect.gen(function* () {
        const parent = yield* sessions.get(sessionID)
        const scratch = yield* sessions.create({
          parentID: sessionID,
          title: `Skill check: ${next.id}`,
          // The hidden agent for side calls over text; the model is the conversation's own, set below.
          agent: Agent.ID.make("compaction"),
          ...((models.get(sessionID) ?? parent.model) && { model: models.get(sessionID) ?? parent.model }),
        })
        return yield* compare(scratch.id, next, partners)
      }).pipe(Effect.catchCause(() => Effect.succeed({ failed: "the model call failed" })))

    yield* ctx.tool.hook("execute.after", (event) =>
      Effect.gen(function* () {
        if (event.status !== "completed" || !(yield* flags.enabled("skill_isolation"))) return
        const next = yield* loaded(event, skills, ctx.location.directory)
        // The prompt improver is a step before the work, so its rules never meet another skill's.
        if (!next || next.skill.id === PromptImproverCore.SKILL_ID) return
        const claimed = SkillIsolation.claim(SkillIsolation.state.get(event.sessionID) ?? [], next.skill)
        SkillIsolation.remember(event.sessionID, claimed.active)
        const content = claimed.repeat
          ? `Skill \`${claimed.repeat.id}\` is already loaded in this conversation; its whole text is above, or in the system prompt after a compaction, so it is not repeated.`
          : (next.content ?? event.result.content)
        const partners = claimed.repeat ? [] : SkillIsolation.unchecked(claimed.active, next.skill)
        const checkedNow = partners.length === 0 ? undefined : yield* check(event.sessionID, next.skill, partners)
        const found = claimed.repeat
          ? []
          : [...SkillIsolation.cached(claimed.active.filter((item) => !partners.includes(item)), next.skill), ...(checkedNow && "clashes" in checkedNow ? checkedNow.clashes : [])]
        SkillIsolation.addClashes(event.sessionID, found)
        const note = [
          ...claimed.notes,
          ...(checkedNow && "failed" in checkedNow
            ? [`Skill check: could not compare \`${next.skill.id}\` with the loaded skills (${checkedNow.failed}); keep them apart by their scopes.`]
            : []),
          ...[SkillIsolation.clashNote(next.skill, found)].filter((line) => line !== undefined),
        ].join("\n")
        event.result = {
          ...event.result,
          content: note === "" ? content : typeof content === "string" ? `${content}\n\n${note}` : content !== undefined ? [...content, { type: "text" as const, text: note }] : note,
          // A skill is instructions: a cut tail drops rules the model would then not know it is missing. A `keel use` only
          // names the skill, so its shell output keeps the usual limit.
          ...(next.skill.text !== undefined && { metadata: { ...event.result.metadata, truncated: false } }),
        }
      }),
    )

    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (!(yield* flags.enabled("skill_isolation"))) return
        if (models.size > 500) models.clear()
        models.set(event.sessionID, event.model)
        const haystack = JSON.stringify(event.messages)
        const catalog = yield* skills.list().pipe(Effect.orElseSucceed(() => []))
        // A skill the person invoked arrives as a `<skill_content>` block in their message, not through a tool. Configured
        // default skills count as invoked in every conversation; their text is not in the messages, so it is restored below.
        const defaults = HELPER_AGENTS.has(event.agent) ? [] : Config.defaultSkills(yield* config.entries())
        const installed = (names: ReadonlyArray<string>) =>
          names.flatMap((name) => {
            const found = catalog.find((item) => item.name === name || item.id === name)
            return found ? [native(found)] : []
          })
        // A long default skill is offered, not sent with every request: "18% of 2350" does not need nine thousand tokens of
        // writing rules. The `skill` tool loads it whole when its work comes up.
        const usual = installed(defaults)
        const offered = usual.filter((item) => (item.text?.length ?? 0) > DEFAULT_SKILL_INLINE && !(SkillIsolation.state.get(event.sessionID) ?? []).some((held) => held.id === item.id))
        const canLoad = "skill" in event.tools
        if (canLoad && offered.length > 0) PromptAssembler.system(event, "skill-protocol", offer(offered))
        const invoked = [...installed(SkillIsolation.named(haystack)), ...usual.filter((item) => !canLoad || !offered.includes(item))]
        const active = invoked.reduce(
          (all, skill) => SkillIsolation.claim(all, skill).active,
          SkillIsolation.state.get(event.sessionID) ?? [],
        )
        SkillIsolation.remember(event.sessionID, active)
        const found = SkillIsolation.clashesOf(event.sessionID, active)
        // The losing rule is marked in the skill's own text wherever the model reads it: the load's result or a restored copy.
        const mark = (text: string) =>
          active
            .filter((item) => item.marker !== undefined && text.includes(item.marker))
            .reduce((current, owner) => SkillIsolation.annotate(current, found, owner), text)
        if (found.length > 0) event.messages = event.messages.map((message) => marked(message, mark))
        const protocol = SkillIsolation.protocol(active, found)
        if (protocol) PromptAssembler.system(event, "skill-protocol", protocol)
        SkillIsolation.dropped(active, haystack).forEach((item) =>
          PromptAssembler.system(event, "skill-restore", SkillIsolation.annotate(SkillIsolation.restore(item), found, item)),
        )
      }),
    )
  }),
}

type RequestMessage = SessionContextEvent["messages"][number]

/** Side agents that write no prose for people (titles, summaries, compaction, the skill check): default skills stay out. */
const HELPER_AGENTS: ReadonlySet<string> = new Set(["compaction", "title", "summary"])

/** Longer default skills are loaded when their work comes up. About 1,500 tokens. */
const DEFAULT_SKILL_INLINE = 6_000

const offer = (skills: ReadonlyArray<SkillIsolation.Active>) =>
  [
    "The user wants these skills used by default. Load one with the skill tool before you do the work it is for, such as writing or rewriting a document, a README, a post or a letter. A chat reply, code, a commit message, a tool call or notes that another agent will read is not that work: do not load a skill for it, and do not run a skill's own checks, or an AI detector, on it.",
    ...skills.map((item) => `- ${item.id}: ${(item.description ?? item.name).replace(/\s+/g, " ").trim().slice(0, 300)}`),
  ].join("\n")

/** `message` with `mark` applied to the text of its user parts and tool results; the same object when nothing changed. */
const marked = (message: RequestMessage, mark: (text: string) => string): RequestMessage => {
  if (message.role === "user") {
    const content = message.content.map((part) => (part.type === "text" ? { ...part, text: mark(part.text) } : part))
    return content.every((part, index) => part === message.content[index] || (part.type === "text" && part.text === (message.content[index] as typeof part).text)) ? message : { ...message, content }
  }
  if (message.role !== "tool" && message.role !== "assistant") return message
  let changed = false
  const content = message.content.map((part) => {
    if (part.type !== "tool-result") return part
    const result = part.result
    if (result.type === "text" && typeof result.value === "string") {
      const text = mark(result.value)
      if (text === result.value) return part
      changed = true
      return { ...part, result: { ...result, value: text } }
    }
    if (result.type !== "content") return part
    const value = result.value.map((item) => (item.type === "text" ? { ...item, text: mark(item.text) } : item))
    if (value.every((item, index) => item.type !== "text" || item.text === (result.value[index] as typeof item).text)) return part
    changed = true
    return { ...part, result: { ...result, value } }
  })
  return changed ? ({ ...message, content } as RequestMessage) : message
}

const native = (found: Skill.Info): SkillIsolation.Active => ({
  id: found.id,
  name: found.name,
  source: "native",
  text: found.content,
  marker: `<skill_content name="${found.name}">`,
  ...(found.description ? { description: found.description } : {}),
})

/** The skill a finished tool call put into the conversation, if it was a load, and the whole text to show when the tool showed less. */
const loaded = (
  event: {
    readonly tool: string
    readonly input: unknown
    readonly codemode: boolean
    readonly result: { readonly metadata?: Record<string, unknown>; readonly content?: unknown }
  },
  catalog: Skill.Interface,
  directory: string,
): Effect.Effect<{ readonly skill: SkillIsolation.Active; readonly content?: string } | undefined> => {
  if (event.tool === SkillTool.name) {
    const id = decodeSkillInput(event.input).pipe(Option.getOrUndefined)?.id
    if (!id) return Effect.succeed(undefined)
    return catalog.list().pipe(
      Effect.map((all) => all.find((item) => item.id === id)),
      Effect.map((found) => (found ? { skill: native(found) } : undefined)),
      Effect.orElseSucceed(() => undefined),
    )
  }
  // Inside Code Mode the read's text goes to a program, not to the conversation, so it is not a load.
  if (event.tool === "read" && !event.codemode) {
    const input = decodeReadInput(event.input).pipe(Option.getOrUndefined)
    if (!input || path.basename(input.path) !== "SKILL.md") return Effect.succeed(undefined)
    const file = path.resolve(directory, input.path)
    return Effect.promise(() => Bun.file(file).text()).pipe(
      Effect.map((text) => {
        const name = /^---\n[\s\S]*?^name:\s*["']?([^"'\n]+?)["']?\s*$/m.exec(text)?.[1] ?? path.basename(path.dirname(file))
        const description = /^---\n[\s\S]*?^description:\s*["']?(.+?)["']?\s*$/m.exec(text)?.[1]
        const skill: SkillIsolation.Active = { id: name, name, source: "file", text, marker: file, ...(description ? { description } : {}) }
        // The read tool pages long files and shows only an excerpt of an oversized line; a skill is shown whole, under the same path.
        return event.result.metadata?.truncated === true || /characters are shown below\]/.test(JSON.stringify(event.result.content ?? ""))
          ? { skill, content: [`<skill_content name="${name}" path="${file}">`, text.trim(), "</skill_content>"].join("\n") }
          : { skill }
      }),
      Effect.catchDefect(() => Effect.succeed(undefined)),
    )
  }
  const command = event.tool === "shell" && typeof event.input === "object" && event.input !== null && "command" in event.input ? String(event.input.command) : ""
  const id = KEEL_USE.exec(command)?.[1]
  return Effect.succeed(id ? { skill: { id, name: id.slice(id.lastIndexOf("/") + 1), source: "keel" as const } } : undefined)
}
