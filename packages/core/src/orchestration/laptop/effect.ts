export * as LaptopEffect from "./effect.js"

import { rmSync } from "fs"
import { Effect } from "effect"
import { LaptopChange } from "./change.js"
import { LaptopInterrupts } from "./interrupts.js"
import type { LaptopSystem } from "./system.js"
import { LaptopVerify } from "./verify.js"
import type { LaptopVision } from "./vision.js"
import { LaptopWait } from "./wait.js"

/**
 * What an action really did. A driver only says that it sent the click or the keys, so the screen is compared before and
 * after, once it stopped moving, and a dialog that opened is named. The same action that changed nothing twice is refused
 * the third time: a model that repeats a miss has to change its approach.
 */

/** Below this a difference is a blinking cursor or a clock, not an effect. */
const NOTICEABLE_PIXELS = 60
const SETTLE = { timeoutMs: 2_500, intervalMs: 120, stableChecks: 1, minDiffRatio: 0.0005 } as const
const MAX_REPEATS = 3
const READ_LIMIT = "3 seconds"
const BLIND_ACTIONS = 10

export interface Memory {
  readonly loop: LaptopVerify.LoopState
  /** Grows whenever an action changed something visible, so only repeats without an effect in between count. */
  readonly epoch: number
  readonly before?: string
  /** Actions left without looking, after the screen could not be read: each try costs seconds. */
  readonly blind: number
}
export const start: Memory = { loop: LaptopVerify.emptyLoopState, epoch: 0, blind: 0 }

export interface Outcome {
  readonly effect: "changed" | "slight" | "none" | "moving" | "unseen"
  readonly ratio: number
  readonly elapsedMs: number
  readonly dialogs: ReadonlyArray<LaptopInterrupts.DialogDecision>
}

/** Whether this action may run again; a refusal says what to try instead. */
export const admit = (memory: Memory, action: unknown): string | undefined => {
  const verdict = LaptopVerify.recordStep(
    memory.loop,
    { worldStateHash: String(memory.epoch), action, completedSteps: 0 },
    { maxRepeats: MAX_REPEATS, maxFlatSteps: Number.POSITIVE_INFINITY },
  )
  if (verdict.status !== "loop_detected") return undefined
  return `Refused: this exact action already ran ${MAX_REPEATS - 1} times and changed nothing. Take a fresh snapshot or capture, then use another way: the element by role and name (laptop_desktop), the page (laptop_browser), a command, or other coordinates. If none works, tell the person what blocks you.`
}

export const remember = (memory: Memory, action: unknown, outcome: Outcome, before: string | undefined): Memory => {
  const { state } = LaptopVerify.recordStep(
    memory.loop,
    { worldStateHash: String(memory.epoch), action, completedSteps: 0 },
    { maxRepeats: MAX_REPEATS, maxFlatSteps: Number.POSITIVE_INFINITY },
  )
  const missed = outcome.effect === "none"
  return { loop: missed ? state : LaptopVerify.emptyLoopState, epoch: missed ? memory.epoch : memory.epoch + 1, blind: outcome.effect !== "unseen" ? 0 : memory.blind > 0 ? memory.blind - 1 : BLIND_ACTIONS, ...(before ? { before } : {}) }
}

export const observe = <A, E, R>(
  act: Effect.Effect<A, E, R>,
  screen: {
    readonly before: string
    readonly blind?: boolean
    readonly capture: (file: string) => Effect.Effect<string, LaptopVision.VisionError>
    /** Called with the frame before and the frame after, while both files exist. */
    readonly keep?: (before: string, after: string) => Effect.Effect<void>
    readonly world: () => Effect.Effect<Pick<LaptopSystem.WorldState, "windows">>
  },
) =>
  Effect.gen(function* () {
    const unseen: Outcome = { effect: "unseen", ratio: 0, elapsedMs: 0, dialogs: [] }
    if (screen.blind) return { value: yield* act, outcome: unseen }
    const frame = (file: string) => screen.capture(file).pipe(Effect.flatMap(LaptopChange.readPng), Effect.timeout(READ_LIMIT))
    const world = Effect.suspend(screen.world).pipe(Effect.timeoutOption(READ_LIMIT))
    const [first, windows] = yield* Effect.all([frame(screen.before).pipe(Effect.option), world], { concurrency: 2 })
    const value = yield* act
    if (first._tag === "None") return { value, outcome: unseen }
    const after = `${screen.before}.after.png`
    let last = first.value
    const settled = yield* LaptopWait.waitForScreenSettle(
      () => frame(after).pipe(Effect.tap((image) => Effect.sync(() => (last = image)))),
      SETTLE,
    ).pipe(
      Effect.option,
      Effect.tap((done) => (done._tag === "Some" && screen.keep ? screen.keep(screen.before, after) : Effect.void)),
      Effect.ensuring(Effect.sync(() => rmSync(after, { force: true }))),
    )
    if (settled._tag === "None") return { value, outcome: unseen }
    const diff = LaptopChange.compareImages(first.value, last)
    const now = yield* world
    const dialogs = windows._tag === "Some" && now._tag === "Some" ? LaptopInterrupts.watch(windows.value, now.value) : []
    const effect = !settled.value.met ? "moving" : diff.changed ? "changed" : diff.changedPixels >= NOTICEABLE_PIXELS ? "slight" : "none"
    return { value, outcome: { effect: dialogs.length > 0 && effect === "none" ? "slight" : effect, ratio: diff.diffRatio, elapsedMs: settled.value.elapsedMs, dialogs } satisfies Outcome }
  })

export const describe = (outcome: Outcome): string => {
  const seen = {
    changed: `The screen changed (${(outcome.ratio * 100).toFixed(1)}%) and was still after ${outcome.elapsedMs} ms.`,
    slight: "A small part of the screen changed.",
    none: "Nothing on the screen changed, so it may have missed. Check with a snapshot or capture before you go on; do not repeat it blindly.",
    moving: `The screen was still changing after ${outcome.elapsedMs} ms. Wait for the result with laptop_verify before the next step.`,
    unseen: "The screen could not be read, so the effect is unknown. Check it with laptop_verify.",
  }[outcome.effect]
  return [
    seen,
    ...outcome.dialogs.map((item) =>
      `A dialog opened: "${item.dialog.title}". ${item.neverBypass ? "Hand it to the person with laptop_takeover; never answer it yourself." : item.policy === "dismiss_safe" ? "It only informs; close it and go on." : "Ask the person before you answer it."}`,
    ),
  ].join(" ")
}
