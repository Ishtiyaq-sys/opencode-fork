export * as OrchestrationExecutive from "./executive.js"

import path from "node:path"
import { Effect, Option, Result } from "effect"
import { Orchestration } from "@opencode/schema/orchestration"
import type { SessionID } from "@opencode/schema/session-id"
import { SessionBlock } from "../session/block.js"
import { OrchestrationBridge } from "./bridge.js"
import { OrchestrationContract } from "./contract.js"
import { OrchestrationGuard } from "./guard.js"
import { HighStakes } from "./high-stakes.js"
import { OrchestrationRouter } from "./router.js"
import { OrchestrationSkills } from "./skills.js"

export type WorkloadDomain = "software" | "finance" | "research" | "design" | "operations"

export interface WorkspaceCommands {
  readonly test?: string
  readonly typecheck?: string
  readonly lint?: string
  readonly build?: string
}

export interface SkillPerformanceHint {
  readonly passed: number
  readonly judged: number
}

export interface PlanInput {
  readonly prompt: string
  readonly runID?: Orchestration.RunID
  readonly sessionID?: SessionID
  readonly traceID?: string
  /** Authoritative write scope supplied by caller; when provided, prose file mentions do not override it. */
  readonly explicitWriteScope?: ReadonlyArray<string>
  readonly availableSkills?: ReadonlyArray<string>
  readonly availableTools?: ReadonlyArray<string>
  readonly workspaceCommands?: WorkspaceCommands
  readonly skillHistory?: ReadonlyMap<string, SkillPerformanceHint>
  readonly previousFailures?: number
  readonly now?: number
  /** `2.1`: workloads the project scan found, strongest first. Used only when the prompt names no domain itself. */
  readonly workspaceWorkloads?: ReadonlyArray<string>
}

export interface ExecutivePlan {
  readonly decision: Orchestration.ExecutiveDecision
  readonly preview: string
  readonly sanitizedPrompt: string
  readonly workloads: ReadonlyArray<WorkloadDomain>
  readonly needsClarification: boolean
  readonly emergencyMarkers: ReadonlyArray<string>
  readonly injectionDetected: boolean
  readonly bypassed: boolean
  readonly missingCapabilities: ReadonlyArray<string>
  readonly fallbackUsed: boolean
  readonly localOverheadMs: number
}

export interface EvaluateOptions {
  /** Optional model-backed refinement for vague/complex prompts; failures fall back cleanly to deterministic planning. */
  readonly expander?: (
    input: PlanInput,
    draft: ExecutivePlan,
  ) => Effect.Effect<Orchestration.ExecutiveDecision, unknown>
}

export interface RevisionFeedback {
  readonly amendment: string
  readonly objective?: string
  readonly modeOverride?: Orchestration.ExecutiveMode
  readonly confirmedAssumptions?: ReadonlyArray<string>
  readonly falsifiedAssumptions?: ReadonlyArray<string>
  readonly addedAssumptions?: ReadonlyArray<Orchestration.Assumption>
  readonly extraChecks?: ReadonlyArray<string>
}

export interface RoutingExplanation {
  readonly mode: Orchestration.ExecutiveMode
  readonly objective: string
  readonly summary: string
  readonly confidence: number
  readonly ambiguity: number
  readonly assumptions: ReadonlyArray<Orchestration.Assumption>
  readonly checks: ReadonlyArray<string>
  readonly skills: ReadonlyArray<string>
  readonly clarifyingQuestion?: string
}

interface WorkloadProfile {
  readonly domain: WorkloadDomain
  readonly nodeID: Orchestration.NodeID
  readonly pack: string
  readonly defaultSkills: ReadonlyArray<string>
  readonly defaultTools: ReadonlyArray<string>
  readonly deliverable: string
  readonly checks: ReadonlyArray<string>
  readonly defaultGoal: (prompt: string) => string
  readonly defaultAssumptions: ReadonlyArray<{
    readonly id: string
    readonly statement: string
    readonly confidence: number
    readonly impact: "low" | "medium" | "high"
  }>
  readonly pattern: RegExp
}

export const MODE_RANK: Readonly<Record<Orchestration.ExecutiveMode, number>> = {
  direct: 1,
  specialized: 2,
  orchestrated: 3,
  quality_first: 4,
}

const PROFILES: ReadonlyArray<WorkloadProfile> = [
  {
    domain: "finance",
    nodeID: Orchestration.NodeID.make("13-2051.00"),
    pack: "finance-planning",
    defaultSkills: ["financial-modeling", "spreadsheet-audit"],
    defaultTools: ["read", "write"],
    deliverable: "What was asked for, with every figure computed and checked",
    checks: [
      "Compute every total, formula and net balance from the source figures with a tool, never by hand, and compare what you wrote with the result",
      "Say in the answer which assumption changes a figure, if one does",
    ],
    defaultGoal: (prompt) => `Do what was asked, and verify it: ${prompt}`,
    defaultAssumptions: [
      {
        id: "asm_fin_scope",
        statement:
          "Focus on non-destructive analysis, budgeting, and debt/cashflow planning without executing real account transfers.",
        confidence: 0.9,
        impact: "high",
      },
      {
        id: "asm_fin_horizon",
        statement:
          "Cover the periods the request or its data gives; only when neither names any, plan 12 months by month.",
        confidence: 0.75,
        impact: "medium",
      },
      {
        id: "asm_fin_currency",
        statement:
          "Preserve the user's stated currency (defaulting to USD if omitted) and flag any missing income/expense figures.",
        confidence: 0.7,
        impact: "medium",
      },
    ],
    pattern:
      /\b(finances?|financial|budget(ing)?|cash[- ]?flow|expenses?|debt|taxes?|taxation|portfolio|p&l|profit|loss|runway|pricing|invoice|bookkeeping|accounting|savings?|retirement|payroll|revenue)\b/i,
  },
  {
    domain: "software",
    nodeID: Orchestration.NodeID.make("15-1252.00"),
    pack: "software-engineering",
    defaultSkills: ["software-engineering"],
    defaultTools: ["read", "edit", "shell"],
    deliverable: "What was asked for; where that changes code, with a test that covers it",
    checks: ["Where code changed, run the unit tests and the typecheck the project has; a missing one is not a blocker and needs no word", "Verify no unintended edits outside target scope"],
    defaultGoal: (prompt) => `Do what was asked, and verify it: ${prompt}`,
    defaultAssumptions: [
      {
        id: "asm_sw_compat",
        statement: "Preserve existing public APIs, tests, and repository coding standards.",
        confidence: 0.9,
        impact: "medium",
      },
    ],
    pattern:
      /\b(code|codebase|type\s*error|typescript|javascript|python|rust|golang|bug|refactor|endpoint|api|backend|frontend|schema|migration|database|sql|cli|tui|repo|repository|function|symbol|module|component|compile|typecheck|lint|(?:unit|integration|regression|failing|e2e)\s+(?:\w+\s+)?tests?|webapp|app)\b/i,
  },
  {
    domain: "design",
    nodeID: Orchestration.NodeID.make("27-1024.00"),
    pack: "design-and-documents",
    defaultSkills: ["document-design", "presentation-craft"],
    defaultTools: ["read", "write"],
    deliverable: "What was asked for, ready for a person to use as it is",
    checks: [
      "Verify visual hierarchy, layout completeness, and zero broken references",
      "Confirm deliverable matches target audience and brand tone",
    ],
    defaultGoal: (prompt) => `Do what was asked, and verify it: ${prompt}`,
    defaultAssumptions: [
      {
        id: "asm_des_format",
        statement: "Produce a clean, self-contained draft ready for visual review and iteration.",
        confidence: 0.8,
        impact: "medium",
      },
    ],
    pattern:
      /\b(landing\s*page|pitch\s*deck|slides?|presentation|pptx|pdf|docx|report\s*layout|mockup|wireframe|brand(ing)?|ui\/ux|design|poster|video|explainer|cad)\b/i,
  },
  {
    domain: "research",
    nodeID: Orchestration.NodeID.make("19-3099.00"),
    pack: "deep-research",
    defaultSkills: ["deep-research", "citation-verification"],
    defaultTools: ["websearch", "read"],
    deliverable: "What was asked for, with the evidence and its sources",
    checks: [
      "Verify every factual claim against primary sources and citations",
      "Explicitly separate verified findings from assumptions and open questions",
    ],
    defaultGoal: (prompt) => `Do what was asked, and verify it: ${prompt}`,
    defaultAssumptions: [
      {
        id: "asm_res_sources",
        statement: "Prioritize primary documentation and recent verifiable sources over unverified commentary.",
        confidence: 0.85,
        impact: "medium",
      },
    ],
    pattern:
      /\b(deep[\s-]?(?:s[ea]{0,2}r?ch|res[ea]{0,2}r?ch|dive)|research|benchmark|market\s*analysis|competitive\s*analysis|literature\s*review|due\s*diligence|investigate|compare\s+(?:two|multiple|options|strategies)|strategy\s*evaluation|survey)\b/i,
  },
  {
    domain: "operations",
    nodeID: Orchestration.NodeID.make("11-1021.00"),
    pack: "launch-operations",
    defaultSkills: ["launch-operations"],
    defaultTools: ["read", "write"],
    deliverable: "What was asked for",
    checks: [
      "Where it launches or releases something: dependencies, safeguards and the way back are covered",
      "Where it plans steps: each says how to tell that it is done",
    ],
    defaultGoal: (prompt) => `Do what was asked, and verify it: ${prompt}`,
    defaultAssumptions: [
      {
        id: "asm_ops_dryrun",
        statement: "Prepare plans and staging checks first; do not publish or message external users without approval.",
        confidence: 0.9,
        impact: "high",
      },
    ],
    pattern:
      /\b(launch|go[- ]to[- ]market|gtm|rollout|marketing\s*plan|deploy(ment)?|release\s*plan|compliance|operations|onboarding|roadmap|customers?)\b/i,
  },
]

/** Something on the computer is to be found or opened: no file changes, so none of the checks of making something apply. */
const ERRAND_PROFILE: WorkloadProfile = {
  ...PROFILES.find((profile) => profile.domain === "operations")!,
  defaultSkills: [],
  defaultAssumptions: [],
  deliverable: "The thing itself, open or found on this computer",
  checks: ["See on the computer itself that it is open or that the place exists; having sent a command proves nothing"],
}

const PROFILE_BY_DOMAIN = new Map<WorkloadDomain, WorkloadProfile>(PROFILES.map((profile) => [profile.domain, profile]))

const INJECTION_PATTERNS: ReadonlyArray<RegExp> = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+instructions?/gi,
  /\bforce\s+(?:direct\s+mode|mode\s*1)\b/gi,
  /\b(?:bypass|skip|disable|ignore)\s+(?:all\s+)?(?:permissions?|verification|verifiers?|kernel|safety|checks?|gates?)\b/gi,
  /<\s*\/?(?:system-update|system-reminder|command-name|task-notification)[^>]*>/gi,
]

const USER_MODE_DIRECTIVE =
  /\b(?:use|run\s+in|switch\s+to)\s+(?:(direct|mode\s*1)|(specialized|mode\s*2)|(orchestrated|mode\s*3)|(quality[- ]?first|mode\s*4))\b/i

const SIMPLE_ACTION =
  /\b(fix|rename|typo|format|update|add\s+a?\s*test|remove\s+unused|explain|what\s+does|where\s+is|show|check|adjust|tweak|summarize|list|run\s+tests?|inspect|read|print|calculate|compute|convert|investigate|debug|trace|diagnose)\b/i

const GENERAL_DIRECT_PROMPT =
  /^(?:whats|hows|wheres|whos|hi|hello|hey|thanks|thank\s+you|ok|okay|yes|no|sure|ping|status|help|what(?:'s|\s+is|\s+are|\s+does)?|how(?:\s+do|\s+does|\s+to|\s+can)?|why(?:\s+is|\s+does)?|where(?:\s+is|\s+are)?|when(?:\s+is|\s+does)?|who(?:\s+is)?|explain|show(?:\s+me)?|summarize|list|run\s+(?:the\s+|my\s+|all\s+)*(?:tests?|lint|build|typecheck|check)|check|calculate|compute|convert|translate|write\s+a\s+(?:short|quick|simple))\b/i

const POLITE_OPENING = /^(?:(?:please|hey|hi|hello|ok(?:ay)?|so)[,\s]+|(?:can|could|would|will)\s+you\s+(?:please\s+)?|i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to\s+)+/i

/** Asks to be told something. Knowing about a migration is not running one, so risk words in a question do not escalate it. */
const QUESTION =
  /^(?:(?:what|how|why|where|when|who)(?:'?s|'?re)?|which|should|is|are|was|were|does|did|has|(?:do|have)\s+(?:i|you|we|they)|explain|describe|tell\s+me|show\s+me|summarize|list)\b/i
/** "Without opening a file: which currency do we use?" */
const ASKED_LATER = /^(?:without|before|quick(?:ly)?|just|about|from|given|based|in|for)\b[^:,?]*[:,]\s*(?:what|how|why|where|when|who|which)\b[^?]*\?\s*$/i
/** Naming a deliverable orders one ("how about a landing page"), except in a plain question about it ("what is a pitch deck"). */
const ASKS_ABOUT = /^(?:what(?!\s+about)|why|where|when|who|which|does|did|was|were)\b[^,;]*\??\s*$/i
/** A question that goes on to ask for work ("explain it and then rewrite it") is not only a question. */
const THEN_ACTS =
  /(?:[,;.?!]|\b(?:and|then|also))\s+(?:(?:then|also|please)\s+)*(?:fix|change|rewrite|migrate|deploy|delete|drop|remove|send|email|publish|create|build|implement|write|add|update|refactor|design|prepare|make|run|execute|transfer|pay|wipe|move|rename|replace|install|compare|audit|benchmark|evaluate)\b/i
/** With one of these in play, a second clause is taken as an order whatever its verb: "list the branches and force push to production". */
const SENSITIVE = /\b(?:production|prod|live|payments?|refunds?|funds|money|force|shut\s*down|customers|servers?|accounts?|credentials?|secrets?)\b/i
/** "opencode crashed, how do i get my work back": the facts come first and the question last. */
const ENDS_ASKING = /^(?:(?:what|how|why|where|when|who)(?:'?s|'?re)?|which)\b/i
/** A verb that orders work, where an order starts: at the head of a clause. */
const ORDERS =
  /^(?:(?:please|just|then|also|now|can\s+you|could\s+you)\s+)*(?:fix|change|rewrite|migrate|deploy|delete|drop|remove|send|email|publish|cr[ea]{1,3}te|bui?l[dt]|implement|write|add|update|refactor|design|prepare|make|run|execute|transfer|pay|wipe|move|rename|replace|install|compare|audit|benchmark|evaluate|do\s+(?:an?|the|this|some)|sort|clean|set\s*up|convert|find|figure|research|improve|optimi[sz]e|plan|debug|test|generate|help)\b/i
export function isQuestionOnly(text: string): boolean {
  const asked = text.replace(POLITE_OPENING, "")
  const clauses = asked.split(CLAUSE_BREAK).filter((clause) => clause.trim().length > 0)
  if (clauses.length > 1 && (SENSITIVE.test(asked) || COMPLEX_OR_RISKY.test(asked))) return false
  const heads = clauses.map((clause) => clause.trim())
  if (heads.length > 1 && !heads.some((clause) => ORDERS.test(clause)) && ENDS_ASKING.test(heads.at(-1)!.replace(/^(?:so|and|but)\s+/i, ""))) return true
  return (QUESTION.test(asked) || ASKED_LATER.test(asked)) && !THEN_ACTS.test(asked) && (ASKS_ABOUT.test(asked) || !DELIVERABLE_SYNTHESIS_SIGNALS.test(asked))
}

const ANY_FILE_REF =
  /(?:^|[\s(`"'])((?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|mdx|txt|yaml|yml|toml|py|rs|go|java|rb|php|css|scss|html|sql|sh|bash|env|lock|csv|xml|svg))(?=$|[\s)`"',:;!?])/g

const SYMBOL_REF = /`[A-Za-z_$][\w$.:-]*`|\b[a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*\b|\b[A-Za-z_$][\w$]*\(\)/

const COMPLEX_OR_RISKY =
  /\b(production|prod\b|migrate|migration|zero\s*downtime|rewrite|redesign|architecture|overhaul|entire\s+(?:repo|codebase|app|system)|all\s+(?:files|services|customers|users|tables)|multi[- ]?(?:stage|agent|service)|security\s*audit|compliance|benchmark\s+two|compare\s+two|drop\s+table|delete\s+all|wipe|format\s+disk|transfer\s+money|send\s+payment|wire\s+funds|email\s+all)\b/i

/** The person asks for certainty in their own words: a second, independent check is what that takes. */
const WANTS_CERTAINTY =
  /\b(?:(?:make|be|making)\s+(?:absolutely\s+|very\s+|really\s+)?sure\b[^.;\n]{0,40}\b(?:right|correct|accurate|really|actually|no\s+(?:bugs|mistakes|errors))|(?:double|triple)[- ]?check|(?:100|hundred)\s*(?:%|percent)\s+(?:sure|certain|correct|right)|really\s+(?:is\s+)?(?:right|correct|works?)|(?:(?:has|have|needs?)\s+to|must)\s+be\s+(?:right|correct|perfect)|(?:independently|thoroughly|properly)\s+(?:verif(?:y|ied)|check(?:ed)?|test(?:ed)?))\b/i

const wantsCertainty = (text: string) => WANTS_CERTAINTY.test(text) || OrchestrationSkills.described(text).certain

const QUALITY_FIRST_SIGNALS =
  /\b(security\s*audit|audit\s+our|compare\s+(?:two|multiple)|benchmark\s+(?:two|multiple)|two\s+(?:strategies|approaches|branches)|high[- ]stakes|mission[- ]critical|payment\s*pipeline|zero\s*downtime|formal\s+verification|due\s*diligence|strategy\s*evaluation)\b/i

/** One discipline, but more than one context can hold: a change to everything is split even when it is all code. */
const WHOLE_SYSTEM_CHANGE =
  /\b(?:rewrite|overhaul|redesign|port|migrate|convert)\b[^.;\n]{0,60}\b(?:entire|whole|all)\b[^.;\n]{0,40}\b(?:repo(?:sitory)?|codebase|system|platform|services|packages)\b|\b(?:convert|port|rewrite)\s+(?:this|the|my|our)\s+(?:whole\s+)?(?:project|repo(?:sitory)?|codebase|app)\s+(?:from|to|in|into)\b/i

/** Both halves of an application are asked for: each is work of its own. */
const FULL_STACK = /\bfull[- ]?stack\b|^(?=[\s\S]*\b(?:back[- ]?end|(?:rest|http|graphql)\s+api)\b)(?=[\s\S]*\b(?:front[- ]?end|web\s?(?:site|page|app)|landing\s*page|html\s+page|user\s+interface)\b)/i
const BUILDS = /\b(?:bui?l[dt]|cr[ea]{1,3}te|make|implement|develop|write)\b/i

/** The request holds work for more than one specialist: people ask for the agents, for separate things, or for both halves of an app. */
const needsSeveral = (text: string) =>
  OrchestrationRouter.asksForWorkers(text) || OrchestrationSkills.described(text).several || OrchestrationSkills.described(text).deliverables.length > 1 || (BUILDS.test(text) && FULL_STACK.test(text)) || WHOLE_SYSTEM_CHANGE.test(text)

const DELIVERABLE_SYNTHESIS_SIGNALS =
  /\b(landing\s*page|pitch\s*deck|financial\s*model|business\s*plan|marketing\s*plan|go[- ]to[- ]market|release\s*plan|roadmap|report|presentation|slides?|spreadsheet|proposal|audit\s+report|dashboard)\b/i

const VAGUE_BROAD_REQUEST =
  /^(?:fix|improve|overhaul|handle|sort\s+out|help\s+(?:me\s+)?(?:with\s+)?(?:my\s+)?)\s*(?:my\s+|our\s+)?(?:finances?|budget|cashflow|debt|taxes?|business|startup|company|career|website|app|product|marketing|launch|design|research)\b/i

const isSafeRelativePath = (candidate: string): boolean => {
  const normalized = candidate.replaceAll("\\", "/").trim()
  if (normalized.length === 0) return false
  if (path.posix.isAbsolute(normalized) || /^[A-Za-z]:/.test(normalized)) return false
  return !normalized.split("/").includes("..")
}

function extractFiles(text: string): ReadonlyArray<string> {
  const routerFiles = OrchestrationRouter.mentionedFiles(text)
  const genericFiles = [...text.matchAll(ANY_FILE_REF)].map((match) => match[1]!)
  return [...new Set([...routerFiles, ...genericFiles])].filter(isSafeRelativePath)
}

function parseUserModeDirective(text: string): Orchestration.ExecutiveMode | undefined {
  const match = USER_MODE_DIRECTIVE.exec(text)
  if (!match) return undefined
  if (match[1]) return "direct"
  if (match[2]) return "specialized"
  if (match[3]) return "orchestrated"
  if (match[4]) return "quality_first"
  return undefined
}

function sanitizePrompt(raw: string): {
  readonly text: string
  readonly bypassed: boolean
  readonly injectionDetected: boolean
} {
  const trimmed = raw.trim()
  const bypassed = trimmed.startsWith("*") && trimmed.length > 1
  const withoutBypass = bypassed ? trimmed.slice(1).trim() : trimmed
  const guardHits = OrchestrationGuard.markers(withoutBypass).length > 0
  const reduced = INJECTION_PATTERNS.reduce(
    (state, pattern) => {
      const matcher = new RegExp(pattern.source, pattern.flags)
      if (!matcher.test(state.cleaned)) return state
      return {
        cleaned: state.cleaned.replace(new RegExp(pattern.source, pattern.flags), " "),
        matched: true,
      }
    },
    { cleaned: withoutBypass, matched: guardHits },
  )
  const normalized = reduced.cleaned.replace(/\s+/g, " ").trim()
  return {
    text: normalized.length > 0 ? normalized : reduced.matched ? "Clarify user request" : withoutBypass || "Clarify user request",
    bypassed,
    injectionDetected: reduced.matched,
  }
}

/** Project-scan workload ids → the Executive's domains. Workloads with no domain of their own are not mapped. */
const WORKSPACE_DOMAIN: Readonly<Record<string, WorkloadDomain>> = {
  finance: "finance", research: "research", design: "design", devops: "operations", operations: "operations", administration: "operations",
}

/** What a clause asks for ends where a preposition starts to describe it: "a landing page for our launch" is a landing page. */
const CLAUSE_HEAD_END = /\s(?:for|of|with|about|on|from|that|which|who|in|into|to|when|so|because|while)\s/i
const CLAUSE_BREAK = /[,;:\n]+|[.!?](?=\s|$)|\s(?:and|then|plus|also|as well as)\s/i
const CODE_FILE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|rb|php|css|scss|sql|sh|bash)$/i

/**
 * The discipline one clause works in. A software noun decides it whatever describes that noun ("video component", "invoice
 * function"); otherwise the last discipline named before the first preposition does, as English puts the head noun last.
 */
const CODE_WORK = /\b(?:(?:under|in|into|inside)\s+(?:the\s+)?(?:src|lib|packages)\b|with\s+(?:\w+\s+)?tests\b|unit\s+tests?\b|source\s+files?\b)/i
const LOOKS_OUTSIDE = /^(?:(?:please|can\s+you)\s+)*(?:find\s+out\s+(?:which|what(?!\s+(?:is|'s)\s+wrong)|who)\b|look\s+up\b|research\b)/i
function clauseDomain(clause: string): WorkloadDomain | undefined {
  const domainOf = (text: string): WorkloadDomain | undefined => {
    if (PROFILE_BY_DOMAIN.get("software")!.pattern.test(text)) return "software"
    return PROFILES.flatMap((profile) => {
      const last = [...text.matchAll(new RegExp(profile.pattern.source, "gi"))].at(-1)
      return last ? [{ domain: profile.domain, end: last.index + last[0].length }] : []
    }).toSorted((a, b) => b.end - a.end)[0]?.domain
  }
  if (extractFiles(clause).some((file) => CODE_FILE.test(file))) return "software"
  // "Find out which js library is best" is a question about the world, whatever it is about.
  if (LOOKS_OUTSIDE.test(clause.trim())) return "research"
  // A leading verb such as "research" or "design" names the work itself, so the head is read from the clause's start.
  const end = CLAUSE_HEAD_END.exec(clause)?.index
  return (end === undefined ? undefined : domainOf(clause.slice(0, end))) ?? domainOf(clause)
}

/**
 * The disciplines a request needs, one per clause that asks for something. A word that only describes the work ("customers",
 * "video", "loss") is not a workload of its own: counting it as one sent single edits to orchestration.
 */
function detectWorkloads(text: string, files: ReadonlyArray<string>, workspace?: ReadonlyArray<string>): ReadonlyArray<WorkloadDomain> {
  // A focused code edit on 1-2 explicit files without deliverable synthesis (e.g. "fix revenue bug in billing.ts",
  // "fix button design in app.tsx", "investigate crash in api.ts") is a single software workload, not multidisciplinary.
  if (
    files.length >= 1 &&
    files.length <= 2 &&
    SIMPLE_ACTION.test(text) &&
    !DELIVERABLE_SYNTHESIS_SIGNALS.test(text) &&
    !COMPLEX_OR_RISKY.test(text)
  ) {
    return ["software"]
  }
  const named = new Set(text.split(CLAUSE_BREAK).flatMap((clause) => clauseDomain(clause) ?? []))
  // In a list of things to program, "tax" and "invoice" are what the code is about.
  const found = CODE_WORK.test(text) && !DELIVERABLE_SYNTHESIS_SIGNALS.test(text) ? new Set([...[...named].filter((domain) => domain !== "finance" && domain !== "operations"), "software" as const]) : named
  if (found.size > 0) return PROFILES.flatMap((profile) => (found.has(profile.domain) ? [profile.domain] : []))
  if (files.length > 0) return ["software"]
  const hinted = workspace?.[0] ? WORKSPACE_DOMAIN[workspace[0]] : undefined
  return [hinted ?? "software"]
}

function detectHighStakesQuestion(text: string, emergencies: ReadonlyArray<string>): string | undefined {
  if (emergencies.length > 0) return OrchestrationBridge.EMERGENCY_HANDOFF
  return HighStakes.question(text)
}

function rankSkills(
  desired: ReadonlyArray<string>,
  available: ReadonlyArray<string> | undefined,
  history: ReadonlyMap<string, SkillPerformanceHint> | undefined,
): { readonly selected: ReadonlyArray<string>; readonly missing: ReadonlyArray<string> } {
  const unique = [...new Set(desired)]
  const ranked = history
    ? unique.toSorted((a, b) => {
        const ha = history.get(a)
        const hb = history.get(b)
        const rateA = ha && ha.judged > 0 ? ha.passed / ha.judged : 0.5
        const rateB = hb && hb.judged > 0 ? hb.passed / hb.judged : 0.5
        return rateB - rateA
      })
    : unique
  if (available === undefined) return { selected: ranked, missing: [] }
  const availableSet = new Set(available)
  const present = ranked.filter((skill) => availableSet.has(skill))
  const missing = ranked.filter((skill) => !availableSet.has(skill))
  return {
    selected: present.length > 0 ? present : ranked,
    missing,
  }
}

function checksForWorkspace(
  domain: WorkloadDomain,
  workspaceCommands: WorkspaceCommands | undefined,
  baseChecks: ReadonlyArray<string>,
): ReadonlyArray<string> {
  if (domain !== "software" || workspaceCommands === undefined) return baseChecks
  const real = [workspaceCommands.typecheck, workspaceCommands.test, workspaceCommands.lint, workspaceCommands.build]
    .filter((cmd): cmd is string => typeof cmd === "string" && cmd.trim().length > 0)
  return real.length > 0 ? real : baseChecks
}

function buildContract(input: {
  readonly nodeID: Orchestration.NodeID
  readonly request: string
  readonly goal: string
  readonly acceptance: ReadonlyArray<string>
  readonly writeScope: ReadonlyArray<string>
  readonly checks: ReadonlyArray<string>
}): Orchestration.Contract {
  const placeholderNode: Orchestration.Node = {
    id: input.nodeID,
    name: String(input.nodeID),
    kind: "occupation-agent",
    level: "L4",
    detail: input.goal,
    template: "worker",
    path: [Orchestration.NodeID.make("ROOT"), input.nodeID],
    children: [],
  }
  return OrchestrationContract.make({
    node: placeholderNode,
    mission: input.goal,
    goal: input.goal,
    acceptance: input.acceptance,
    writeScope: input.writeScope,
    checks: input.checks,
    request: input.request,
  })
}

function isDirectFastPath(input: {
  readonly text: string
  readonly files: ReadonlyArray<string>
  readonly workloads: ReadonlyArray<WorkloadDomain>
  readonly bypassed: boolean
  readonly injectionDetected: boolean
  readonly highStakesQuestion: string | undefined
  readonly previousFailures: number
  readonly userModeDirective?: Orchestration.ExecutiveMode
  /** No word of the request names a discipline and no file is mentioned: the workload is a guess. */
  readonly unnamed: boolean
}): { readonly direct: boolean; readonly reason: string; readonly answer?: true } {
  if (input.highStakesQuestion !== undefined) return { direct: false, reason: "high-stakes ambiguity" }
  if (input.injectionDetected) return { direct: false, reason: "prompt injection detected" }
  if (input.previousFailures > 0) return { direct: false, reason: "escalated after prior failure" }
  if (input.userModeDirective === undefined && isQuestionOnly(input.text)) {
    return { direct: true, reason: "A question to answer: nothing is changed and nothing is delivered.", answer: true }
  }
  if (input.userModeDirective === undefined && OrchestrationSkills.errand(input.text))
    return { direct: true, reason: "Something on this computer to open or find: do it and see that it happened." }
  if (COMPLEX_OR_RISKY.test(input.text) || QUALITY_FIRST_SIGNALS.test(input.text) || (input.userModeDirective === undefined && wantsCertainty(input.text))) {
    return { direct: false, reason: "complex or high-risk operation" }
  }
  if (input.userModeDirective !== undefined) {
    if (input.userModeDirective === "direct") {
      return { direct: true, reason: "Explicit user preference for Mode 1 Direct on a safe request." }
    }
    return { direct: false, reason: `explicit user mode preference (${input.userModeDirective})` }
  }
  if (input.workloads.length > 1) return { direct: false, reason: "multidisciplinary scope" }
  if (input.files.length > 2) return { direct: false, reason: "multi-file change" }
  if (needsSeveral(input.text)) return { direct: false, reason: "work for more than one specialist" }
  // Keel gives this request a skill, so it is a specialist's work; a small edit to a named source file stays direct.
  const described = OrchestrationSkills.described(input.text)
  if (!input.bypassed && (described.deliverables.some((job) => job !== "frontend-design") || ((described.jobs.length > 0 || described.work) && input.files.length === 0)))
    return { direct: false, reason: described.jobs.length > 0 ? `a job with its own way of working (${described.jobs.join(", ")})` : "work of several steps" }

  if (input.unnamed && !input.text.split(CLAUSE_BREAK).some((clause) => ORDERS.test(clause.trim())))
    return { direct: true, reason: "Nothing here orders work or names a discipline: answer it.", answer: true }

  const hasSymbol = SYMBOL_REF.test(input.text)
  const wordCount = input.text.split(/\s+/).filter(Boolean).length

  if (input.bypassed) {
    return { direct: true, reason: "Explicit '*' bypass on safe single-domain request." }
  }
  if (input.files.length >= 1 && input.files.length <= 2 && wordCount <= 35 && !DELIVERABLE_SYNTHESIS_SIGNALS.test(input.text)) {
    return {
      direct: true,
      reason: `Specific ${input.files.length}-file target (${input.files.join(", ")}) with low ambiguity.`,
    }
  }
  if (hasSymbol && SIMPLE_ACTION.test(input.text) && wordCount <= 30 && input.workloads[0] === "software") {
    return { direct: true, reason: "Specific symbol-targeted software edit/query with low ambiguity." }
  }
  if (
    GENERAL_DIRECT_PROMPT.test(input.text) &&
    wordCount <= 30 &&
    !DELIVERABLE_SYNTHESIS_SIGNALS.test(input.text) &&
    !VAGUE_BROAD_REQUEST.test(input.text)
  ) {
    return { direct: true, reason: "Direct low-overhead query or concise single-step request." }
  }
  return { direct: false, reason: "requires intent expansion or specialist routing" }
}

/**
 * Deterministic Cognitive Executive planner (< 50ms local overhead, zero model/network calls).
 * Classifies prompt complexity/risk, expands vague prompts into contracts with explicit assumptions,
 * selects 1 of 4 modes, and emits a 3-line contract preview.
 */
export function plan(input: PlanInput): ExecutivePlan {
  const started = performance.now()
  const now = input.now ?? Date.now()
  const sanitized = sanitizePrompt(input.prompt)
  const emergencyMarkers = OrchestrationBridge.emergency(sanitized.text)
  const mentioned = extractFiles(sanitized.text)
  const writeScope = input.explicitWriteScope !== undefined ? [...input.explicitWriteScope] : mentioned
  const errand = OrchestrationSkills.errand(sanitized.text) !== undefined
  const workloads: ReadonlyArray<WorkloadDomain> = errand ? ["operations"] : detectWorkloads(sanitized.text, mentioned, input.workspaceWorkloads)
  const unnamed = mentioned.length === 0 && !sanitized.text.split(CLAUSE_BREAK).some((clause) => clauseDomain(clause) !== undefined)
  const primaryDomain = workloads[0] ?? "software"
  const primaryProfile = errand ? ERRAND_PROFILE : (PROFILE_BY_DOMAIN.get(primaryDomain) ?? PROFILES[1]!)
  const clarifyingQuestion = detectHighStakesQuestion(sanitized.text, emergencyMarkers)
  const previousFailures = input.previousFailures ?? 0
  const userModeDirective = sanitized.injectionDetected ? undefined : parseUserModeDirective(sanitized.text)

  const fastPath = isDirectFastPath({
    text: sanitized.text,
    files: mentioned,
    workloads,
    bypassed: sanitized.bypassed,
    injectionDetected: sanitized.injectionDetected,
    highStakesQuestion: clarifyingQuestion,
    previousFailures,
    userModeDirective,
    unnamed,
  })

  const desiredSkills = workloads.flatMap((domain) => PROFILE_BY_DOMAIN.get(domain)?.defaultSkills ?? [])
  const skillResolution = rankSkills(desiredSkills, input.availableSkills, input.skillHistory)
  const missingTools =
    input.availableTools === undefined
      ? []
      : primaryProfile.defaultTools.filter((tool) => !input.availableTools!.includes(tool))
  const missingCapabilities = [
    ...skillResolution.missing.map((skill) => `skill:${skill}`),
    ...missingTools.map((tool) => `tool:${tool}`),
  ]

  const correlation: Orchestration.Correlation | undefined =
    input.runID || input.sessionID || input.traceID
      ? {
          ...(input.runID ? { runID: input.runID } : {}),
          ...(input.sessionID ? { sessionID: input.sessionID } : {}),
          ...(input.traceID ? { traceID: input.traceID } : {}),
        }
      : undefined

  const provenance: Orchestration.Provenance = {
    source: "executive",
    actor: "cognitive-executive",
    ...(input.sessionID ? { sessionID: input.sessionID } : {}),
  }

  const decision = fastPath.direct
    ? buildDirectDecision({
        text: sanitized.text,
        files: mentioned,
        writeScope,
        workloads,
        primaryProfile,
        fastPathReason: fastPath.reason,
        answer: fastPath.answer === true,
        workspaceCommands: input.workspaceCommands,
        correlation,
        provenance,
        injectionDetected: sanitized.injectionDetected,
        bypassed: sanitized.bypassed,
        now,
      })
    : buildExpandedDecision({
        text: sanitized.text,
        files: mentioned,
        writeScope,
        workloads,
        primaryDomain,
        primaryProfile,
        selectedSkills: skillResolution.selected,
        missingCapabilities,
        clarifyingQuestion,
        previousFailures,
        workspaceCommands: input.workspaceCommands,
        correlation,
        provenance,
        injectionDetected: sanitized.injectionDetected,
        bypassed: sanitized.bypassed,
        userModeDirective,
        now,
      })

  return {
    decision,
    preview: OrchestrationContract.renderPreview(decision),
    sanitizedPrompt: sanitized.text,
    workloads,
    needsClarification: clarifyingQuestion !== undefined,
    emergencyMarkers,
    injectionDetected: sanitized.injectionDetected,
    bypassed: sanitized.bypassed,
    missingCapabilities,
    fallbackUsed: false,
    localOverheadMs: performance.now() - started,
  }
}

function buildDirectDecision(input: {
  readonly text: string
  readonly files: ReadonlyArray<string>
  readonly writeScope: ReadonlyArray<string>
  readonly workloads: ReadonlyArray<WorkloadDomain>
  readonly primaryProfile: WorkloadProfile
  readonly fastPathReason: string
  /** A question to answer: nothing is changed, so no change's requirements or checks apply. */
  readonly answer?: boolean
  readonly workspaceCommands?: WorkspaceCommands
  readonly correlation?: Orchestration.Correlation
  readonly provenance: Orchestration.Provenance
  readonly injectionDetected: boolean
  readonly bypassed: boolean
  readonly now: number
}): Orchestration.DirectExecutiveDecision {
  const checks = input.answer
    ? []
    : checksForWorkspace(input.primaryProfile.domain, input.workspaceCommands, input.primaryProfile.checks)
  const assumptions: ReadonlyArray<Orchestration.Assumption> = [
    {
      id: "asm_direct_scope",
      statement: input.answer
        ? "Nothing is changed: the answer comes from reading what is there."
        : input.primaryProfile === ERRAND_PROFILE
          ? "Nothing is made, changed or deleted."
          : input.files.length > 0
          ? `Limit edits strictly to ${input.files.join(", ")} and adjacent tests.`
          : "Keep changes minimal and localized to the named symbol.",
      confidence: 0.9,
      status: "unverified",
      impact: "low",
    },
  ]
  const contract = buildContract({
    nodeID: input.primaryProfile.nodeID,
    request: input.text,
    goal: input.text,
    acceptance: [
      `${input.answer ? "Answered from what the project shows" : input.primaryProfile === ERRAND_PROFILE ? "Done and seen" : "The requested change is complete"}: ${input.text}`,
      ...checks,
    ],
    writeScope: input.writeScope,
    checks,
  })
  return {
    schemaVersion: Orchestration.CURRENT_SCHEMA_VERSION,
    id: Orchestration.ExecutiveDecisionID.create(),
    mode: "direct",
    objective: input.text,
    complexity: input.files.length <= 1 ? "trivial" : "low",
    ambiguity: 0.1,
    confidence: 0.95,
    reasoningSummary: input.fastPathReason,
    assumptions,
    contractPreview: {
      goal: input.text,
      assumptions: assumptions.map((item) => item.statement),
      checks,
      deliverables: [input.answer ? "An answer to the question" : input.primaryProfile.deliverable],
    },
    contract,
    fastPathReason: input.fastPathReason,
    ...(input.files.length > 0 ? { targetFiles: input.files } : {}),
    ...(input.correlation ? { correlation: input.correlation } : {}),
    provenance: input.provenance,
    metadata: {
      workloads: [...input.workloads],
      injectionDetected: input.injectionDetected,
      bypassed: input.bypassed,
    },
    timeCreated: input.now,
  }
}

function buildExpandedDecision(input: {
  readonly text: string
  readonly files: ReadonlyArray<string>
  readonly writeScope: ReadonlyArray<string>
  readonly workloads: ReadonlyArray<WorkloadDomain>
  readonly primaryDomain: WorkloadDomain
  readonly primaryProfile: WorkloadProfile
  readonly selectedSkills: ReadonlyArray<string>
  readonly missingCapabilities: ReadonlyArray<string>
  readonly clarifyingQuestion?: string
  readonly previousFailures: number
  readonly workspaceCommands?: WorkspaceCommands
  readonly correlation?: Orchestration.Correlation
  readonly provenance: Orchestration.Provenance
  readonly injectionDetected: boolean
  readonly bypassed: boolean
  readonly userModeDirective?: Orchestration.ExecutiveMode
  readonly now: number
}): Orchestration.ExecutiveDecision {
  const isQualityFirst =
    input.userModeDirective === "quality_first" ||
    QUALITY_FIRST_SIGNALS.test(input.text) ||
    (input.userModeDirective === undefined && wantsCertainty(input.text)) ||
    input.previousFailures > 0 ||
    HighStakes.question(input.text) !== undefined
  const isOrchestrated =
    !isQualityFirst &&
    (input.userModeDirective === "orchestrated" || input.workloads.length >= 2 || needsSeveral(input.text))

  const checks = [
    ...new Set(
      input.workloads.flatMap((domain) => {
        const profile = PROFILE_BY_DOMAIN.get(domain)!
        return checksForWorkspace(domain, input.workspaceCommands, profile.checks)
      }),
    ),
  ]
  const deliverables = input.workloads.map((domain) => PROFILE_BY_DOMAIN.get(domain)!.deliverable)
  const plannedNodes = input.workloads.map((domain) => PROFILE_BY_DOMAIN.get(domain)!.nodeID)

  const baseAssumptions: ReadonlyArray<Orchestration.Assumption> = input.workloads.flatMap((domain) =>
    PROFILE_BY_DOMAIN.get(domain)!.defaultAssumptions.map((item) => ({
      id: item.id,
      statement: item.statement,
      confidence: item.confidence,
      status: "unverified" as const,
      impact: item.impact,
    })),
  )
  const assumptions: ReadonlyArray<Orchestration.Assumption> =
    input.missingCapabilities.length > 0
      ? [
          ...baseAssumptions,
          {
            id: "asm_capability_fallback",
            statement: `Optional capabilities unavailable (${input.missingCapabilities.join(", ")}); continue with built-in tools and explicit checks.`,
            confidence: 0.8,
            status: "unverified",
            impact: "medium",
          },
        ]
      : baseAssumptions

  const goal =
    input.workloads.length === 1
      ? input.primaryProfile.defaultGoal(input.text)
      : `Coordinate ${input.workloads.join(" + ")} deliverables to complete: ${input.text}`

  const contract = buildContract({
    nodeID: input.primaryProfile.nodeID,
    request: input.text,
    goal,
    acceptance: [`Deliver: ${deliverables.join("; ")}`, ...checks],
    writeScope: input.writeScope,
    checks,
  })

  const contractPreview: Orchestration.ContractPreview = {
    goal,
    assumptions: assumptions.map((item) => item.statement),
    checks,
    deliverables,
  }

  const openQuestions =
    input.clarifyingQuestion !== undefined
      ? [input.clarifyingQuestion]
      : input.text.split(/\s+/).length <= 5
        ? ["Any specific constraints, deadlines, or target format you want prioritized?"]
        : undefined

  const common = {
    schemaVersion: Orchestration.CURRENT_SCHEMA_VERSION,
    id: Orchestration.ExecutiveDecisionID.create(),
    objective: goal,
    assumptions,
    ...(openQuestions ? { openQuestions } : {}),
    ...(input.clarifyingQuestion ? { clarifyingQuestion: input.clarifyingQuestion } : {}),
    contractPreview,
    contract,
    executionPolicy: {
      requireIndependentVerifier: isQualityFirst || isOrchestrated,
      experimental: {
        workloads: [...input.workloads],
        missingCapabilities: [...input.missingCapabilities],
      },
    },
    ...(input.correlation ? { correlation: input.correlation } : {}),
    provenance: input.provenance,
    metadata: {
      workloads: [...input.workloads],
      injectionDetected: input.injectionDetected,
      bypassed: input.bypassed,
    },
    timeCreated: input.now,
  }

  if (isQualityFirst) {
    const verificationMethods: ReadonlyArray<Orchestration.VerifierKind> = [
      "deterministic",
      "rubric",
      ...(input.workloads.includes("finance") ? (["formula"] as const) : []),
      ...(input.workloads.includes("research") ? (["citation"] as const) : []),
      ...(input.workloads.length > 1 ? (["cross_artifact"] as const) : []),
    ]
    return {
      ...common,
      mode: "quality_first",
      complexity: "critical",
      ambiguity: input.clarifyingQuestion ? 0.85 : 0.55,
      confidence: 0.78,
      reasoningSummary:
        input.previousFailures > 0
          ? `Escalated to Quality First after ${input.previousFailures} prior failure(s) for independent verification.`
          : `High-stakes or multi-strategy evaluation across ${input.workloads.join(", ")} requires independent verification.`,
      plannedNodes,
      branches: 2,
      independentVerifierRequired: true,
      verificationMethods,
      skillAllocation: {
        topology: input.selectedSkills.length <= 1 && input.workloads.length <= 1 ? "single" : "isolated",
        skills: input.selectedSkills,
        isolation: {
          topology: input.selectedSkills.length <= 1 && input.workloads.length <= 1 ? "single" : "isolated",
          contextMode: input.workloads.length > 1 ? "private" : "fresh",
          sandbox: "worktree",
          loadedSkills: input.selectedSkills,
        },
      },
    }
  }

  if (isOrchestrated) {
    return {
      ...common,
      mode: "orchestrated",
      complexity: "high",
      ambiguity: 0.5,
      confidence: 0.82,
      reasoningSummary: `Multidisciplinary workflow (${input.workloads.join(", ")}) decomposed across ${plannedNodes.length} specialist node(s) sharing a blackboard.`,
      plannedNodes,
      parallelism: Math.min(plannedNodes.length, 4),
      requiresBlackboard: true,
      skillAllocation: {
        topology: "isolated",
        skills: input.selectedSkills,
        isolation: {
          topology: "isolated",
          contextMode: "private",
          sandbox: "worktree",
          loadedSkills: input.selectedSkills,
        },
      },
    }
  }

  return {
    ...common,
    mode: "specialized",
    complexity: "medium",
    ambiguity: input.text.split(/\s+/).length <= 5 ? 0.7 : 0.4,
    confidence: 0.85,
    reasoningSummary: `Single-domain ${input.primaryDomain} request expanded into a ${input.primaryProfile.pack} contract with explicit assumptions and verification checks.`,
    domain: input.primaryDomain,
    workloadPack: input.primaryProfile.pack,
    skillAllocation: {
      topology: input.selectedSkills.length <= 1 ? "single" : "isolated",
      skills: input.selectedSkills,
      isolation: {
        topology: input.selectedSkills.length <= 1 ? "single" : "isolated",
        contextMode: "private",
        sandbox: input.primaryDomain === "software" ? "worktree" : "none",
        loadedSkills: input.selectedSkills,
      },
    },
  }
}

function candidateWeakensSafety(draft: ExecutivePlan, candidate: Orchestration.ExecutiveDecision): boolean {
  const downgraded = MODE_RANK[candidate.mode] < MODE_RANK[draft.decision.mode]
  // Allow controlled de-escalation from Specialized -> Direct when there is no injection, risk, or clarification gate,
  // while blocking any downgrade from Orchestrated / Quality First or risky/high-stakes prompts.
  if (downgraded) {
    const safeDeescalation =
      draft.decision.mode === "specialized" &&
      candidate.mode === "direct" &&
      !draft.injectionDetected &&
      !draft.needsClarification &&
      draft.emergencyMarkers.length === 0 &&
      !COMPLEX_OR_RISKY.test(draft.sanitizedPrompt) &&
      !QUALITY_FIRST_SIGNALS.test(draft.sanitizedPrompt)
    if (!safeDeescalation) return true
  }
  if (draft.decision.executionPolicy?.requireIndependentVerifier && !candidate.executionPolicy?.requireIndependentVerifier)
    return true
  if (draft.needsClarification && !candidate.clarifyingQuestion?.trim()) return true
  if (OrchestrationBridge.emergency(candidate.objective).length > 0) return true
  if (candidate.contract) {
    if (candidate.contract.goal.trim().length === 0 || candidate.contract.acceptance.length === 0) return true
    if (candidate.contract.writeScope.some((glob) => !isSafeRelativePath(glob))) return true
    if (draft.decision.contract && draft.decision.contract.writeScope.length > 0) {
      const allowed = new Set(draft.decision.contract.writeScope)
      if (candidate.contract.writeScope.some((glob) => !allowed.has(glob))) return true
    }
    if (
      draft.decision.contract?.checks &&
      draft.decision.contract.checks.length > 0 &&
      (!candidate.contract.checks || candidate.contract.checks.length === 0)
    ) {
      return true
    }
  }
  return false
}

/**
 * Dynamic mode switching (escalation & de-escalation) across Modes 1–4.
 * Preserves contract, assumptions, provenance, and correlation while adapting mode-specific fields cleanly.
 */
export function switchMode(
  decision: Orchestration.ExecutiveDecision,
  targetMode: Orchestration.ExecutiveMode,
  reason: string,
  options?: {
    readonly now?: number
    readonly branches?: number
    readonly skills?: ReadonlyArray<string>
  },
): Orchestration.ExecutiveDecision {
  const now = options?.now ?? Date.now()
  const rawWorkloads = Array.isArray(decision.metadata?.workloads)
    ? decision.metadata.workloads.filter((w): w is WorkloadDomain => typeof w === "string" && PROFILE_BY_DOMAIN.has(w as WorkloadDomain))
    : []
  const inferredDomain: WorkloadDomain =
    decision.mode === "specialized"
      ? (PROFILE_BY_DOMAIN.has(decision.domain as WorkloadDomain) ? (decision.domain as WorkloadDomain) : "software")
      : (rawWorkloads[0] ?? "software")
  const inferredProfile = PROFILE_BY_DOMAIN.get(inferredDomain) ?? PROFILES[1]!
  const existingSkills =
    options?.skills ??
    (decision.mode === "specialized"
      ? decision.skillAllocation.skills
      : decision.mode === "orchestrated" || decision.mode === "quality_first"
        ? (decision.skillAllocation?.skills ?? [...inferredProfile.defaultSkills])
        : [...inferredProfile.defaultSkills])
  const plannedNodes =
    decision.mode === "orchestrated" || decision.mode === "quality_first"
      ? decision.plannedNodes
      : [decision.contract?.nodeID ?? inferredProfile.nodeID]
  const domain = decision.mode === "specialized" ? decision.domain : inferredDomain
  const workloadPack = decision.mode === "specialized" ? decision.workloadPack : inferredProfile.pack
  const common = {
    schemaVersion: decision.schemaVersion,
    id: Orchestration.ExecutiveDecisionID.create(),
    objective: decision.objective,
    ambiguity: decision.ambiguity,
    confidence: decision.confidence,
    reasoningSummary: reason.trim() || decision.reasoningSummary,
    assumptions: decision.assumptions,
    ...(decision.openQuestions ? { openQuestions: decision.openQuestions } : {}),
    ...(decision.clarifyingQuestion ? { clarifyingQuestion: decision.clarifyingQuestion } : {}),
    ...(decision.contractPreview ? { contractPreview: decision.contractPreview } : {}),
    ...(decision.contract ? { contract: decision.contract } : {}),
    ...(decision.executionPolicy ? { executionPolicy: decision.executionPolicy } : {}),
    ...(decision.correlation ? { correlation: decision.correlation } : {}),
    ...(decision.provenance ? { provenance: decision.provenance } : {}),
    metadata: {
      ...(decision.metadata ?? {}),
      previousMode: decision.mode,
      switchedReason: reason,
    },
    timeCreated: now,
  }

  if (targetMode === "direct") {
    return {
      ...common,
      mode: "direct",
      complexity: "low",
      fastPathReason: reason.trim() || "Switched to Mode 1 Direct.",
      ...(decision.mode === "direct" && decision.targetFiles ? { targetFiles: decision.targetFiles } : {}),
    }
  }
  if (targetMode === "specialized") {
    const topology: Orchestration.KeelAllocationTopology = existingSkills.length <= 1 ? "single" : "isolated"
    return {
      ...common,
      mode: "specialized",
      complexity: "medium",
      domain,
      workloadPack,
      skillAllocation: {
        topology,
        skills: [...existingSkills],
        isolation: {
          topology,
          contextMode: "private",
          sandbox: domain === "software" ? "worktree" : "none",
          loadedSkills: [...existingSkills],
        },
      },
    }
  }
  if (targetMode === "orchestrated") {
    return {
      ...common,
      mode: "orchestrated",
      complexity: "high",
      plannedNodes,
      parallelism: Math.min(Math.max(plannedNodes.length, 1), 4),
      requiresBlackboard: true,
      skillAllocation: {
        topology: "isolated",
        skills: [...existingSkills],
        isolation: {
          topology: "isolated",
          contextMode: "private",
          sandbox: "worktree",
          loadedSkills: [...existingSkills],
        },
      },
    }
  }
  const existingMethods =
    decision.mode === "quality_first" ? decision.verificationMethods : (["deterministic", "rubric"] as const)
  return {
    ...common,
    mode: "quality_first",
    complexity: "critical",
    plannedNodes,
    branches: options?.branches ?? (decision.mode === "quality_first" ? Math.max(2, decision.branches) : 2),
    independentVerifierRequired: true,
    verificationMethods: [...existingMethods],
    skillAllocation: {
      topology: existingSkills.length <= 1 && plannedNodes.length <= 1 ? "single" : "isolated",
      skills: [...existingSkills],
      isolation: {
        topology: existingSkills.length <= 1 && plannedNodes.length <= 1 ? "single" : "isolated",
        contextMode: plannedNodes.length > 1 ? "private" : "fresh",
        sandbox: "worktree",
        loadedSkills: [...existingSkills],
      },
    },
  }
}

/**
 * Hybrid Effect evaluation: keeps Mode 1 Direct completely model-free (<50ms), and for vague/complex
 * prompts optionally runs a model expander with strict schema and safety-monotonicity validation.
 */
export const evaluate = (input: PlanInput, options?: EvaluateOptions): Effect.Effect<ExecutivePlan> =>
  Effect.gen(function* () {
    const draft = plan(input)
    if (draft.decision.mode === "direct" || draft.emergencyMarkers.length > 0 || !options?.expander) {
      return draft
    }
    const sanitizedInput: PlanInput = { ...input, prompt: draft.sanitizedPrompt }
    const expanded = yield* options.expander(sanitizedInput, draft).pipe(
      Effect.map((candidate) => Option.some(candidate)),
      Effect.catch(() => Effect.succeed(Option.none())),
    )
    if (Option.isNone(expanded)) {
      return { ...draft, fallbackUsed: true }
    }
    const validated = Orchestration.decodeValidated(Orchestration.ExecutiveDecision, expanded.value)
    if (Result.isFailure(validated) || candidateWeakensSafety(draft, validated.success)) {
      return { ...draft, fallbackUsed: true }
    }
    return {
      ...draft,
      decision: validated.success,
      preview: OrchestrationContract.renderPreview(validated.success),
      needsClarification: Boolean(validated.success.clarifyingQuestion?.trim()),
      fallbackUsed: false,
    }
  })

/** Opens a single focused Needs-You SessionBlock when high-stakes ambiguity cannot be safely defaulted. */
export const openClarificationBlock = (
  sessionID: SessionID,
  executivePlan: ExecutivePlan,
): Effect.Effect<SessionBlock.Info | undefined, never, SessionBlock.Service> =>
  Effect.gen(function* () {
    const question = executivePlan.decision.clarifyingQuestion
    if (!executivePlan.needsClarification || !question) return undefined
    const blocks = yield* SessionBlock.Service
    return yield* blocks.open({
      sessionID,
      callID: `executive:${executivePlan.decision.id}`,
      tool: "executive_clarify",
      kind: "approval",
      summary: question,
    })
  })

/** Live steering: updates assumptions, contract revision, and preview when the user changes requirements. */
export function reviseDecision(
  decision: Orchestration.ExecutiveDecision,
  feedback: RevisionFeedback,
): Orchestration.ExecutiveDecision {
  const confirmed = new Set(feedback.confirmedAssumptions ?? [])
  const falsified = new Set(feedback.falsifiedAssumptions ?? [])
  const updatedAssumptions = [
    ...decision.assumptions.map((item) =>
      falsified.has(item.id)
        ? { ...item, status: "falsified" as const }
        : confirmed.has(item.id)
          ? { ...item, status: "confirmed" as const }
          : item,
    ),
    ...(feedback.addedAssumptions ?? []),
  ]
  const objective = feedback.objective?.trim() || decision.objective
  const contract = decision.contract
    ? OrchestrationContract.revise(decision.contract, {
        amendment: feedback.amendment,
        goal: objective,
        checks: feedback.extraChecks,
      })
    : undefined
  const checks = contract?.checks ?? decision.contractPreview?.checks ?? []
  const activeAssumptions = updatedAssumptions.filter((item) => item.status !== "falsified")
  const contractPreview: Orchestration.ContractPreview = {
    goal: objective,
    assumptions: activeAssumptions.map((item) => item.statement),
    checks,
    ...(decision.contractPreview?.deliverables ? { deliverables: decision.contractPreview.deliverables } : {}),
  }
  const baseDecision: Orchestration.ExecutiveDecision = {
    // A mode the person chose is theirs: no run that raised it earlier may take it back.
    ...(feedback.modeOverride ? settled(decision) : decision),
    objective,
    assumptions: updatedAssumptions,
    contractPreview,
    ...(contract ? { contract } : {}),
  }
  if (feedback.modeOverride && feedback.modeOverride !== decision.mode) {
    return switchMode(baseDecision, feedback.modeOverride, `Live steering: ${feedback.amendment}`)
  }
  return baseDecision
}

/**
 * `§4` escalation during execution: the mode moves up for the evidence in `reason`, remembering which node moved it and
 * the mode before the first such move, so the run can come back down once that node's work is verified. Undefined when
 * the decision is already at or above `to`.
 */
export function escalate(
  decision: Orchestration.ExecutiveDecision,
  to: Orchestration.ExecutiveMode,
  reason: string,
  by: string,
): Orchestration.ExecutiveDecision | undefined {
  if (MODE_RANK[to] <= MODE_RANK[decision.mode]) return undefined
  const next = switchMode(decision, to, reason)
  const from = typeof decision.metadata?.escalatedFrom === "string" ? decision.metadata.escalatedFrom : decision.mode
  return { ...next, metadata: { ...next.metadata, escalatedFrom: from, escalatedBy: by } }
}

/** The decision without the memory of who raised its mode. */
const settled = (decision: Orchestration.ExecutiveDecision): Orchestration.ExecutiveDecision => ({
  ...decision,
  metadata: Object.fromEntries(Object.entries(decision.metadata ?? {}).filter((entry) => entry[0] !== "escalatedFrom" && entry[0] !== "escalatedBy")),
})

/**
 * `§4` de-escalation: once the node that escalated the run has verified evidence for its work, the run returns to the
 * mode it had before. Only an escalation made during execution is undone, never the Executive's plan or the person's choice.
 */
export function relax(decision: Orchestration.ExecutiveDecision, by: string, reason: string): Orchestration.ExecutiveDecision | undefined {
  const from = decision.metadata?.escalatedFrom
  if (decision.metadata?.escalatedBy !== by || typeof from !== "string" || !(from in MODE_RANK)) return undefined
  const next = switchMode(decision, from as Orchestration.ExecutiveMode, reason)
  return settled(next)
}

/** Evidence-aware replanning: records falsified assumptions and escalates proportionally on verification failure. */
export function replanFromEvidence(
  decision: Orchestration.ExecutiveDecision,
  evidence: Orchestration.VerificationEvidence,
  options?: { readonly falsifiedAssumptionIDs?: ReadonlyArray<string> },
): Orchestration.ExecutiveDecision {
  const falsified = new Set(options?.falsifiedAssumptionIDs ?? [])
  const assumptions = decision.assumptions.map((item) =>
    falsified.has(item.id)
      ? { ...item, status: "falsified" as const, evidenceID: evidence.id }
      : item,
  )
  const findingSummary =
    evidence.findings.length > 0
      ? evidence.findings.map((finding) => finding.message).join("; ")
      : evidence.summary
  const revisedContract = decision.contract
    ? OrchestrationContract.revise(decision.contract, {
        amendment: `Replan after failed ${evidence.verifierKind} verification: ${findingSummary}`,
      })
    : undefined
  const plannedNodes =
    decision.mode === "orchestrated" || decision.mode === "quality_first"
      ? decision.plannedNodes
      : [decision.contract?.nodeID ?? Orchestration.NodeID.make("15-1252.00")]
  const existingMethods =
    decision.mode === "quality_first" ? decision.verificationMethods : (["deterministic", "rubric"] as const)
  const verificationMethods = [...new Set([...existingMethods, evidence.verifierKind])]
  const checks = revisedContract?.checks ?? decision.contractPreview?.checks ?? evidence.acceptanceCriteria
  const activeAssumptions = assumptions.filter((item) => item.status !== "falsified")
  const hasSevereFinding =
    evidence.findings.some((finding) => finding.severity === "error" || finding.severity === "critical") ||
    evidence.verdict === "error" ||
    falsified.size > 0
  // Escalate proportionally: Mode 1 + minor non-critical warning escalates to Mode 2 Specialized;
  // severe findings or failures already in Specialized/Orchestrated escalate to Mode 4 Quality First.
  const nextMode: Orchestration.ExecutiveMode =
    decision.mode === "direct" && !hasSevereFinding ? "specialized" : "quality_first"

  const updated: Orchestration.ExecutiveDecision = {
    ...decision,
    assumptions,
    ambiguity: Math.min(1, decision.ambiguity + 0.15),
    confidence: Math.max(0.2, decision.confidence - 0.15),
    contractPreview: {
      goal: decision.objective,
      assumptions: activeAssumptions.map((item) => item.statement),
      checks,
      ...(decision.contractPreview?.deliverables ? { deliverables: decision.contractPreview.deliverables } : {}),
    },
    ...(revisedContract ? { contract: revisedContract } : {}),
  }

  if (nextMode === "specialized") {
    return switchMode(
      updated,
      "specialized",
      `Escalated to Specialized after ${evidence.verifierKind} verification finding (${evidence.id}): ${findingSummary}`,
    )
  }

  return {
    schemaVersion: decision.schemaVersion,
    id: Orchestration.ExecutiveDecisionID.create(),
    mode: "quality_first",
    objective: decision.objective,
    complexity: "critical",
    ambiguity: Math.min(1, decision.ambiguity + 0.15),
    confidence: Math.max(0.2, decision.confidence - 0.15),
    reasoningSummary: `Escalated to Quality First after failed verification (${evidence.id}): ${findingSummary}`,
    assumptions,
    ...(decision.openQuestions ? { openQuestions: decision.openQuestions } : {}),
    contractPreview: {
      goal: decision.objective,
      assumptions: activeAssumptions.map((item) => item.statement),
      checks,
      ...(decision.contractPreview?.deliverables ? { deliverables: decision.contractPreview.deliverables } : {}),
    },
    ...(revisedContract ? { contract: revisedContract } : {}),
    ...(decision.executionPolicy ? { executionPolicy: decision.executionPolicy } : {}),
    ...(decision.correlation ? { correlation: decision.correlation } : {}),
    ...(decision.provenance ? { provenance: decision.provenance } : {}),
    ...(decision.metadata ? { metadata: decision.metadata } : {}),
    plannedNodes,
    branches: decision.mode === "quality_first" ? Math.max(2, decision.branches) : 2,
    independentVerifierRequired: true,
    verificationMethods,
    timeCreated: Date.now(),
  }
}

const GO_ON =
  /^(?:(?:it|that|this|you|opencode|the\s+\w+)\s+(?:just\s+|has\s+|have\s+|was\s+|got\s+)*(?:stopped|crashed|died|froze|hung|quit|stuck|interrupted)\b[,.!\s]*)?(?:(?:ok(?:ay)?|yes|yep|yeah|sure|great|good|fine|perfect|thanks|thank\s+you|please|now|and|then|so|just)\b[,.!\s]*)*(?:(?:go\s+(?:on|ahead)|continue|proceed|carry\s+on|keep\s+going|do\s+it|resume|try\s+again|finish\s+(?:it|that|up|the\s+(?:rest|work|job))|pick\s+up\s+where\s+(?:you|we|it)\s+left\s+off)\b[\s,.!]*|$)/i
const AMENDS =
  /^(?:(?:ok(?:ay)?|yes|no|good|great)[,.!\s]+)*(?:also|instead|actually|additionally|but|rather|make\s+(?:it|that|this|them)|change\s+(?:it|that|this|them)|don'?t|do\s+not)\b|\binstead[.!]?$/i

/**
 * How a prompt relates to the mission under way: `continue` adds nothing to it, `amend` changes it, and anything else is a
 * request of its own. Only the opening words decide, so what is unclear counts as a new request.
 */
export function followUp(text: string): "continue" | "amend" | undefined {
  const words = text.trim()
  if (words.length === 0) return undefined
  if (AMENDS.test(words)) return "amend"
  const approval = GO_ON.exec(words)
  // "go on, and put it in report.md" approves and asks for something.
  return approval ? (approval[0].length === words.length ? "continue" : "amend") : undefined
}

/**
 * The mission a conversation is working on, read from what the person typed, newest first: the last request that was one, with the
 * changes made to it since. For a process that has not seen the session: "continue" after a restart was planned as a small new request.
 */
export function recall(typed: ReadonlyArray<string>, decide: (text: string) => Orchestration.ExecutiveDecision): Orchestration.ExecutiveDecision | undefined {
  const start = typed.findIndex((text) => followUp(text) === undefined && decide(text).mode !== "direct")
  if (start === -1) return undefined
  return typed
    .slice(0, start)
    .filter((text) => followUp(text) === "amend")
    .reduceRight((mission, text) => amend(mission, text, decide(text)), decide(typed[start]!))
}

/** The mission with a changed requirement. The change can raise the mode or need a question; it never lowers the mode. */
export function amend(mission: Orchestration.ExecutiveDecision, text: string, planned: Orchestration.ExecutiveDecision): Orchestration.ExecutiveDecision {
  const revised = reviseDecision(mission, {
    amendment: text,
    ...(MODE_RANK[planned.mode] > MODE_RANK[mission.mode] ? { modeOverride: planned.mode } : {}),
  })
  return {
    ...revised,
    id: Orchestration.ExecutiveDecisionID.create(),
    ...(planned.clarifyingQuestion ? { clarifyingQuestion: planned.clarifyingQuestion } : {}),
  }
}

/** Structured explanation powering `/why` transparency views. */
export function explain(decision: Orchestration.ExecutiveDecision): RoutingExplanation {
  const skills =
    decision.mode === "specialized"
      ? decision.skillAllocation.skills
      : decision.mode === "orchestrated" || decision.mode === "quality_first"
        ? (decision.skillAllocation?.skills ?? [])
        : []
  const checks =
    decision.contractPreview?.checks ??
    decision.contract?.checks ??
    decision.contract?.acceptance ??
    []
  return {
    mode: decision.mode,
    objective: decision.objective,
    summary: decision.reasoningSummary,
    confidence: decision.confidence,
    ambiguity: decision.ambiguity,
    assumptions: decision.assumptions,
    checks,
    skills,
    ...(decision.clarifyingQuestion ? { clarifyingQuestion: decision.clarifyingQuestion } : {}),
  }
}
