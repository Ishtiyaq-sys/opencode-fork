export * as LaptopStages from "./stages.js"

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs"
import path from "path"
import { Option, Schema } from "effect"
import { LaptopAudit } from "./audit.js"
import { LaptopMacro } from "./macro.js"

/**
 * Long-job stage decomposition (`D7`):
 * Breaks multi-hour desktop jobs into resumable, checkpointed stages **inside the single `laptop` agent** (preserving
 * the strict `G14` ruleset that denies subagents and repo-editing orchestration tools). Stage results pass through
 * explicit handoff files on disk rather than accumulating long context, and a workspace-owner lock guarantees at most
 * one stage owns a workspace at a time.
 */

export const StageStatus = Schema.Literals(["pending", "running", "completed", "failed"])
export type StageStatus = typeof StageStatus.Type

export const Stage = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  goal: Schema.String,
  expectedResult: Schema.String,
  status: StageStatus,
  inputFiles: Schema.Array(Schema.String),
  handoffFile: Schema.optionalKey(Schema.String),
  summary: Schema.optionalKey(Schema.String),
  attempts: Schema.Int,
  startedAt: Schema.optionalKey(Schema.String),
  finishedAt: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "LaptopStages.Stage" })
export type Stage = typeof Stage.Type

export const StagedJob = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  workspaceId: Schema.String,
  /** Strict single-agent execution mode (`G14`): never spawns subagents or weakens orchestration denials. */
  executionMode: Schema.Literal("single-agent"),
  activeOwner: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  stages: Schema.Array(Stage),
}).annotate({ identifier: "LaptopStages.StagedJob" })
export type StagedJob = typeof StagedJob.Type

const decodeJob = Schema.decodeUnknownOption(Schema.fromJsonString(StagedJob))

const safeId = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "job"

export const jobsRoot = () => path.join(LaptopMacro.home(), "jobs")

export const jobDir = (jobId: string, rootDir = jobsRoot()) => path.join(rootDir, safeId(jobId))

const checkpointPath = (jobId: string, rootDir = jobsRoot()) => path.join(jobDir(jobId, rootDir), "job.json")

/** Creates and persists a multi-stage resumable job checkpoint (`D7`). */
export const createJob = (input: {
  readonly id?: string
  readonly title: string
  readonly workspaceId: string
  readonly stages: ReadonlyArray<{
    readonly id?: string
    readonly title: string
    readonly goal: string
    readonly expectedResult: string
    readonly inputFiles?: ReadonlyArray<string>
  }>
  readonly rootDir?: string
}): { readonly ok: true; readonly job: StagedJob; readonly checkpointFile: string } | { readonly ok: false; readonly error: string } => {
  if (!input.title.trim()) return { ok: false, error: "Job title must not be empty" }
  if (input.stages.length === 0) return { ok: false, error: "Job must contain at least one stage" }
  const seen = new Set<string>()
  const stages: Stage[] = []
  for (let i = 0; i < input.stages.length; i++) {
    const spec = input.stages[i]!
    const id = safeId(spec.id ?? `stage-${i + 1}`)
    if (seen.has(id)) return { ok: false, error: `Duplicate stage id "${id}"` }
    if (!spec.expectedResult.trim()) return { ok: false, error: `Stage ${id} requires expectedResult` }
    seen.add(id)
    stages.push({
      id,
      title: spec.title.trim(),
      goal: spec.goal.trim(),
      expectedResult: spec.expectedResult.trim(),
      status: "pending",
      inputFiles: [...(spec.inputFiles ?? [])],
      attempts: 0,
    })
  }
  const now = new Date().toISOString()
  const job: StagedJob = {
    id: safeId(input.id ?? `job_${Date.now().toString(36)}`),
    title: input.title.trim(),
    workspaceId: input.workspaceId,
    executionMode: "single-agent",
    createdAt: now,
    updatedAt: now,
    stages,
  }
  const file = saveJob(job, input.rootDir)
  return { ok: true, job, checkpointFile: file }
}

/** Saves the job checkpoint to disk with `0o600` permissions (`D7`). */
export const saveJob = (job: StagedJob, rootDir = jobsRoot()): string => {
  const file = checkpointPath(job.id, rootDir)
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600 })
  return file
}

/** Loads a persisted staged job checkpoint from disk (`D7`). */
export const loadJob = (jobId: string, rootDir = jobsRoot()): StagedJob | undefined => {
  const file = checkpointPath(jobId, rootDir)
  if (!existsSync(file)) return undefined
  const decoded = decodeJob(readFileSync(file, "utf8"))
  return Option.isSome(decoded) ? decoded.value : undefined
}

/** Starts a stage, enforcing single workspace ownership (`D7`). */
export const startStage = (
  jobId: string,
  stageId: string,
  ownerToken: string,
  rootDir = jobsRoot(),
): { readonly ok: true; readonly job: StagedJob; readonly stage: Stage; readonly previousHandoffs: ReadonlyArray<string> } | { readonly ok: false; readonly error: string } => {
  const job = loadJob(jobId, rootDir)
  if (!job) return { ok: false, error: `Job "${jobId}" not found` }
  if (job.activeOwner && job.activeOwner !== ownerToken) {
    return {
      ok: false,
      error: `Workspace ${job.workspaceId} is already owned by "${job.activeOwner}"; only one workspace owner is allowed at a time`,
    }
  }
  const target = job.stages.find((s) => s.id === stageId)
  if (!target) return { ok: false, error: `Stage "${stageId}" not found in job "${jobId}"` }
  const now = new Date().toISOString()
  const updatedStages = job.stages.map((s) =>
    s.id === stageId ? { ...s, status: "running" as const, attempts: s.attempts + 1, startedAt: now } : s,
  )
  const updated: StagedJob = {
    ...job,
    activeOwner: ownerToken,
    updatedAt: now,
    stages: updatedStages,
  }
  saveJob(updated, rootDir)
  const previousHandoffs = job.stages
    .filter((s) => s.status === "completed" && s.handoffFile)
    .map((s) => s.handoffFile!)
  const stage = updated.stages.find((s) => s.id === stageId)!
  return { ok: true, job: updated, stage, previousHandoffs }
}

/**
 * Completes a stage, writes its secret-redacted handoff file to disk, wires that file as an input to the next stage,
 * and releases the workspace owner lock (`D7`).
 */
export const completeStage = (
  jobId: string,
  stageId: string,
  result: {
    readonly ownerToken: string
    readonly passed: boolean
    readonly summary: string
    readonly handoffContent?: string
    readonly error?: string
  },
  rootDir = jobsRoot(),
): { readonly ok: true; readonly job: StagedJob; readonly handoffFile?: string } | { readonly ok: false; readonly error: string } => {
  const job = loadJob(jobId, rootDir)
  if (!job) return { ok: false, error: `Job "${jobId}" not found` }
  if (job.activeOwner && job.activeOwner !== result.ownerToken) {
    return { ok: false, error: `Cannot complete stage: workspace owned by "${job.activeOwner}", not "${result.ownerToken}"` }
  }
  const idx = job.stages.findIndex((s) => s.id === stageId)
  if (idx < 0) return { ok: false, error: `Stage "${stageId}" not found in job "${jobId}"` }

  const now = new Date().toISOString()
  let handoffFile: string | undefined
  if (result.passed) {
    const stagesDir = path.join(jobDir(job.id, rootDir), "stages")
    mkdirSync(stagesDir, { recursive: true, mode: 0o700 })
    handoffFile = path.join(stagesDir, `${stageId}.handoff.md`)
    const body = [
      `# Stage Handoff: ${job.stages[idx]!.title} (${stageId})`,
      "",
      `- Job: ${job.id}`,
      `- Finished: ${now}`,
      `- Summary: ${LaptopAudit.redactText(result.summary)}`,
      ...(result.handoffContent ? ["", LaptopAudit.redactText(result.handoffContent)] : []),
    ].join("\n")
    writeFileSync(handoffFile, `${body}\n`, { mode: 0o600 })
  }

  const nextStages = job.stages.map((s, i) => {
    if (i === idx) {
      return {
        ...s,
        status: (result.passed ? "completed" : "failed") as StageStatus,
        summary: LaptopAudit.redactText(result.summary),
        finishedAt: now,
        ...(handoffFile ? { handoffFile } : {}),
        ...(result.error ? { error: LaptopAudit.redactText(result.error) } : {}),
      }
    }
    if (i === idx + 1 && handoffFile && !s.inputFiles.includes(handoffFile)) {
      return { ...s, inputFiles: [...s.inputFiles, handoffFile] }
    }
    return s
  })

  const { activeOwner: _released, ...base } = job
  const updated: StagedJob = {
    ...base,
    updatedAt: now,
    stages: nextStages,
  }
  saveJob(updated, rootDir)
  return { ok: true, job: updated, ...(handoffFile ? { handoffFile } : {}) }
}

/** Resumes a persisted job from disk, returning the next incomplete stage and all prior stage handoff files (`D7`). */
export const resumeJob = (
  jobId: string,
  rootDir = jobsRoot(),
): {
  readonly found: boolean
  readonly done: boolean
  readonly job?: StagedJob
  readonly nextStage?: Stage
  readonly handoffFiles: ReadonlyArray<string>
} => {
  const job = loadJob(jobId, rootDir)
  if (!job) return { found: false, done: false, handoffFiles: [] }
  const handoffFiles = job.stages.flatMap((s) => (s.status === "completed" && s.handoffFile ? [s.handoffFile] : []))
  const nextStage = job.stages.find((s) => s.status !== "completed")
  return {
    found: true,
    done: nextStage === undefined,
    job,
    ...(nextStage ? { nextStage } : {}),
    handoffFiles,
  }
}
