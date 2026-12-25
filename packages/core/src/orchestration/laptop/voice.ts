export * as LaptopVoice from "./voice.js"

import { existsSync } from "fs"
import { chmod, mkdtemp, rm } from "fs/promises"
import os from "os"
import path from "path"
import { Duration, Effect, Fiber, Ref, Schedule } from "effect"
import { LaptopPanic } from "./panic.js"
import { LaptopRisk } from "./risk.js"
import { LaptopSpeech } from "./speech.js"
import { LaptopVision } from "./vision.js"

/**
 * The hands-free voice loop (`H4`, feature #15): push-to-talk (`listen`) or a wake word, all through local whisper.cpp, and
 * spoken confirmations through Piper. Spoken text is typed-equivalent input from the person at the machine, so it becomes a
 * normal prompt; every action it leads to still asks for approval like any other.
 */

export interface Config {
  readonly whisperModel?: string
  readonly piperVoice?: string
  readonly wakeWord: string
  /** A specific microphone (PipeWire source); the system default when unset. */
  readonly source?: string
}

export interface Hooks {
  readonly prompt: (sessionID: string, text: string) => Effect.Effect<void>
  readonly config: () => Config
  /**
   * Optional explicit approval gate (`H8`): voice commands pass the exact same approvals as typed commands.
   * Returning `false` prevents dispatching the spoken command.
   */
  readonly approve?: (input: {
    readonly sessionID: string
    readonly command: string
    readonly risky: ReadonlyArray<string>
  }) => Effect.Effect<boolean>
}

export interface VoiceProbe {
  readonly whisperBinary?: string
  readonly whisperModelConfigured: boolean
  readonly whisperModelExists: boolean
  readonly piperBinary?: string
  readonly piperVoiceConfigured: boolean
  readonly piperVoiceExists: boolean
  readonly fallbackTts?: string
  readonly recorder?: string
  readonly micMuted?: boolean
  readonly readyForListen: boolean
  readonly readyForSpeak: boolean
}

/** Read-only probe of local voice readiness (`H8`, `J6`): whisper.cpp, Piper/fallback TTS, recorder & mute state. */
export const probeVoice = (config: Config): Effect.Effect<VoiceProbe> =>
  Effect.gen(function* () {
    const whisperBinary = LaptopSpeech.whisper()
    const piperBinary = LaptopVision.which("piper")
    const fallbackTts = ["espeak-ng", "spd-say"].find((name) => LaptopVision.which(name) !== undefined)
    const recorder = LaptopSpeech.recorder()
    const muted = yield* LaptopSpeech.micMuted()
    const whisperModelConfigured = Boolean(config.whisperModel)
    const whisperModelExists = Boolean(config.whisperModel && existsSync(config.whisperModel))
    const piperVoiceConfigured = Boolean(config.piperVoice)
    const piperVoiceExists = Boolean(config.piperVoice && existsSync(config.piperVoice))
    return {
      ...(whisperBinary ? { whisperBinary } : {}),
      whisperModelConfigured,
      whisperModelExists,
      ...(piperBinary ? { piperBinary } : {}),
      piperVoiceConfigured,
      piperVoiceExists,
      ...(fallbackTts ? { fallbackTts } : {}),
      ...(recorder ? { recorder } : {}),
      ...(muted !== undefined ? { micMuted: muted } : {}),
      readyForListen: Boolean(whisperBinary && whisperModelExists && recorder && muted !== true),
      readyForSpeak: Boolean((piperBinary && piperVoiceExists) || fallbackTts),
    }
  })

export interface Status {
  readonly running: boolean
  readonly sessionID?: string
  readonly heard: number
  readonly lastError?: string
}

/** Records and transcribes one utterance in a private scratch directory that is deleted afterwards. */
export const listen = (config: Config, seconds: number) =>
  Effect.gen(function* () {
    const dir = yield* Effect.promise(() => mkdtemp(path.join(os.tmpdir(), "opencode-voice-")))
    yield* Effect.promise(() => chmod(dir, 0o700))
    return yield* LaptopSpeech.record(path.join(dir, "utterance.wav"), seconds, config.source).pipe(
      Effect.flatMap((wav) => LaptopSpeech.transcribe(wav, config.whisperModel)),
      Effect.ensuring(Effect.promise(() => rm(dir, { recursive: true, force: true }))),
    )
  })

export const say = (config: Config, text: string) =>
  Effect.gen(function* () {
    const dir = yield* Effect.promise(() => mkdtemp(path.join(os.tmpdir(), "opencode-voice-")))
    return yield* LaptopSpeech.speak(LaptopSpeech.spokenSummary(text), config.piperVoice, path.join(dir, "say")).pipe(
      Effect.ensuring(Effect.promise(() => rm(dir, { recursive: true, force: true }))),
    )
  })

/** The wake-word loop bound to one Session. `step` is one pass: listen for the wake phrase, then take the command. */
export const make = (hooks: Hooks) =>
  Effect.gen(function* () {
    const state = yield* Ref.make<{ sessionID?: string; fiber?: Fiber.Fiber<unknown>; heard: number; lastError?: string }>({ heard: 0 })

    const step = (sessionID: string) =>
      Effect.gen(function* () {
        if (LaptopPanic.engaged()) return "paused" as const
        const config = hooks.config()
        const chunk = yield* listen(config, 4)
        const rest = LaptopSpeech.afterWakeWord(chunk, config.wakeWord)
        if (rest === undefined) return "idle" as const
        // "Hey laptop" alone is an invitation to speak; the command comes in a second, longer slice.
        const command = rest || (yield* listen(config, 8))
        const trimmed = command.trim()
        if (!trimmed) return "idle" as const
        // Voice commands pass the exact same risk & approval gates as typed commands (`H8`).
        const classified = LaptopRisk.classify({ tool: "shell", input: { command: trimmed } })
        const risky = classified ? [classified.category] : []
        if (hooks.approve) {
          const allowed = yield* hooks.approve({ sessionID, command: trimmed, risky })
          if (!allowed) return "denied" as const
        }
        yield* Ref.update(state, (s) => ({ ...s, heard: s.heard + 1 }))
        yield* hooks.prompt(sessionID, `[spoken] ${trimmed}`)
        return "heard" as const
      }).pipe(
        Effect.catch((error: { readonly message: string }) =>
          Ref.update(state, (s) => ({ ...s, lastError: error.message })).pipe(Effect.as("error" as const)),
        ),
      )

    const stop = () =>
      Effect.gen(function* () {
        const current = yield* Ref.get(state)
        if (current.fiber) yield* Fiber.interrupt(current.fiber)
        yield* Ref.update(state, (s) => ({ heard: s.heard, ...(s.lastError ? { lastError: s.lastError } : {}) }))
      })

    return {
      step,
      stop,
      start: (sessionID: string, options: { readonly loop?: boolean } = {}) =>
        Effect.gen(function* () {
          yield* stop()
          yield* Ref.update(state, (s) => ({ ...s, sessionID }))
          if (options.loop === false) return
          // A failing microphone backs off instead of spinning.
          const fiber = yield* step(sessionID).pipe(
            Effect.repeat(Schedule.spaced(Duration.millis(200))),
            Effect.forkDetach,
          )
          yield* Ref.update(state, (s) => ({ ...s, fiber }))
        }),
      /** A spoken confirmation when the bound Session finishes. */
      confirm: (sessionID: string, text: string) =>
        Ref.get(state).pipe(
          Effect.flatMap((s) => (s.sessionID === sessionID && text.trim() ? say(hooks.config(), text).pipe(Effect.ignore) : Effect.void)),
        ),
      status: () =>
        Ref.get(state).pipe(
          Effect.map(
            (s): Status => ({
              running: s.fiber !== undefined,
              ...(s.sessionID ? { sessionID: s.sessionID } : {}),
              heard: s.heard,
              ...(s.lastError ? { lastError: s.lastError } : {}),
            }),
          ),
        ),
    }
  })
