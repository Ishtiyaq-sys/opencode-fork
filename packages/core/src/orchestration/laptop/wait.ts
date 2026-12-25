export * as LaptopWait from "./wait.js"

import { Duration, Effect } from "effect"
import { LaptopAtspi } from "./atspi.js"
import { LaptopChange } from "./change.js"
import { LaptopVision } from "./vision.js"

/**
 * Condition-based wait primitives (`B7`): replace fixed sleeps with deadline-bounded waits on real desktop state
 * (elements, text, windows, visual settle, process exit). Every wait returns why it ended.
 */

export type WaitOutcome<A> =
  | { readonly met: true; readonly reason: "matched" | "settled" | "exited"; readonly value: A; readonly elapsedMs: number }
  | { readonly met: false; readonly reason: "timeout"; readonly elapsedMs: number }

export interface WaitOptions {
  /** Maximum milliseconds to wait before returning `{ met: false, reason: "timeout" }`. Defaults to 5000 ms. */
  readonly timeoutMs?: number
  /** Poll interval in milliseconds. Defaults to 50 ms. */
  readonly intervalMs?: number
}

const nowMs = () => performance.now()

/** Polls `check` until it returns a defined value or `timeoutMs` elapses. */
export const waitUntil = <A, E, R>(
  check: () => Effect.Effect<A | undefined, E, R>,
  options: WaitOptions & { readonly successReason?: "matched" | "settled" | "exited" } = {},
): Effect.Effect<WaitOutcome<A>, E, R> =>
  Effect.gen(function* () {
    const timeoutMs = options.timeoutMs ?? 5000
    const intervalMs = options.intervalMs ?? 50
    const reason = options.successReason ?? "matched"
    const start = nowMs()
    const deadline = start + timeoutMs

    while (true) {
      const value = yield* check()
      const elapsedMs = Math.round(nowMs() - start)
      if (value !== undefined) return { met: true, reason, value, elapsedMs }
      const remaining = deadline - nowMs()
      if (remaining <= 0) return { met: false, reason: "timeout", elapsedMs }
      yield* Effect.sleep(Duration.millis(Math.min(intervalMs, Math.max(1, remaining))))
    }
  })

/** Waits until an accessibility element matching `role` and `name` appears in `app` (`B7`). */
export const waitForElement = (
  app: string,
  role: string,
  name: string,
  options: WaitOptions & {
    readonly depth?: number
    readonly readTree?: (app: string, depth: number) => Effect.Effect<ReadonlyArray<LaptopAtspi.Node>, LaptopVision.VisionError>
  } = {},
) =>
  waitUntil(
    () =>
      (options.readTree ?? LaptopAtspi.tree)(app, options.depth ?? 6).pipe(
        Effect.map((nodes) => LaptopAtspi.find(nodes, role, name)),
        Effect.orElseSucceed(() => undefined),
      ),
    options,
  )

/** Waits until OCR (or custom text reader) observes `needle` on screen (`B7`). */
export const waitForText = (
  needle: string | RegExp,
  readText: () => Effect.Effect<string, unknown>,
  options: WaitOptions = {},
) =>
  waitUntil(
    () =>
      readText().pipe(
        Effect.map((text) => {
          const hit = typeof needle === "string" ? text.toLowerCase().includes(needle.toLowerCase()) : needle.test(text)
          return hit ? text : undefined
        }),
        Effect.orElseSucceed(() => undefined),
      ),
    options,
  )

/**
 * Waits until the screen (or a target region) stops changing for `stableChecks` consecutive captures (`B7`, `C7`).
 */
export const waitForScreenSettle = <E = LaptopVision.VisionError>(
  captureImage: () => Effect.Effect<LaptopChange.RgbaImage, E>,
  options: WaitOptions &
    LaptopChange.CompareOptions & {
      /** Number of consecutive unchanged diffs required to declare settled. Defaults to 2. */
      readonly stableChecks?: number
    } = {},
): Effect.Effect<WaitOutcome<{ readonly framesChecked: number; readonly finalHash: string }>, E> =>
  Effect.gen(function* () {
    const stableNeeded = Math.max(1, options.stableChecks ?? 2)
    let previous: LaptopChange.RgbaImage | undefined
    let stableCount = 0
    let framesChecked = 0

    return yield* waitUntil(
      () =>
        Effect.gen(function* () {
          const current = yield* captureImage()
          framesChecked++
          if (!previous) {
            previous = current
            return undefined
          }
          const diff = LaptopChange.compareImages(previous, current, options)
          previous = current
          if (!diff.changed) {
            stableCount++
            if (stableCount >= stableNeeded) return { framesChecked, finalHash: diff.hashAfter }
            return undefined
          }
          stableCount = 0
          return undefined
        }),
      { ...options, successReason: "settled" },
    )
  })
