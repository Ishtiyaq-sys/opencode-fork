export * as LaptopHandoffHuman from "./handoff-human.js"

import { Effect } from "effect"
import { LaptopCards } from "./cards.js"
import { LaptopPanic } from "./panic.js"

/**
 * Pause, resume, stop, and human takeover controller (`H3`, paired with `H4` control banner):
 * Keeps interruption (`pause` / `stop`) distinct from human takeover (`takeover` / `handoffAuth`), blocks all
 * agent actions while parked, and ALWAYS re-reads screen/world/field state on resume so the agent notices
 * everything the owner changed during takeover and adapts before taking its next step.
 */

export type ControlMode = LaptopCards.ControlMode
export type AuthHandoffKind = "login" | "mfa" | "sso" | "captcha"

export interface ObservationSnapshot {
  readonly worldStateHash: string
  readonly focusedWindow?: string
  readonly windows?: ReadonlyArray<string>
  /** Keyed UI field values (e.g. from AT-SPI or DOM) before/after takeover so edits are detected accurately. */
  readonly fields?: Readonly<Record<string, string>>
  readonly frameHash?: string
  readonly at: number
}

export interface FieldChange {
  readonly field: string
  readonly before: string | undefined
  readonly after: string | undefined
}

export interface ResumeReport {
  readonly previousMode: ControlMode
  readonly worldStateChanged: boolean
  readonly focusChanged: boolean
  readonly frameChanged: boolean
  readonly addedWindows: ReadonlyArray<string>
  readonly closedWindows: ReadonlyArray<string>
  readonly changedFields: ReadonlyArray<FieldChange>
  readonly hasChanges: boolean
  readonly fresh: ObservationSnapshot
  readonly guidance: string
}

export interface ControllerState {
  readonly mode: ControlMode
  readonly task: string
  readonly workspaceId?: string
  readonly watchMode: "hidden" | "windowed"
  readonly stepLabel?: string
  readonly reason?: string
  readonly authHandoff?: { readonly kind: AuthHandoffKind; readonly neverBypass: true; readonly detail: string }
  readonly baseline?: ObservationSnapshot
  readonly lastResume?: ResumeReport
  readonly changedAt: number
}

export interface HumanController {
  readonly state: () => ControllerState
  readonly banner: () => LaptopCards.ControlBanner
  readonly canAgentAct: () => { readonly ok: true } | { readonly ok: false; readonly reason: string }
  readonly setWatchMode: (mode: "hidden" | "windowed") => void
  readonly setStep: (stepLabel: string) => void
  /** Pauses execution while holding the workspace and recording the pre-pause snapshot (`H3`). */
  readonly pause: (reason: string, snapshot?: ObservationSnapshot) => Effect.Effect<ControllerState>
  /** Hands the workspace to the user; blocks all agent actions until explicit `resume` (`H3`). */
  readonly takeover: (reason: string, snapshot?: ObservationSnapshot) => Effect.Effect<ControllerState>
  /** Hands off login/MFA/SSO/CAPTCHA to the user with `neverBypass: true` (`H3`, `C9`). */
  readonly handoffAuth: (
    kind: AuthHandoffKind,
    detail: string,
    snapshot?: ObservationSnapshot,
  ) => Effect.Effect<ControllerState>
  /**
   * Resumes agent execution after pause or takeover (`H3`): ALWAYS invokes `readFreshObservation()` first,
   * diffs world state, focus, windows, frame hash, and field values against the baseline, and returns adaptation guidance.
   */
  readonly resume: (
    readFreshObservation: () => Effect.Effect<ObservationSnapshot>,
  ) => Effect.Effect<ResumeReport>
  /** Permanently stops execution and calls `onStop` to release the workspace/inhibitor/scope. */
  readonly stop: (reason: string) => Effect.Effect<ControllerState>
}

export const diffSnapshots = (
  before: ObservationSnapshot | undefined,
  after: ObservationSnapshot,
  previousMode: ControlMode,
): ResumeReport => {
  if (!before) {
    return {
      previousMode,
      worldStateChanged: true,
      focusChanged: false,
      frameChanged: false,
      addedWindows: after.windows ?? [],
      closedWindows: [],
      changedFields: [],
      hasChanges: true,
      fresh: after,
      guidance: "Resumed with fresh observation; verify current screen state before acting.",
    }
  }
  const beforeWins = new Set(before.windows ?? [])
  const afterWins = new Set(after.windows ?? [])
  const addedWindows = [...afterWins].filter((w) => !beforeWins.has(w))
  const closedWindows = [...beforeWins].filter((w) => !afterWins.has(w))
  const worldStateChanged = before.worldStateHash !== after.worldStateHash
  const focusChanged = before.focusedWindow !== after.focusedWindow
  const frameChanged = before.frameHash !== undefined && after.frameHash !== undefined && before.frameHash !== after.frameHash

  const beforeFields = before.fields ?? {}
  const afterFields = after.fields ?? {}
  const allKeys = [...new Set([...Object.keys(beforeFields), ...Object.keys(afterFields)])].toSorted()
  const changedFields: FieldChange[] = allKeys.flatMap((field) =>
    beforeFields[field] === afterFields[field]
      ? []
      : [{ field, before: beforeFields[field], after: afterFields[field] }],
  )

  const hasChanges =
    worldStateChanged || focusChanged || frameChanged || addedWindows.length > 0 || closedWindows.length > 0 || changedFields.length > 0

  const notes: string[] = []
  if (changedFields.length > 0) {
    notes.push(`fields changed: ${changedFields.map((c) => `${c.field} ("${c.before ?? ""}" -> "${c.after ?? ""}")`).join(", ")}`)
  }
  if (focusChanged) notes.push(`focus changed: "${before.focusedWindow ?? ""}" -> "${after.focusedWindow ?? ""}"`)
  if (addedWindows.length > 0) notes.push(`opened: ${addedWindows.join(", ")}`)
  if (closedWindows.length > 0) notes.push(`closed: ${closedWindows.join(", ")}`)
  if (worldStateChanged && notes.length === 0) notes.push("world state hash changed")
  if (frameChanged && notes.length === 0) notes.push("screen pixels changed")

  const guidance = hasChanges
    ? `State changed during ${previousMode} (${notes.join("; ")}). Adapt plan to current UI before acting.`
    : `No UI changes detected during ${previousMode}; safe to continue from re-verified state.`

  return {
    previousMode,
    worldStateChanged,
    focusChanged,
    frameChanged,
    addedWindows,
    closedWindows,
    changedFields,
    hasChanges,
    fresh: after,
    guidance,
  }
}

/** Creates a human-in-the-loop pause/takeover/resume/stop controller (`H3`, `H4`). */
export const createController = (options: {
  readonly task: string
  readonly workspaceId?: string
  readonly watchMode?: "hidden" | "windowed"
  readonly onCue?: (event: "takeover" | "paused" | "resumed" | "stopped", detail: string) => Effect.Effect<void>
  readonly onStop?: (reason: string) => Effect.Effect<void>
}): HumanController => {
  let current: ControllerState = {
    mode: "agent",
    task: options.task,
    ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
    watchMode: options.watchMode ?? "hidden",
    changedAt: Date.now(),
  }

  return {
    state: () => current,
    banner: () =>
      LaptopCards.buildControlBanner({
        mode: current.mode,
        task: current.task,
        stepLabel: current.stepLabel,
        watchMode: current.watchMode,
        workspaceId: current.workspaceId,
      }),
    canAgentAct: () => {
      if (LaptopPanic.engaged()) return { ok: false, reason: LaptopPanic.REFUSAL }
      if (current.mode === "agent") return { ok: true }
      if (current.mode === "human_takeover") {
        return { ok: false, reason: `Human takeover active (${current.reason ?? "owner in control"}): agent is parked until Resume` }
      }
      if (current.mode === "paused") {
        return { ok: false, reason: `Task is paused (${current.reason ?? "paused by user"}): agent waits until Resume` }
      }
      return { ok: false, reason: `Task is stopped (${current.reason ?? "stopped"})` }
    },
    setWatchMode: (watchMode) => {
      current = { ...current, watchMode }
    },
    setStep: (stepLabel) => {
      current = { ...current, stepLabel }
    },
    pause: (reason, snapshot) =>
      Effect.gen(function* () {
        current = {
          ...current,
          mode: "paused",
          reason,
          ...(snapshot ? { baseline: snapshot } : {}),
          changedAt: Date.now(),
        }
        if (options.onCue) yield* options.onCue("paused", reason).pipe(Effect.ignore)
        return current
      }),
    takeover: (reason, snapshot) =>
      Effect.gen(function* () {
        current = {
          ...current,
          mode: "human_takeover",
          reason,
          ...(snapshot ? { baseline: snapshot } : {}),
          changedAt: Date.now(),
        }
        if (options.onCue) yield* options.onCue("takeover", reason).pipe(Effect.ignore)
        return current
      }),
    handoffAuth: (kind, detail, snapshot) =>
      Effect.gen(function* () {
        current = {
          ...current,
          mode: "human_takeover",
          reason: `${kind.toUpperCase()} handoff: ${detail}`,
          authHandoff: { kind, neverBypass: true, detail },
          ...(snapshot ? { baseline: snapshot } : {}),
          changedAt: Date.now(),
        }
        if (options.onCue) yield* options.onCue("takeover", `${kind}: ${detail}`).pipe(Effect.ignore)
        return current
      }),
    resume: (readFreshObservation) =>
      Effect.gen(function* () {
        const prevMode = current.mode
        const fresh = yield* readFreshObservation()
        const report = diffSnapshots(current.baseline, fresh, prevMode)
        current = {
          ...current,
          mode: "agent",
          reason: undefined,
          authHandoff: undefined,
          baseline: fresh,
          lastResume: report,
          changedAt: Date.now(),
        }
        if (options.onCue) yield* options.onCue("resumed", report.guidance).pipe(Effect.ignore)
        return report
      }),
    stop: (reason) =>
      Effect.gen(function* () {
        current = {
          ...current,
          mode: "stopped",
          reason,
          changedAt: Date.now(),
        }
        if (options.onStop) yield* options.onStop(reason).pipe(Effect.ignore)
        if (options.onCue) yield* options.onCue("stopped", reason).pipe(Effect.ignore)
        return current
      }),
  }
}
