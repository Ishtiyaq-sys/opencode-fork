export * as LaptopReport from "./report.js"

import { mkdirSync, writeFileSync } from "fs"
import path from "path"
import { LaptopAudit } from "./audit.js"
import { LaptopMacro } from "./macro.js"
import type { LaptopPlan } from "./plan.js"
import type { LaptopRecall } from "./recall.js"
import { LaptopSnapshot } from "./snapshot.js"
import { LaptopTriggers } from "./triggers.js"

/**
 * Final task report and review (`H7`): gives the owner everything needed to review a completed or stopped
 * laptop task in minutes — what was done, what was not done, changed files with diffs, links to masked
 * evidence frames and video, budget spent, rollback command, and explicit uncertainties.
 */

export interface TaskReport {
  readonly taskID: string
  readonly title: string
  readonly outcome: "completed" | "partial" | "failed" | "stopped"
  readonly generatedAt: string
  readonly done: ReadonlyArray<string>
  readonly notDone: ReadonlyArray<string>
  readonly diff?: LaptopSnapshot.SnapshotDiff
  readonly rollbackCommand?: string
  readonly evidenceFrames: ReadonlyArray<{ readonly stepId: string; readonly before?: string; readonly after: string }>
  readonly videoPath?: string
  readonly budgetSummary?: string
  readonly auditSummary?: string
  readonly uncertainties: ReadonlyArray<string>
}

export const defaultReportsDir = () => path.join(LaptopMacro.home(), "reports")

/** Builds a structured, secret-scrubbed `TaskReport` from plan, snapshot, evidence, budget, and audit data (`H7`). */
export const build = (input: {
  readonly taskID: string
  readonly title: string
  readonly outcome: TaskReport["outcome"]
  readonly plan?: LaptopPlan.Plan
  readonly done?: ReadonlyArray<string>
  readonly notDone?: ReadonlyArray<string>
  readonly snapshot?: LaptopSnapshot.SnapshotRecord
  readonly agentTouchedPaths?: ReadonlySet<string>
  readonly evidencePairs?: ReadonlyArray<LaptopRecall.EvidencePair>
  readonly videoPath?: string
  readonly budget?: LaptopTriggers.BudgetVerdict
  readonly audit?: LaptopAudit.TaskDiagnosis
  readonly uncertainties?: ReadonlyArray<string>
  readonly now?: number
}): TaskReport => {
  const clean = (value: string) => LaptopAudit.redactText(value)
  const doneFromPlan = (input.plan?.steps ?? [])
    .filter((s) => s.status === "completed")
    .map((s) => `${s.id}: ${s.goal}${s.lastObserved ? ` (${s.lastObserved})` : ""}`)
  const notDoneFromPlan = (input.plan?.steps ?? [])
    .filter((s) => s.status !== "completed")
    .map((s) => `${s.id} [${s.status}]: ${s.goal}${s.lastObserved ? ` — ${s.lastObserved}` : ""}`)

  const done = [...(input.done ?? []), ...doneFromPlan].map(clean)
  const notDone = [...(input.notDone ?? []), ...notDoneFromPlan].map(clean)
  const diff = input.snapshot ? LaptopSnapshot.diff(input.snapshot, { agentTouchedPaths: input.agentTouchedPaths }) : undefined
  const rollbackCommand = input.snapshot
    ? `opencode laptop rollback --task ${input.taskID} --snapshot ${input.snapshot.id}`
    : undefined

  const evidenceFrames = (input.evidencePairs ?? []).map((pair) => ({
    stepId: pair.stepId,
    before: pair.before,
    after: pair.after,
  }))

  return {
    taskID: clean(input.taskID),
    title: clean(input.title),
    outcome: input.outcome,
    generatedAt: new Date(input.now ?? Date.now()).toISOString(),
    done,
    notDone,
    ...(diff ? { diff } : {}),
    ...(rollbackCommand ? { rollbackCommand } : {}),
    evidenceFrames,
    ...(input.videoPath ? { videoPath: clean(input.videoPath) } : {}),
    ...(input.budget ? { budgetSummary: LaptopTriggers.formatBudgetReport(input.budget) } : {}),
    ...(input.audit ? { auditSummary: clean(input.audit.summary) } : {}),
    uncertainties: (input.uncertainties ?? []).map(clean),
  }
}

/** Renders a concise, reviewable Markdown report (`H7`). */
export const formatMarkdown = (report: TaskReport): string => {
  const sections: string[] = [
    `# Task Report: ${report.title}`,
    "",
    `- **Task ID:** \`${report.taskID}\``,
    `- **Outcome:** \`${report.outcome}\``,
    `- **Generated:** ${report.generatedAt}`,
    ...(report.budgetSummary ? [`- **Budget:** \`${report.budgetSummary}\``] : []),
    ...(report.auditSummary ? [`- **Audit:** ${report.auditSummary}`] : []),
    ...(report.rollbackCommand ? [`- **Rollback:** \`${report.rollbackCommand}\``] : []),
    "",
    "## What was done",
    ...(report.done.length > 0 ? report.done.map((item) => `- [x] ${item}`) : ["- *(none)*"]),
    "",
    "## What was not done",
    ...(report.notDone.length > 0 ? report.notDone.map((item) => `- [ ] ${item}`) : ["- *(everything completed)*"]),
  ]

  if (report.diff) {
    sections.push("", "## Changed files", "```", report.diff.summary, "```")
    if (report.diff.ownerChanged.length > 0) {
      sections.push(
        "",
        `> **Owner-changed files preserved:** ${report.diff.ownerChanged.map((f) => `\`${f}\``).join(", ")}`,
      )
    }
  }

  if (report.evidenceFrames.length > 0 || report.videoPath) {
    sections.push("", "## Evidence & media")
    for (const frame of report.evidenceFrames) {
      sections.push(`- **${frame.stepId}:** before=${frame.before ?? "n/a"} | after=${frame.after}`)
    }
    if (report.videoPath) sections.push(`- **Video:** ${report.videoPath}`)
  }

  sections.push(
    "",
    "## Uncertainties & follow-ups",
    ...(report.uncertainties.length > 0 ? report.uncertainties.map((item) => `- ${item}`) : ["- None reported."]),
    "",
  )
  return LaptopAudit.redactText(sections.join("\n"))
}

/** Saves the report as both `.md` and `.json` with `0o600` permissions (`H7`). */
export const save = (report: TaskReport, dir = defaultReportsDir()) => {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const safeId = report.taskID.replace(/[^A-Za-z0-9._-]+/g, "_")
  const markdownFile = path.join(dir, `${safeId}.md`)
  const jsonFile = path.join(dir, `${safeId}.json`)
  writeFileSync(markdownFile, formatMarkdown(report), { mode: 0o600 })
  writeFileSync(jsonFile, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
  return { markdownFile, jsonFile }
}
