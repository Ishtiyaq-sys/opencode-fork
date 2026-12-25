export * as LaptopVerify from "./verify.js"

import { createHash } from "crypto"
import { existsSync, readFileSync } from "fs"
import { Effect } from "effect"
import { LaptopAtspi } from "./atspi.js"
import { LaptopChange } from "./change.js"
import { LaptopInterrupts } from "./interrupts.js"
import type { LaptopRecall } from "./recall.js"
import type { LaptopSystem } from "./system.js"
import { LaptopVision } from "./vision.js"
import { LaptopWait } from "./wait.js"

/**
 * Post-action verification (`E1`), failure classification & retry policy (`E2`), and loop/stall detection (`E4`).
 */

export type FailureClass =
  | "not_found"
  | "stale_ref"
  | "no_effect"
  | "blocked_by_dialog"
  | "timeout"
  | "permission_denied"

export type RecoveryAction = "refresh_tree" | "switch_layer" | "wait_and_retry" | "handle_dialog" | "escalate"

export type Expectation =
  | { readonly kind: "element_present"; readonly app: string; readonly role: string; readonly name: string }
  | { readonly kind: "element_absent"; readonly app: string; readonly role: string; readonly name: string }
  | { readonly kind: "text_present"; readonly text: string }
  | { readonly kind: "window_opened"; readonly title: string }
  | { readonly kind: "window_closed"; readonly title: string }
  | { readonly kind: "file_exists"; readonly path: string; readonly contains?: string }
  | {
      readonly kind: "screen_changed"
      readonly beforeFrame: string
      readonly region?: LaptopVision.Region
      readonly minDiffRatio?: number
    }
  | { readonly kind: "dom_matches"; readonly role: string; readonly name: string; readonly value?: string }

export interface VerificationResult {
  readonly passed: boolean
  readonly expected: string
  readonly observed: string
  readonly failureClass?: FailureClass
  readonly elapsedMs: number
  readonly dialog?: LaptopInterrupts.DialogDecision
}

export interface VerifyContext {
  readonly timeoutMs?: number
  readonly intervalMs?: number
  readonly readTree?: (app: string, depth: number) => Effect.Effect<ReadonlyArray<LaptopAtspi.Node>, LaptopVision.VisionError>
  readonly captureAfterFrame?: () => Effect.Effect<string, LaptopVision.VisionError>
  readonly readScreenText?: () => Effect.Effect<string, LaptopVision.VisionError>
  readonly readWorldState?: () => Effect.Effect<LaptopSystem.WorldState>
  readonly beforeWorldState?: LaptopSystem.WorldState
  readonly readDom?: () => Effect.Effect<ReadonlyArray<{ readonly role: string; readonly name: string; readonly value?: string }>, unknown>
}

export const describeExpectation = (exp: Expectation): string => {
  switch (exp.kind) {
    case "element_present":
      return `element ${exp.role} "${exp.name}" present in ${exp.app}`
    case "element_absent":
      return `element ${exp.role} "${exp.name}" absent in ${exp.app}`
    case "text_present":
      return `text "${exp.text}" visible on screen`
    case "window_opened":
      return `window matching "${exp.title}" opened`
    case "window_closed":
      return `window matching "${exp.title}" closed`
    case "file_exists":
      return `file ${exp.path} exists${exp.contains ? ` containing "${exp.contains}"` : ""}`
    case "screen_changed":
      return `screen region changed relative to ${exp.beforeFrame}`
    case "dom_matches":
      return `DOM element ${exp.role} "${exp.name}"${exp.value !== undefined ? ` = "${exp.value}"` : ""}`
  }
}

const checkDialogInterruption = (ctx: VerifyContext) =>
  Effect.gen(function* () {
    if (!ctx.beforeWorldState || !ctx.readWorldState) return undefined
    const after = yield* ctx.readWorldState()
    const decisions = LaptopInterrupts.watch(ctx.beforeWorldState, after)
    return decisions[0]
  })

/**
 * Verifies an expected observable change after an action (`E1`) using condition-based waits (`B7`), tree state (`C3`),
 * frame diffs (`C7`), world state (`C8`), and dialog watching (`C9`).
 */
export const verify = (
  expectation: Expectation,
  ctx: VerifyContext = {},
): Effect.Effect<VerificationResult> =>
  Effect.gen(function* () {
    const start = performance.now()
    const expected = describeExpectation(expectation)
    const timeoutMs = ctx.timeoutMs ?? 800
    const intervalMs = ctx.intervalMs ?? 50
    const readTree = ctx.readTree ?? LaptopAtspi.tree

    const blockingDialog = yield* checkDialogInterruption(ctx)
    if (blockingDialog && expectation.kind !== "window_opened") {
      return {
        passed: false,
        expected,
        observed: `blocked by unexpected dialog "${blockingDialog.dialog.title}" (${blockingDialog.policy})`,
        failureClass: "blocked_by_dialog" as const,
        elapsedMs: Math.round(performance.now() - start),
        dialog: blockingDialog,
      }
    }

    if (expectation.kind === "file_exists") {
      const outcome = yield* LaptopWait.waitUntil(
        () =>
          Effect.sync(() => {
            if (!existsSync(expectation.path)) return undefined
            if (!expectation.contains) return "file exists"
            const content = readFileSync(expectation.path, "utf8")
            return content.includes(expectation.contains) ? `file contains "${expectation.contains}"` : undefined
          }),
        { timeoutMs, intervalMs },
      )
      return outcome.met
        ? { passed: true, expected, observed: outcome.value, elapsedMs: outcome.elapsedMs }
        : {
            passed: false,
            expected,
            observed: existsSync(expectation.path)
              ? `file ${expectation.path} exists but did not contain "${expectation.contains}"`
              : `file ${expectation.path} was not created`,
            failureClass: "no_effect",
            elapsedMs: outcome.elapsedMs,
          }
    }

    if (expectation.kind === "screen_changed") {
      if (!ctx.captureAfterFrame) {
        return {
          passed: false,
          expected,
          observed: "no captureAfterFrame callback provided",
          failureClass: "not_found",
          elapsedMs: Math.round(performance.now() - start),
        }
      }
      const outcome = yield* LaptopWait.waitUntil(
        () =>
          ctx.captureAfterFrame!().pipe(
            Effect.flatMap((afterFile) =>
              LaptopChange.compareFrames(expectation.beforeFrame, afterFile, {
                region: expectation.region,
                minDiffRatio: expectation.minDiffRatio,
              }),
            ),
            Effect.map((diff) => (diff.changed ? diff : undefined)),
            Effect.orElseSucceed(() => undefined),
          ),
        { timeoutMs, intervalMs },
      )
      return outcome.met
        ? {
            passed: true,
            expected,
            observed: `screen changed (diffRatio=${outcome.value.diffRatio.toFixed(4)}, hamming=${outcome.value.hammingDistance})`,
            elapsedMs: outcome.elapsedMs,
          }
        : {
            passed: false,
            expected,
            observed: "no visual change detected after action",
            failureClass: "no_effect",
            elapsedMs: outcome.elapsedMs,
          }
    }

    if (expectation.kind === "element_present") {
      const outcome = yield* LaptopWait.waitForElement(expectation.app, expectation.role, expectation.name, {
        timeoutMs,
        intervalMs,
        readTree,
      })
      return outcome.met
        ? { passed: true, expected, observed: `found ${outcome.value.role} "${outcome.value.name}"`, elapsedMs: outcome.elapsedMs }
        : { passed: false, expected, observed: `element ${expectation.role} "${expectation.name}" not found`, failureClass: "not_found", elapsedMs: outcome.elapsedMs }
    }

    if (expectation.kind === "element_absent") {
      const outcome = yield* LaptopWait.waitUntil(
        () =>
          readTree(expectation.app, 6).pipe(
            Effect.map((nodes) => (LaptopAtspi.find(nodes, expectation.role, expectation.name) ? undefined : true)),
            Effect.orElseSucceed(() => undefined),
          ),
        { timeoutMs, intervalMs },
      )
      return outcome.met
        ? { passed: true, expected, observed: "element is absent", elapsedMs: outcome.elapsedMs }
        : { passed: false, expected, observed: `element ${expectation.role} "${expectation.name}" is still present`, failureClass: "no_effect", elapsedMs: outcome.elapsedMs }
    }

    if (expectation.kind === "text_present") {
      if (!ctx.readScreenText) {
        return {
          passed: false,
          expected,
          observed: "no readScreenText callback provided",
          failureClass: "not_found",
          elapsedMs: Math.round(performance.now() - start),
        }
      }
      const outcome = yield* LaptopWait.waitForText(expectation.text, ctx.readScreenText, { timeoutMs, intervalMs })
      return outcome.met
        ? { passed: true, expected, observed: `matched "${expectation.text}" on screen`, elapsedMs: outcome.elapsedMs }
        : { passed: false, expected, observed: `text "${expectation.text}" did not appear`, failureClass: "not_found", elapsedMs: outcome.elapsedMs }
    }

    if (expectation.kind === "window_opened" || expectation.kind === "window_closed") {
      if (!ctx.readWorldState) {
        return {
          passed: false,
          expected,
          observed: "no readWorldState callback provided",
          failureClass: "not_found",
          elapsedMs: Math.round(performance.now() - start),
        }
      }
      const needle = expectation.title.toLowerCase()
      const outcome = yield* LaptopWait.waitUntil(
        () =>
          ctx.readWorldState!().pipe(
            Effect.map((state) => {
              const found = state.windows.find((win) => win.title.toLowerCase().includes(needle))
              if (expectation.kind === "window_opened") return found ? found.title : undefined
              return found ? undefined : "closed"
            }),
          ),
        { timeoutMs, intervalMs },
      )
      return outcome.met
        ? { passed: true, expected, observed: outcome.value, elapsedMs: outcome.elapsedMs }
        : {
            passed: false,
            expected,
            observed: expectation.kind === "window_opened" ? `window "${expectation.title}" did not open` : `window "${expectation.title}" stayed open`,
            failureClass: expectation.kind === "window_opened" ? "timeout" : "no_effect",
            elapsedMs: outcome.elapsedMs,
          }
    }

    // dom_matches
    if (!ctx.readDom) {
      return {
        passed: false,
        expected,
        observed: "no readDom callback provided",
        failureClass: "not_found",
        elapsedMs: Math.round(performance.now() - start),
      }
    }
    const outcome = yield* LaptopWait.waitUntil(
      () =>
        ctx.readDom!().pipe(
          Effect.map((elements) =>
            elements.find(
              (el) =>
                el.role === expectation.role &&
                el.name === expectation.name &&
                (expectation.value === undefined || el.value === expectation.value),
            ),
          ),
          Effect.orElseSucceed(() => undefined),
        ),
      { timeoutMs, intervalMs },
    )
    return outcome.met
      ? { passed: true, expected, observed: `DOM matched ${outcome.value.role} "${outcome.value.name}"`, elapsedMs: outcome.elapsedMs }
      : { passed: false, expected, observed: `DOM did not match ${expectation.role} "${expectation.name}"`, failureClass: "no_effect", elapsedMs: outcome.elapsedMs }
  })

export interface RetryDecision {
  readonly action: RecoveryAction
  readonly reason: string
  readonly escalateToHuman: boolean
  readonly evidence?: LaptopRecall.EvidencePair
}

export interface RetryInput {
  readonly failureClass: FailureClass
  readonly stepAttempts: number
  readonly maxStepAttempts?: number
  readonly taskAttempts: number
  readonly maxTaskAttempts?: number
  readonly dialog?: LaptopInterrupts.DialogDecision
  readonly evidence?: LaptopRecall.EvidencePair
}

/**
 * Deterministic retry policy per failure class (`E2`): picks one tailored recovery action and caps attempts per step
 * and per task, escalating to the human with evidence frames when exhausted or on permission denial.
 */
export const decideRecovery = (input: RetryInput): RetryDecision => {
  const maxStep = input.maxStepAttempts ?? 3
  const maxTask = input.maxTaskAttempts ?? 12
  const attach = input.evidence ? { evidence: input.evidence } : {}

  if (input.failureClass === "permission_denied") {
    return {
      action: "escalate",
      reason: "Permission was denied; never retry silently — escalate to the owner",
      escalateToHuman: true,
      ...attach,
    }
  }
  if (input.stepAttempts >= maxStep || input.taskAttempts >= maxTask) {
    return {
      action: "escalate",
      reason: `Retry cap reached (step ${input.stepAttempts}/${maxStep}, task ${input.taskAttempts}/${maxTask}) after ${input.failureClass}`,
      escalateToHuman: true,
      ...attach,
    }
  }
  if (input.failureClass === "stale_ref") {
    return { action: "refresh_tree", reason: "Ref is stale; take a full tree snapshot and re-bind", escalateToHuman: false }
  }
  if (input.failureClass === "not_found") {
    return { action: "switch_layer", reason: "Target not found on current layer; try next layer on the control ladder", escalateToHuman: false }
  }
  if (input.failureClass === "no_effect") {
    return { action: "switch_layer", reason: "Action produced no observable change; retry via a more direct layer or updated coordinates", escalateToHuman: false }
  }
  if (input.failureClass === "blocked_by_dialog") {
    if (input.dialog && input.dialog.policy !== "dismiss_safe") {
      return {
        action: "escalate",
        reason: `Blocked by dialog "${input.dialog.dialog.title}": ${input.dialog.reason}`,
        escalateToHuman: true,
        ...attach,
      }
    }
    return { action: "handle_dialog", reason: "Blocked by benign dialog; dismiss per policy before retrying step", escalateToHuman: false }
  }
  return { action: "wait_and_retry", reason: "Operation timed out; wait for screen settle and retry", escalateToHuman: false }
}

// ---- Loop & stall detection (`E4`) -----------------------------------------------------------------------------------

export interface LoopState {
  readonly signatures: ReadonlyArray<string>
  readonly flatSteps: number
  readonly lastCompletedSteps: number
  readonly lastWorldHash?: string
}

export const emptyLoopState: LoopState = {
  signatures: [],
  flatSteps: 0,
  lastCompletedSteps: 0,
}

export type LoopVerdict =
  | { readonly status: "ok"; readonly state: LoopState }
  | { readonly status: "loop_detected"; readonly reason: string; readonly repeats: number; readonly askHuman: true; readonly state: LoopState }
  | { readonly status: "stall_detected"; readonly reason: string; readonly flatSteps: number; readonly askHuman: true; readonly state: LoopState }

export const actionSignature = (worldStateHash: string, action: unknown) =>
  createHash("sha256").update(`${worldStateHash}|${JSON.stringify(action)}`).digest("hex").slice(0, 16)

/**
 * Tracks `(worldStateHash + action)` repeats and flat plan progress (`E4`), escalating to the human instead of looping
 * silently.
 */
export const recordStep = (
  state: LoopState,
  observation: { readonly worldStateHash: string; readonly action: unknown; readonly completedSteps: number },
  options: { readonly maxRepeats?: number; readonly maxFlatSteps?: number } = {},
): LoopVerdict => {
  const maxRepeats = options.maxRepeats ?? 3
  const maxFlatSteps = options.maxFlatSteps ?? 5
  const sig = actionSignature(observation.worldStateHash, observation.action)
  const signatures = [...state.signatures, sig]
  const repeats = signatures.filter((item) => item === sig).length
  const progressed = observation.completedSteps > state.lastCompletedSteps
  const flatSteps = progressed ? 0 : state.flatSteps + 1
  const nextState: LoopState = {
    signatures,
    flatSteps,
    lastCompletedSteps: Math.max(state.lastCompletedSteps, observation.completedSteps),
    lastWorldHash: observation.worldStateHash,
  }

  if (repeats >= maxRepeats) {
    return {
      status: "loop_detected",
      reason: `Repeated identical action in unchanged world state (${repeats} times, limit ${maxRepeats}); asking owner`,
      repeats,
      askHuman: true,
      state: nextState,
    }
  }
  if (flatSteps >= maxFlatSteps) {
    return {
      status: "stall_detected",
      reason: `No plan progress for ${flatSteps} consecutive steps (limit ${maxFlatSteps}); asking owner`,
      flatSteps,
      askHuman: true,
      state: nextState,
    }
  }
  return { status: "ok", state: nextState }
}
