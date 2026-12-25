export * as OrchestrationContract from "./contract.js"

import { Orchestration } from "@opencode/schema/orchestration"
import { OrchestrationRouter } from "./router.js"

export const DEFAULT_FORBIDDEN: ReadonlyArray<string> = [
  "Editing any file outside the write scope",
  "Weakening or deleting tests to make them pass",
  "Network access or credential use that the goal does not require",
]

export interface MakeInput {
  readonly node: Orchestration.Node
  readonly mission: string
  readonly goal: string
  readonly acceptance?: ReadonlyArray<string>
  readonly writeScope?: ReadonlyArray<string>
  readonly amendments?: ReadonlyArray<string>
  readonly checks?: ReadonlyArray<string>
  readonly request?: string
  /** Extra forbidden terms and gate acceptance items a bridge adds (ROOT-C4 physical work). */
  readonly forbidden?: ReadonlyArray<string>
  readonly gates?: ReadonlyArray<string>
}

/** Whether a write scope covers code a command could check; documentation-only scopes need no check. */
export const needsChecks = (writeScope: ReadonlyArray<string>) =>
  writeScope.some((glob) => !/\.(md|mdx|txt|rst)$/i.test(glob) && !/^docs\//.test(glob))

/** Whether every glob sits under one top-level directory: one area of the project, which one worker can own. */
export const oneArea = (writeScope: ReadonlyArray<string>) =>
  writeScope.length > 0 && new Set(writeScope.map((glob) => glob.split("/")[0])).size === 1 && writeScope.every((glob) => glob.includes("/"))

/**
 * A request often tells the main agent how to run the work ("execute this via orchestration_run so it routes to a
 * specialist and is verified"). That describes the harness that launched the node, not the node's job: left in a worker's
 * contract it sends the worker looking for a tool it was never given. Only that routing sentence is removed; the
 * deliverable around it is untouched. If nothing else would be left, the text is returned as it was.
 */
const META_DISPATCH =
  /\b(?:execute|run|do|route|dispatch|handle|perform|send)\s+(?:this|it|that|the\s+(?:task|work|mission|request))\s+(?:via|through|using|with|by|in)\s+[`"']?orchestration_run[`"']?(?:[^\n]*?\.(?=\s|$)|[^\n]*)/gi

export const stripMetaDispatch = (text: string) => {
  const cleaned = text.replace(META_DISPATCH, "").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim()
  return cleaned.length > 0 ? cleaned : text
}

/** A blocker that says orchestration itself is unavailable: the worker is already inside it, so it is not a blocker. */
export const claimsOrchestrationMissing = (blocker: string) =>
  /\borchestration(?:_run)?\b[^.\n]{0,80}\b(?:not\s+(?:available|exposed|found|present|in)|unavailable|missing|cannot be (?:found|used|called))\b/i.test(blocker) ||
  /\b(?:no|without)\s+(?:access\s+to\s+)?`?orchestration_run`?/i.test(blocker)

/** A long goal is cited, not cut: the full text is in the contract's Goal section (`CH-15`). */
const goalMet = (goal: string) =>
  goal.length <= 300 ? `The goal is met: ${goal}` : `The goal is met, in full: every part of the Goal section above (${goal.length} characters)`

export const make = (input: MakeInput): Orchestration.Contract => {
  const amendments = cleanList(input.amendments)
  const checks = cleanChecks(input.checks)
  const writeScope = cleanList(input.writeScope)
  const suppliedAcceptance = cleanList(input.acceptance)
  const baseAcceptance =
    suppliedAcceptance.length > 0
      ? suppliedAcceptance
      : [
          goalMet(stripMetaDispatch(input.goal)),
          "Every changed file is inside the write scope",
          "Existing checks that cover the changed code pass",
        ]
  // A routing meta-agent's gate is the harness's obligation (it already resolved the specialists), not the worker's
  // deliverable; putting it in the contract made live workers build DWA maps instead of the user's feature.
  const gateItem = input.node.gate && !OrchestrationRouter.META_AGENTS.has(input.node.id) ? `Gate: ${input.node.gate}` : undefined
  const withGate =
    gateItem !== undefined && !baseAcceptance.includes(gateItem) ? [...baseAcceptance, gateItem] : baseAcceptance
  const acceptance = [...withGate, ...cleanList(input.gates).filter((item) => !withGate.includes(item))]

  return {
    version: 1 + amendments.length,
    nodeID: input.node.id,
    mission: stripMetaDispatch(input.mission),
    goal: stripMetaDispatch(input.goal),
    acceptance,
    writeScope,
    forbidden: [...DEFAULT_FORBIDDEN, ...cleanList(input.forbidden)],
    amendments,
    ...(checks.length > 0 ? { checks } : {}),
    ...(input.request?.trim() ? { request: stripMetaDispatch(input.request.trim()) } : {}),
  }
}

export const render = (contract: Orchestration.Contract): string =>
  [
    `# CONTRACT v${contract.version}`,
    `## Node\n${contract.nodeID}`,
    ...(contract.request
      ? [`## Request (the user's own words; the goal must keep their meaning)\n${neutralize(contract.request)}`]
      : []),
    `## Goal\n${neutralize(contract.goal)}`,
    renderSection("Acceptance", contract.acceptance),
    renderSection("Write scope", contract.writeScope),
    renderSection("Forbidden", contract.forbidden),
    renderSection("Amendments", contract.amendments),
    ...(contract.checks ? [renderSection("Checks the harness runs after you finish (each must exit 0)", contract.checks.map((check) => neutralize(check).replaceAll("\n", "\n  ")))] : []),
  ].join("\n\n")

/** Untrusted text must not open a section of the contract or prompt: a line that starts with `#` is escaped. */
export function neutralize(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.trimStart().startsWith("#") ? `\\${line}` : line))
    .join("\n")
}

/** A check is a shell command: its line breaks are syntax (a here-document, a loop), so they stay. */
function cleanChecks(items?: ReadonlyArray<string>): string[] {
  return (items ?? []).map((item) => item.replaceAll("\r\n", "\n").trim()).filter((item) => item.length > 0)
}

function cleanList(items?: ReadonlyArray<string>): string[] {
  if (!items) return []
  return items.map((item) => item.replace(/\s*\r?\n\s*/g, " ").trim()).filter((item) => item.length > 0)
}

function renderSection(heading: string, items: ReadonlyArray<string>): string {
  const body = items.length === 0 ? "- none" : items.map((item) => `- ${item}`).join("\n")
  return `## ${heading}\n${body}`
}

const MODE_LABEL: Readonly<Record<Orchestration.ExecutiveMode, string>> = {
  direct: "Mode 1 (Direct)",
  specialized: "Mode 2 (Specialized)",
  orchestrated: "Mode 3 (Orchestrated)",
  quality_first: "Mode 4 (Quality First)",
}

/** Renders a concise 3-line execution preview (Goal, Plan/Mode/Assumptions, Checks) from an ExecutiveDecision. */
export function renderPreview(decision: Orchestration.ExecutiveDecision): string {
  const preview = decision.contractPreview
  const goal = (preview?.goal ?? decision.objective).replace(/\s+/g, " ").trim()
  const detail =
    decision.mode === "specialized"
      ? `${decision.domain} · ${decision.skillAllocation.topology}`
      : decision.mode === "orchestrated"
        ? `${decision.plannedNodes.length} node(s) · blackboard`
        : decision.mode === "quality_first"
          ? `${decision.branches} branch(es) · independent verifier`
          : "fast path"
  const assumptionList =
    preview && preview.assumptions.length > 0
      ? preview.assumptions
      : decision.assumptions.map((item) => item.statement)
  const assumptions =
    assumptionList.length === 0 ? "none" : assumptionList.slice(0, 2).join("; ")
  const checksList =
    preview && preview.checks.length > 0
      ? preview.checks
      : decision.contract?.checks && decision.contract.checks.length > 0
        ? decision.contract.checks
        : decision.contract?.acceptance.slice(0, 2) ?? ["Verify objective criteria"]
  const checks = checksList.slice(0, 3).join("; ")
  return [
    `Goal: ${goal}`,
    `Plan: ${MODE_LABEL[decision.mode]} · ${detail} · Assumptions: ${assumptions}`,
    `Checks: ${checks}`,
  ].join("\n")
}

export interface ReviseInput {
  readonly amendment: string
  readonly goal?: string
  readonly acceptance?: ReadonlyArray<string>
  readonly checks?: ReadonlyArray<string>
}

/** Produces a new contract revision after user steering or replanning without mutating the prior version. */
export function revise(contract: Orchestration.Contract, input: ReviseInput): Orchestration.Contract {
  const amendment = input.amendment.replace(/\s*\r?\n\s*/g, " ").trim()
  const amendments = amendment.length > 0 ? [...contract.amendments, amendment] : contract.amendments
  const goal = input.goal?.trim() ? stripMetaDispatch(input.goal.trim()) : contract.goal
  const extraAcceptance = cleanList(input.acceptance).filter((item) => !contract.acceptance.includes(item))
  const acceptance = [...contract.acceptance, ...extraAcceptance]
  const extraChecks = cleanChecks(input.checks).filter((item) => !(contract.checks ?? []).includes(item))
  const checks = [...(contract.checks ?? []), ...extraChecks]
  return {
    ...contract,
    version: contract.version + 1,
    goal,
    acceptance,
    amendments,
    ...(checks.length > 0 ? { checks } : {}),
  }
}
