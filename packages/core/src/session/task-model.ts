export * as TaskModel from "./task-model.js"

import type { Entry } from "@opencode/schema/config"
import type { ConfigExperimental } from "@opencode/schema/config/experimental"
import { Model } from "@opencode/schema/model"
import { Option } from "effect"
import { OrchestrationExecutive } from "../orchestration/executive.js"
import { OrchestrationPrompt } from "../orchestration/prompt.js"
import { OrchestrationSkills } from "../orchestration/skills.js"
import { GOAL_VERIFIER } from "../orchestration/verifier-permissions.js"

/** The person's own choice of a model for each kind of work (`experimental.task_models`), and which kind a request is. */
export type Task = ConfigExperimental.Task

/** An agent that only ever does one kind of work. */
const AGENTS: Readonly<Record<string, Task>> = {
  plan: "plan",
  explore: "research",
  [GOAL_VERIFIER]: "verify",
  [OrchestrationPrompt.agentID.verifier]: "verify",
  [OrchestrationPrompt.agentID.lead]: "plan",
}

const JOBS: Readonly<Record<string, Task>> = {
  "systematic-debugging": "debug",
  "code-review": "review",
  "audit-security": "review",
  "frontend-design": "code",
  humanizer: "write",
  docx: "write",
  pptx: "write",
  pdf: "write",
  xlsx: "write",
}
const TESTING = /\b(?:write|add|create|run|fix|improve|extend)\b[^.\n]{0,40}\b(?:tests?|specs?|coverage)\b/i
const PLANNING = /^(?:please\s+|can\s+you\s+|could\s+you\s+)?(?:plan|outline|architect)\b|\b(?:write|make|create|draft|give\s+me|need)\b[^.\n]{0,30}\b(?:plan|roadmap|architecture|spec(?:ification)?|design\s+doc)\b/i
const RESEARCH = /\b(?:research|investigate|deep\s+dive|look\s+(?:it\s+|this\s+)?up|find\s+out|compare|latest|news)\b/i

export const taskOf = (request: string, agent?: string): Task => {
  const fixed = agent ? AGENTS[agent] : undefined
  if (fixed) return fixed
  const { errand, jobs, work } = OrchestrationSkills.described(request)
  if (errand) return "chat"
  if (jobs.includes("systematic-debugging")) return "debug"
  if (TESTING.test(request) && !jobs.some((job) => JOBS[job] === "code")) return "test"
  if (PLANNING.test(request)) return "plan"
  if (RESEARCH.test(request)) return "research"
  const job = jobs.flatMap((item) => JOBS[item] ?? [])[0]
  if (job) return job
  if (OrchestrationExecutive.isQuestionOnly(request)) return "chat"
  return work || jobs.length > 0 || OrchestrationSkills.makes(request) || agent === OrchestrationPrompt.agentID.worker ? "code" : "chat"
}

/** The request a conversation is on, newest first: "go on" belongs to the one before it. */
export const requestOf = (typed: ReadonlyArray<string>) => typed.find((text) => OrchestrationExecutive.followUp(text) === undefined) ?? typed[0]

const experimental = (entries: readonly Entry[]) =>
  entries.flatMap((entry) => (entry.type === "document" && entry.info.experimental ? [entry.info.experimental] : []))

/** The model of each task; a project's config adds to the global one and wins where both name a task. */
export const rules = (entries: readonly Entry[]): Partial<Record<Task, Model.Ref>> =>
  Object.fromEntries(
    experimental(entries)
      .flatMap((item) => Object.entries<string | undefined>(item.task_models ?? {}))
      .flatMap(([task, text]) => text === undefined ? [] : Option.match(Option.liftThrowable(Model.Ref.parse)(text), { onNone: () => [], onSome: (ref) => [[task, ref] as const] })),
  )
