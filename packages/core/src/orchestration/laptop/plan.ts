export * as LaptopPlan from "./plan.js"

import { Schema } from "effect"

/**
 * Plan-then-act data model (`D1`): the model writes a short structured plan before acting and updates it as facts
 * change. Strictly data-only (never an inner `llm.stream` loop, respecting the one-call-per-step session rule).
 * Every step MUST specify an `expectedResult` so `E1` can verify it after execution.
 */

export class PlanError extends Schema.TaggedError<PlanError>()("LaptopPlan.Error", { message: Schema.String }) {}

export type StepStatus = "pending" | "in_progress" | "completed" | "failed" | "skipped"

export interface PlanStep {
  readonly id: string
  readonly goal: string
  /** Concrete observable outcome verified by `E1` after the step executes. Required on every step. */
  readonly expectedResult: string
  readonly maxAttempts: number
  readonly attempts: number
  readonly status: StepStatus
  readonly layer?: "L1" | "L1.5" | "L2" | "L3"
  readonly lastObserved?: string
}

export interface Plan {
  readonly id: string
  readonly task: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly steps: ReadonlyArray<PlanStep>
}

export interface StepSpec {
  readonly id?: string
  readonly goal: string
  readonly expectedResult: string
  readonly maxAttempts?: number
  readonly layer?: "L1" | "L1.5" | "L2" | "L3"
}

/** Validates and creates a plan; rejects empty plans or any step missing a concrete `expectedResult` (`D1`). */
export const create = (
  task: string,
  specs: ReadonlyArray<StepSpec>,
): { readonly ok: true; readonly plan: Plan } | { readonly ok: false; readonly error: string } => {
  if (!task.trim()) return { ok: false, error: "Plan task description must not be empty" }
  if (specs.length === 0) return { ok: false, error: "Plan must contain at least one step" }

  const steps: PlanStep[] = []
  const ids = new Set<string>()
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!
    const id = (spec.id ?? `step-${i + 1}`).trim()
    if (!spec.goal.trim()) return { ok: false, error: `Step ${id} must have a non-empty goal` }
    if (!spec.expectedResult.trim()) {
      return { ok: false, error: `Step ${id} is missing expectedResult; every step must declare an observable result for verification (E1)` }
    }
    if (ids.has(id)) return { ok: false, error: `Duplicate step id "${id}"` }
    ids.add(id)
    steps.push({
      id,
      goal: spec.goal.trim(),
      expectedResult: spec.expectedResult.trim(),
      maxAttempts: Math.max(1, spec.maxAttempts ?? 3),
      attempts: 0,
      status: "pending",
      ...(spec.layer ? { layer: spec.layer } : {}),
    })
  }
  const now = new Date().toISOString()
  return {
    ok: true,
    plan: {
      id: `plan_${Date.now().toString(36)}`,
      task: task.trim(),
      createdAt: now,
      updatedAt: now,
      steps,
    },
  }
}

/** Returns the active in-progress step, or the first pending step. */
export const currentStep = (plan: Pick<Plan, "steps">): PlanStep | undefined =>
  plan.steps.find((step) => step.status === "in_progress") ?? plan.steps.find((step) => step.status === "pending")

/** Marks a step as `in_progress`. */
export const startStep = (plan: Plan, stepId: string): Plan => ({
  ...plan,
  updatedAt: new Date().toISOString(),
  steps: plan.steps.map((step) => (step.id === stepId ? { ...step, status: "in_progress" } : step)),
})

/** Records one execution attempt on a step, transitioning to `completed`, `failed`, or remaining `in_progress`. */
export const recordAttempt = (
  plan: Plan,
  stepId: string,
  outcome: { readonly passed: boolean; readonly observed: string; readonly layer?: "L1" | "L1.5" | "L2" | "L3" },
): Plan => ({
  ...plan,
  updatedAt: new Date().toISOString(),
  steps: plan.steps.map((step) => {
    if (step.id !== stepId) return step
    const attempts = step.attempts + 1
    const status: StepStatus = outcome.passed ? "completed" : attempts >= step.maxAttempts ? "failed" : "in_progress"
    return {
      ...step,
      attempts,
      status,
      lastObserved: outcome.observed,
      ...(outcome.layer ? { layer: outcome.layer } : {}),
    }
  }),
})

export const completedCount = (plan: Plan) => plan.steps.filter((step) => step.status === "completed").length

export const isDone = (plan: Plan) => plan.steps.every((step) => step.status === "completed" || step.status === "skipped")

/** Formats the plan for logs, prompts, and the control panel (`D1`, `H2`). */
export const format = (plan: Plan): string => {
  const icon: Record<StepStatus, string> = {
    pending: "[ ]",
    in_progress: "[>]",
    completed: "[x]",
    failed: "[!]",
    skipped: "[-]",
  }
  return [
    `Plan ${plan.id}: ${plan.task} (${completedCount(plan)}/${plan.steps.length} completed)`,
    ...plan.steps.map(
      (step) =>
        `${icon[step.status]} ${step.id}: ${step.goal} | expect: ${step.expectedResult} (attempts ${step.attempts}/${step.maxAttempts}${step.layer ? `, ${step.layer}` : ""})${step.lastObserved ? ` -> ${step.lastObserved}` : ""}`,
    ),
  ].join("\n")
}
