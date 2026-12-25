export * as PromptImproverPlugin from "./prompt-improver.js"

/**
 * Built-in Prompt Improver plugin for OpenCode.
 *
 * Enabled by default in `"vague"` mode across all builds so vague prompts get
 * repo-grounded research, clarifying questions (1-6), and an improved prompt
 * next to the untouched user message, while clear prompts (detected via the
 * free keyword pre-check) proceed immediately with zero extra overhead.
 *
 * Also registers the bundled `prompt-improver` skill (unless the user already
 * defines one) and the `/improve` rewrite-only command.
 */
import { define } from "@opencode/plugin/effect/plugin"
import type { SessionRequestMessage } from "@opencode/plugin/effect/session"
import { AbsolutePath } from "@opencode/schema/schema"
import { Effect } from "effect"
import { Config } from "../config.js"
import { Skill } from "../skill.js"
import {
  METADATA_KEY,
  RepoCache,
  SKILL_ID,
  improveOnlyMessage,
  inject,
  parseSkill,
  prepare,
  readOptions,
  type Options,
} from "./prompt-improver-core.js"
import { skillFiles, skillSource } from "./skill/prompt-improver/files.js"

const STORAGE_ENABLED_KEY = "enabled"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function resolveOptions(
  configured: boolean | Record<string, unknown> | undefined,
  pluginOptions: unknown,
  storedEnabled: unknown,
): Options {
  const fromPlugin = isRecord(pluginOptions) ? pluginOptions : undefined
  const base =
    configured === undefined
      ? readOptions(fromPlugin)
      : typeof configured === "boolean"
        ? readOptions(configured ? fromPlugin : { ...(fromPlugin ?? {}), enabled: false })
        : readOptions({ ...(fromPlugin ?? {}), ...configured })
  if (typeof storedEnabled === "boolean") return { ...base, enabled: storedEnabled }
  return base
}

export const Plugin = define({
  id: "opencode.prompt.improver",
  effect: Effect.fn("PromptImproverPlugin")(function* (ctx) {
    const config = yield* Config.Service
    const skills = yield* Skill.Service
    const cache = new RepoCache()
    const seenSessions = new Set<string>()

    const currentOptions = Effect.fn("PromptImproverPlugin.options")(function* () {
      const entries = yield* config.entries().pipe(Effect.orElseSucceed(() => []))
      const experimental = Config.latest(entries, "experimental")?.prompt_improver
      const storedEnabled = yield* ctx.storage.get(STORAGE_ENABLED_KEY).pipe(Effect.orElseSucceed(() => undefined))
      return resolveOptions(experimental, ctx.options, storedEnabled)
    })

    const initial = yield* currentOptions()

    if (initial.registerSkill) {
      const parsed = parseSkill(skillSource)
      const skillID = Skill.ID.make(SKILL_ID)
      yield* skills.transform((editor) => {
        if (editor.get(skillID)) return
        editor.add(
          Skill.Info.make({
            id: skillID,
            name: Skill.Name.make(parsed.name),
            description: parsed.description,
            autoinvoke: true,
            path: AbsolutePath.make(`skill://${SKILL_ID}/SKILL.md`),
            content: parsed.content,
          }),
          skillFiles,
        )
      })
    }

    if (initial.command) {
      const commandName = initial.command
      yield* ctx.command.transform((editor) => {
        editor.add({
          name: commandName,
          description: "Rewrite a prompt into a sharper, repo-grounded version without executing it",
          execute: (input) =>
            ctx.session
              .prompt({
                ...input.prompt,
                sessionID: input.sessionID,
                text: improveOnlyMessage(input.prompt.text),
                delivery: input.delivery,
              })
              .pipe(Effect.asVoid),
        })
      })
    }

    yield* ctx.command.transform((editor) => {
      editor.add({
        name: "prompt-improver",
        description: "Toggle automatic prompt improver [on|off|toggle|status]",
        execute: (input) =>
          Effect.gen(function* () {
            const arg = input.prompt.text.trim().toLowerCase()
            const current = yield* currentOptions()
            if (arg === "status") {
              const statusText = `Prompt improver is ${current.enabled ? `ON (mode: ${current.mode})` : "OFF"}.`
              return yield* ctx.session
                .synthetic({
                  sessionID: input.sessionID,
                  text: statusText,
                  description: statusText,
                  resume: false,
                })
                .pipe(Effect.asVoid)
            }
            if (arg !== "" && arg !== "toggle" && arg !== "on" && arg !== "off") {
              return yield* Effect.fail(new Error("Usage: /prompt-improver [on|off|toggle|status]"))
            }
            const next = arg === "on" ? true : arg === "off" ? false : !current.enabled
            yield* ctx.storage.set(STORAGE_ENABLED_KEY, next)
            const notice = next
              ? `Prompt improver enabled (mode: ${current.mode}).`
              : "Prompt improver disabled. Run /prompt-improver on to re-enable."
            yield* ctx.session.synthetic({
              sessionID: input.sessionID,
              text: notice,
              description: next ? "Prompt improver enabled" : "Prompt improver disabled",
              resume: false,
            })
          }),
      })
    })

    yield* ctx.session.hook("prompt", (event) =>
      Effect.gen(function* () {
        const options = yield* currentOptions()
        if (!options.enabled) return

        const session = yield* ctx.session
          .get({ sessionID: event.sessionID })
          .pipe(Effect.orElseSucceed(() => undefined))

        const directory = session?.location?.directory ?? ctx.location.directory
        const child = session?.parentID !== undefined

        const seen = seenSessions.has(event.sessionID)
        const firstPrompt = seen
          ? false
          : yield* ctx.session
              .context({ sessionID: event.sessionID })
              .pipe(
                Effect.map((messages) => messages.length === 0),
                Effect.orElseSucceed(() => true),
              )
        seenSessions.add(event.sessionID)

        const mark = yield* Effect.promise(() =>
          prepare(event.prompt.text, options, { directory, firstPrompt, child, cache }),
        )
        if (!mark) return
        event.metadata = { ...(event.metadata ?? {}), [METADATA_KEY]: mark }
      }),
    )

    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        const options = yield* currentOptions()
        if (!options.enabled) return
        event.messages = inject(event.messages) as Array<SessionRequestMessage>
      }),
    )
  }),
})
