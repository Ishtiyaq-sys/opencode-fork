import type {
  EvolutionMission,
  EvolutionRelease,
  EvolutionReleasePreview,
  EvolutionRuntimeStatus,
  EvolutionStep,
  EvolutionVerificationReport,
  SessionMessageInfo,
} from "@opencode/client"

/** `§12.6`: the studio's sections, in the order the tab row shows them. */
export const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "develop", label: "Develop" },
  { id: "terminal", label: "Terminal" },
  { id: "diff", label: "Diff" },
  { id: "tests", label: "Tests" },
  { id: "compare", label: "Compare" },
  { id: "releases", label: "Releases" },
] as const
export type Section = (typeof SECTIONS)[number]["id"]

export type Panel =
  | "steps"
  | "changes"
  | "sync"
  | "checkpoints"
  | "diagnostics"
  | "runtime"
  | "verification"
  | "release"
  | "history"
  | "compare"

/** The section a detail panel belongs to, so a number key also moves the tab row. */
export const PANEL_SECTION: Record<Panel, Section> = {
  steps: "develop",
  changes: "diff",
  sync: "develop",
  checkpoints: "develop",
  diagnostics: "develop",
  runtime: "terminal",
  verification: "tests",
  release: "releases",
  history: "releases",
  compare: "compare",
}

/** The panel a section opens on. */
export const SECTION_PANEL: Record<Section, Panel> = {
  overview: "steps",
  develop: "steps",
  terminal: "runtime",
  diff: "changes",
  tests: "verification",
  compare: "compare",
  releases: "release",
}

export type CandidateState =
  | "no candidate"
  | "preparing"
  | "ready to develop"
  | "developing"
  | "running"
  | "paused"
  | "blocked"
  | "failed"
  | "verifying"
  | "awaiting approval"
  | "releasing"
  | "released"
  | "ready"
  | "quarantined"
  | "stopped"

/**
 * `§12.6`: whether the candidate is running, paused, failed, verifying, awaiting approval, ready, quarantined or
 * stopped, from the mission's own status, its runtime and its latest verification. A launched runtime outranks a
 * development status (the person is testing it), and a running verification outranks a waiting one.
 */
export const candidateState = (input: {
  readonly mission: EvolutionMission
  readonly runtime?: EvolutionRuntimeStatus
  readonly verification?: EvolutionVerificationReport | null
}): CandidateState => {
  const status = input.mission.status
  if (status === "quarantined") return "quarantined"
  if (status === "failed") return "failed"
  if (status === "blocked") return "blocked"
  if (status === "cancelled") return "stopped"
  if (status === "promoted") return "released"
  if (status === "promoting") return "releasing"
  if (input.runtime?.state === "running") return "running"
  if (input.verification?.status === "running") return "verifying"
  if (status === "paused") return "paused"
  // Verified and waiting for the person's promotion approval: the candidate is ready.
  if (status === "awaiting_approval")
    return input.verification?.status === "passed" && input.verification.fresh !== false ? "ready" : "awaiting approval"
  if (status === "developing") return "developing"
  if (status === "candidate_ready") {
    const ended =
      input.runtime?.state === "exited" || input.runtime?.state === "stopped" || input.runtime?.state === "gone"
    return ended ? "stopped" : "ready to develop"
  }
  if (status === "draft") return "no candidate"
  return "preparing"
}

export type StageMark = "done" | "active" | "failed" | "pending" | "stale"
export type Stage = { readonly name: string; readonly mark: StageMark; readonly note?: string }

export const STAGE_GLYPH: Record<StageMark, string> = { done: "✓", active: "◐", failed: "✗", pending: "○", stale: "↺" }

const IMPLEMENT = new Set([
  "inspect",
  "discover_patterns",
  "identify_contracts",
  "baseline",
  "failing_tests",
  "select_specialists",
  "strategy",
  "modify_source",
  "build",
  "focused_tests",
  "diagnose",
  "change_strategy",
  "integration_checks",
  "launch_candidate",
  "live_acceptance",
])
const REVIEW = new Set(["independent_review", "repair_findings"])
const PROMOTE = new Set(["release_evidence", "await_approval"])

/** One stage from the workflow steps it groups: any running step makes it active, a failed one with no later pass fails it. */
const fromSteps = (steps: ReadonlyArray<EvolutionStep>): StageMark | undefined => {
  if (steps.length === 0) return undefined
  if (steps.some((step) => step.status === "running")) return "active"
  if (steps.some((step) => step.status === "failed" || step.status === "blocked")) return "failed"
  if (steps.some((step) => step.status === "invalidated")) return "stale"
  if (steps.every((step) => step.status === "passed" || step.status === "skipped")) return "done"
  if (steps.some((step) => step.status === "passed")) return "active"
  return "pending"
}

const ACTIVE_RELEASE = new Set([
  "approved",
  "merging",
  "building",
  "verifying",
  "reconciling",
  "waiting_safe_point",
  "activating",
  "pending_restart",
  "activated",
  "restoring",
])

/**
 * `§12.6`'s development stages, each derived from real state: the snapshot and candidate on the mission, the
 * self-development steps, the latest verification report (stale once the candidate changed), the review steps, and the
 * mission's releases.
 */
export const developmentStages = (input: {
  readonly mission: EvolutionMission
  readonly steps: ReadonlyArray<EvolutionStep>
  readonly verification?: EvolutionVerificationReport | null
  readonly releases?: ReadonlyArray<EvolutionRelease>
}): ReadonlyArray<Stage> => {
  const { mission, steps } = input
  const status = mission.status
  const snapshot: Stage = mission.snapshot
    ? mission.snapshot.restorable
      ? { name: "Snapshot", mark: "done", note: mission.snapshot.commit.slice(0, 10) }
      : { name: "Snapshot", mark: "failed", note: "not restorable" }
    : { name: "Snapshot", mark: status === "snapshotting" || status === "authorized" ? "active" : "pending" }
  const isolate: Stage = mission.candidate
    ? { name: "Isolate", mark: "done", note: "isolated" }
    : { name: "Isolate", mark: status === "preparing" ? "active" : "pending" }
  const implement: Stage = {
    name: "Implement",
    mark:
      fromSteps(steps.filter((step) => IMPLEMENT.has(step.name))) ?? (status === "developing" ? "active" : "pending"),
  }
  const report = input.verification
  const reverify = fromSteps(steps.filter((step) => step.name === "reverify"))
  const verify: Stage = report
    ? report.status === "running"
      ? { name: "Verify", mark: "active", note: "checks running" }
      : report.status === "failed"
        ? {
            name: "Verify",
            mark: "failed",
            note: `${report.checks.filter((check) => check.status === "failed").length} failing`,
          }
        : report.fresh === false
          ? { name: "Verify", mark: "stale", note: "the candidate changed since" }
          : { name: "Verify", mark: "done" }
    : { name: "Verify", mark: reverify ?? "pending" }
  const reviewCheck = report?.checks.find((check) => check.category === "review")
  const reviewSteps = fromSteps(steps.filter((step) => REVIEW.has(step.name)))
  const review: Stage = {
    name: "Review",
    mark:
      reviewSteps ??
      (reviewCheck
        ? reviewCheck.status === "failed"
          ? "failed"
          : reviewCheck.status === "passed"
            ? "done"
            : "pending"
        : "pending"),
  }
  const latest = (input.releases ?? []).find((release) => release.missionID === mission.id)
  const promoteSteps = fromSteps(steps.filter((step) => PROMOTE.has(step.name)))
  const promote: Stage =
    status === "promoted" || latest?.status === "healthy"
      ? { name: "Promote", mark: "done", note: latest ? `release ${latest.id}` : undefined }
      : latest && (latest.status === "failed" || latest.status === "invalidated" || latest.status === "blocked")
        ? { name: "Promote", mark: "failed", note: `release ${latest.status}` }
        : latest && ACTIVE_RELEASE.has(latest.status)
          ? { name: "Promote", mark: "active", note: latest.status.replaceAll("_", " ") }
          : status === "awaiting_approval"
            ? { name: "Promote", mark: "active", note: "waiting for your approval" }
            : { name: "Promote", mark: promoteSteps === "done" ? "active" : "pending" }
  return [snapshot, isolate, implement, verify, review, promote]
}

/** What a tool call acts on: the command it runs, the file it touches or what it searches for. */
const target = (input: unknown) => {
  const fields = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>
  const value = ["command", "path", "filePath", "pattern", "query", "url", "id", "description"]
    .map((key) => fields[key])
    .find((field) => typeof field === "string" && field.trim() !== "")
  return typeof value === "string" ? value.trim().split(/\s*\n\s*/).join(" ") : ""
}

const callLine = (tool: string, status: string, input: unknown) => {
  const mark = status === "error" ? "✗" : status === "completed" ? "✓" : "✱"
  return tool === "shell" || tool === "bash" ? `${mark} $ ${target(input)}` : `${mark} ${tool} ${target(input)}`.trimEnd()
}

/**
 * The development session's recent work, oldest first: each command and tool call with its outcome (`✱` while it runs)
 * and what the model said between them. `execute` runs other tools from a script, so the calls it made are listed instead.
 */
export const activityLines = (messages: ReadonlyArray<SessionMessageInfo>): ReadonlyArray<string> =>
  messages.flatMap((message) => {
    if (message.type !== "assistant") return []
    return [
      ...message.content.flatMap((part) => {
        if (part.type === "text") return part.text.trim() ? [`› ${part.text.trim().split("\n")[0]}`] : []
        if (part.type !== "tool") return []
        const calls = "metadata" in part.state ? part.state.metadata?.toolCalls : undefined
        if (part.name === "execute" && Array.isArray(calls) && calls.length > 0)
          return calls.flatMap((call) =>
            typeof call === "object" && call !== null && !Array.isArray(call)
              ? [callLine(String(call.tool), String(call.status), call.input)]
              : [],
          )
        return [callLine(part.name, part.state.status, part.state.input)]
      }),
      ...(message.error ? [`✗ ${message.error.message}`] : []),
    ]
  })

const PREPARING = new Set(["authorized", "snapshotting", "preparing"])

/** What the person does next for a mission, naming the key: shown when a key cannot act on it yet. */
export const nextStep = (mission: EvolutionMission | undefined): string => {
  if (!mission) return "No mission yet: press n and describe the upgrade"
  if (mission.status === "draft" && mission.contract.clarifications.length > 0)
    return `The request needs more detail: ${mission.contract.clarifications.join(" ")} Discard it with x or Delete, then press n to describe it again`
  if (mission.status === "draft") return `Not authorized yet: press a, then type ${mission.branch}`
  if (PREPARING.has(mission.status)) return "The candidate is being prepared; development then starts by itself"
  if (mission.status === "developing") return "Development is running; p pauses it"
  if (mission.status === "candidate_ready" || mission.status === "paused" || mission.status === "blocked")
    return "Press s to start or resume development; if its authority ended, press g first"
  if (mission.status === "awaiting_approval") return "The candidate waits for your approval: press a"
  return `This mission is ${mission.status.replaceAll("_", " ")}; press n to open a new one`
}

/**
 * `§12.6`: why promotion is disabled, naming the failing or pending requirements. The release preview's refusals are the
 * authority (the same checks approval runs); without a preview the latest verification explains what is missing.
 */
export const mergeState = (input: {
  readonly mission?: EvolutionMission
  readonly preview?: EvolutionReleasePreview
  readonly verification?: EvolutionVerificationReport | null
}): { readonly ready: boolean; readonly text: string } => {
  const mission = input.mission
  if (!mission) return { ready: false, text: "No mission selected" }
  if (mission.status === "promoted") return { ready: false, text: "Released: running as the stable harness" }
  if (mission.status === "promoting")
    return { ready: false, text: "Approved: the release controller is merging and re-verifying" }
  if (input.preview && input.preview.refusals.length === 0)
    return { ready: true, text: `Ready to merge onto ${input.preview.targetBranch}: press a to approve` }
  if (input.preview) return { ready: false, text: `Merge blocked: ${input.preview.refusals.join("; ")}` }
  const report = input.verification
  if (!report) return { ready: false, text: "Merge blocked: the candidate has not been verified" }
  if (report.status === "running") return { ready: false, text: "Merge blocked: checks pending" }
  const failing = report.checks
    .filter((check) => check.status === "failed")
    .map((check) => check.category.replaceAll("_", " "))
  if (report.status === "failed")
    return { ready: false, text: `Merge blocked: failing checks: ${failing.join(", ") || "see Tests"}` }
  if (report.fresh === false) return { ready: false, text: "Merge blocked: the verification is stale" }
  return { ready: false, text: "Merge blocked: the release preview could not be read" }
}

/** `§12.6` "Candidate build": the build step's latest outcome, else the latest verification's build check. */
export const buildState = (input: {
  readonly steps: ReadonlyArray<EvolutionStep>
  readonly verification?: EvolutionVerificationReport | null
}): string => {
  const step = input.steps.find((item) => item.name === "build")
  if (step?.status === "running") return "building"
  const check = input.verification?.checks.find((item) => item.category === "build")
  if (check && input.verification?.fresh !== false)
    return check.status === "passed"
      ? "verified build"
      : check.status === "failed"
        ? "build failed"
        : `build ${check.status}`
  if (input.verification?.status === "running") return "testing"
  if (step?.status === "passed") return "built"
  if (step?.status === "failed") return "build failed"
  return "not built yet"
}

/** Verification categories that measure the candidate against the stable installation (`§8.6` Compare Stable and Candidate). */
export const COMPARE_CATEGORIES = [
  "performance",
  "regression",
  "migration",
  "protocol",
  "sessions",
  "protected_roots",
  "security",
  "build",
] as const

export type StableFacts = {
  readonly version: string
  readonly running: boolean
  readonly knownGood?: string
  readonly safeBoot?: string
}

/** The stable pane's facts from the version status; an unread status says so instead of guessing a version. */
export const stableFacts = (status?: {
  readonly running?: string
  readonly knownGood?: string
  readonly safeBoot?: { readonly version: string; readonly exit: number; readonly crash: string }
}): StableFacts => ({
  version: status?.running ?? "version unknown",
  running: true,
  knownGood: status?.knownGood,
  safeBoot: status?.safeBoot ? `safe boot after ${status.safeBoot.version} exited ${status.safeBoot.exit}` : undefined,
})
