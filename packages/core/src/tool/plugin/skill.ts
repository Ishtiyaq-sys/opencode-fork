export * as SkillTool from "./skill.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { ToolFailure } from "@opencode/ai/effect"
import path from "path"
import { Effect, Option, Schema } from "effect"
import { FSUtil } from "@opencode/util/fs-util"
import { Config } from "../../config.js"
import { Skill } from "../../skill.js"
import { Permission } from "../../permission.js"
import { Flag } from "../../flag.js"
import { SkillPool } from "../../skill-pool/pool.js"
import { SkillRuntimes } from "../../skill-runtime/runtime.js"
import { SkillFile } from "../../config/plugin/skill-file.js"
import { Orchestration } from "@opencode/schema/orchestration"
import { OrchestrationExecutive } from "../../orchestration/executive.js"
import { KeelService } from "../../orchestration/keel-service.js"
import { OrchestrationSkills } from "../../orchestration/skills.js"
import { PromptImproverCore } from "../../plugin/prompt-improver-core.js"
import { Session } from "../../session.js"
import { ContextIntelligence } from "../../session/context-intelligence.js"
import { PromptAssembler } from "../../session/prompt-assembler.js"

export const name = "skill"

export const Input = Schema.Struct({
  id: Skill.ID.annotate({ description: "The ID of an available skill or a skill explicitly referenced by the user" }),
})

export const Output = Schema.Struct({
  directory: Schema.String,
  content: Schema.String,
})
export const description = [
  "Load a specialized skill's instructions and resources into the current conversation when the task at hand matches its description.",
  "",
  "The skill ID must match an available skill or a skill explicitly referenced by the user.",
].join("\n")

export const toModelOutput = Skill.toModelOutput

const unableToLoad = (name: string, error?: unknown) =>
  new ToolFailure({ message: `Unable to load skill ${name}`, error })

/** The pool copy of the version this session loaded first, prepared like a live skill; undefined when the pool no longer holds it. */
const pinned = (fs: FSUtil.Interface, pool: SkillPool.Interface, skill: Skill.Info, hash: string) =>
  Effect.gen(function* () {
    const folder = pool.directory(skill.id, hash)
    const file = path.join(folder, "SKILL.md")
    const text = yield* fs.readFileStringSafe(file).pipe(Effect.orElseSucceed(() => undefined))
    const parsed = text ? SkillFile.parse(folder, file, text) : undefined
    if (parsed?._tag !== "Parsed") return undefined
    const prepared = yield* Skill.prepare(fs, { ...parsed.skill, id: skill.id, name: skill.name })
    return {
      directory: prepared.directory,
      output: `${prepared.output}\n\n(This session keeps the version of this skill it loaded first; the newer version loads in the next session.)`,
    }
  })

export const Plugin = {
  id: "opencode.tool.skill",
  effect: Effect.fn("SkillTool.Plugin")(function* (ctx: Context) {
    const fs = yield* FSUtil.Service
    const skills = yield* Skill.Service
    const permission = yield* Permission.Service
    const flags = yield* Effect.serviceOption(Flag.Service)
    const pool = yield* Effect.serviceOption(SkillPool.Service)
    const runtimes = Option.getOrUndefined(yield* Effect.serviceOption(SkillRuntimes.Service))
    const keel = Option.getOrUndefined(yield* Effect.serviceOption(KeelService.Service))
    const config = Option.getOrUndefined(yield* Effect.serviceOption(Config.Service))
    const sessions = Option.getOrUndefined(yield* Effect.serviceOption(Session.Service))
    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              const skill = yield* skills
                .resolve(input.id)
                .pipe(Effect.mapError((error) => unableToLoad(input.id, error)))
              if (!skill) return yield* unableToLoad(input.id)
              return yield* Effect.gen(function* () {
                yield* permission.assert({
                  action: name,
                  ...(yield* skills.approval(skill.id)),
                  ...Permission.invocation(context),
                })
                // `2.0A`: any skill the rules allow loads, however many this context holds: work turns up needs nobody planned. Two that
                // conflict load with a note that keeps them apart. Counted only after the permission check passed.
                // A skill the person set as a default (a writing voice) goes with any other, and the prompt improver ends before the
                // work begins, so neither counts.
                const usual = skill.id === PromptImproverCore.SKILL_ID || (config ? Config.defaultSkills(yield* config.entries()).some((name) => name === skill.id || name === skill.name) : false)
                const apart = keel && !usual ? yield* keel.hold({ sessionID: context.sessionID, skill: skill.id }) : undefined
                const files = yield* skills.files(skill.id)
                const current = yield* Skill.prepare(fs, { ...skill, content: yield* skills.instructions(skill.id) }, files)
                const live = Option.isSome(pool) && !Skill.isUri(skill.path) ? pool.value : undefined
                const hash = live ? yield* live.hash(current.directory) : undefined
                // `Y8`: a session keeps the version of a skill it first loaded; an update that landed meanwhile loads in the next session.
                const first = live ? yield* live.firstLoad(context.sessionID, skill.id) : undefined
                const kept = live && first && first !== hash ? yield* pinned(fs, live, skill, first) : undefined
                if (live && !kept && hash) {
                  // Keep a copy of what this session is shown, so a later load here can serve it again. `library` never loads by itself.
                  yield* live.add(current.directory, "library")
                  yield* live.recordLoad({ sessionID: context.sessionID, name: skill.id, hash })
                }
                // `X16`: the version this session is shown gets its dependencies installed once per hash.
                const shown = kept ? first : hash
                if (live && shown && runtimes && Option.isSome(flags) && (yield* flags.value.enabled("skill_runtime"))) {
                  yield* runtimes
                    .ensure({ sessionID: context.sessionID, skillDirectory: kept?.directory ?? current.directory, hash: shown })
                    .pipe(Effect.catch((error) => Effect.logWarning("skill runtime not built; its scripts run without installed dependencies", { skill: skill.id, error: error.message })))
                }
                const directory = kept?.directory ?? current.directory
                const content = [kept?.output ?? current.output, ...(apart ? [apart] : [])].join("\n\n")
                return {
                  output: { directory, content },
                  content,
                  metadata: { name: skill.name, directory },
                }
              }).pipe(Effect.mapError((error) => unableToLoad(input.id, error)))
            }),
        }),
      )
      .pipe(Effect.orDie)

    if (!keel || !sessions) return
    // `2.0A` Direct and Specialized requests: each user request in a top-level session gets its own allocation, of one
    // skill, or one per separate deliverable it asks for: no fitting skill means no text and no rules. Skills are never fanned out
    // from a word match (a live run spawned six subagents that way); a second skill is refused at load time and pointed to its own subagent. Nodes and subagents are
    // allocated where they are created, so they are skipped here.
    const topLevel = (sessionID: Session.ID) =>
      Orchestration.isNodeSession(sessionID)
        ? Effect.succeed(false)
        : sessions.get(sessionID).pipe(
            Effect.map((found) => !found.parentID),
            Effect.orElseSucceed(() => false),
          )
    const releaseAll = (sessionID: string) =>
      keel.active(sessionID).pipe(Effect.flatMap((items) => Effect.forEach(items, (item) => keel.release(item.id), { discard: true })))
    yield* ctx.session.hook("prompt", (event) =>
      Effect.gen(function* () {
        if (!(yield* topLevel(event.sessionID))) return
        yield* releaseAll(event.sessionID)
        const found = yield* sessions.get(event.sessionID).pipe(Effect.orElseSucceed(() => undefined))
        const catalog = yield* skills.list().pipe(Effect.orElseSucceed(() => []))
        // "Continue" and "make it blue" go on with the mission, whose skill they do not name again.
        const follows = OrchestrationExecutive.followUp(event.prompt.text)
        const mission = follows ? ContextIntelligence.missionOf(ContextIntelligence.getSessionState(event.sessionID))?.contract?.request : undefined
        const task = mission && (follows === "continue" || OrchestrationSkills.needed({ task: event.prompt.text, catalog }).length === 0) ? mission : event.prompt.text
        const allocation = yield* keel.allocate({ owner: event.sessionID, entry: "direct", task, capacity: OrchestrationSkills.needed({ task, catalog }).length || 1, parents: [found?.permissions ?? []] })
        ContextIntelligence.noteAllocation(
          event.sessionID,
          allocation.topology === "none" ? "single" : allocation.topology,
          allocation.specialists.flatMap((item) => [item.skill, ...item.also].map((skill) => skill.id)),
        )
      }),
    )
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        const [allocation] = yield* keel.active(event.sessionID)
        // A context that already holds another skill is not told to load this one: admission would refuse it.
        const held = yield* keel.holding(event.sessionID)
        const allocated = allocation?.specialists.map((item) => [item.skill, ...item.also].map((skill) => skill.id)) ?? []
        const main = allocated.length === 1 ? allocated[0]![0]! : undefined
        // What an earlier request of this conversation loaded may not go with this one's skill; the work then needs its own context.
        const clash = main === undefined || held.includes(main) ? undefined : (yield* Effect.forEach(held, (id) => keel.conflict(id, main).pipe(Effect.map((why) => (why ? { id, why } : undefined))))).find((item) => item !== undefined)
        const text =
          allocation?.entry !== "direct"
            ? undefined
            : clash
              ? `Keel chose the skill \`${main}\` for this request. This conversation holds \`${clash.id}\`, and ${clash.why}, so the work goes best to a subagent with \`skill: "${allocated[0]!.join(", ")}"\` and all it needs to know; then check its result. If you do it yourself, load \`${main}\` here first.`
              : KeelService.note(allocation)
        // Work that goes to a run needs the skill where the work is done, not in the conversation that hands it over.
        const mode = ContextIntelligence.getSessionState(event.sessionID)?.decision.mode
        if (text && allocated.length > 0 && (mode === "orchestrated" || mode === "quality_first") && "orchestration_run" in event.tools)
          return PromptAssembler.turn(
            event,
            allocated.length === 1
              ? `Keel chose ${allocated[0]!.map((id) => `\`${id}\``).join(" and ")} for this work. Pass it on as \`skills: ${JSON.stringify(allocated[0])}\` in orchestration_run; load skills here only if you do the work yourself.`
              : `This work has ${allocated.length} separate parts, each with its own skills. Make one orchestration_run call per part, issued together unless a part needs another's result: ${allocated.map((ids) => `\`skills: ${JSON.stringify(ids)}\``).join(", ")}, each with only its part of the mission and only its own files in \`writeScope\` and \`checks\`. Do not load these skills here.`,
          )
        if (text) PromptAssembler.turn(event, text)
      }),
    )
    yield* ctx.session.hook("experimental.idle", (event) => releaseAll(event.sessionID))
  }),
}
