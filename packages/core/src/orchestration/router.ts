export * as OrchestrationRouter from "./router.js"

import { Orchestration } from "@opencode/schema/orchestration"
import { Schema } from "effect"
import type { OrchestrationRegistry } from "./registry.js"
import type { OrchestrationTasks } from "./tasks.js"

export const MIN_COVERAGE = 0.2
export const FAST_MARGIN = 1.2
export const CONTENDER_RATIO = 0.6
export const MAX_DOMAINS = 3
export const MAX_RESIDUAL_DWAS = 5
export const META_AGENTS: ReadonlySet<string> = new Set(["EXT-C4-15", "EXT-C4-16"])

export interface Candidate {
  readonly id: Orchestration.NodeID
  readonly score: number
  readonly coverage: number
}

export interface Plan {
  readonly route: Orchestration.Route
  /** fast: the worker; residual: EXT-C4-16; hierarchy: up to MAX_DOMAINS L1 or extension-lead domain nodes, best first. */
  readonly targets: ReadonlyArray<Orchestration.NodeID>
  /** residual only: detailed-activity ids with score > 0, best first, at most MAX_RESIDUAL_DWAS. Otherwise empty. */
  readonly dwa: ReadonlyArray<Orchestration.NodeID>
  readonly top: Candidate
}

export interface Router {
  /**
   * `request` is what the person typed: the mission is a model's rewrite of it and may leave out the workers they asked for.
   * `scope` is what the run may write: mostly source files means code work when the mission's words fit no occupation well.
   */
  readonly plan: (mission: string, request?: string, scope?: ReadonlyArray<string>) => Plan
  /** The `limit` specialists that share the most words with the mission, best first; those sharing none are left out (`S7`). */
  readonly shortlist: (mission: string, limit: number) => ReadonlyArray<Candidate>
  /** Domain-pool workers whose `path` contains `leadID`, scored against the mission, best first. */
  readonly rankWithin: (mission: string, leadID: Orchestration.NodeID, limit: number) => ReadonlyArray<Candidate>
  /** Tasks of an occupation that share mission tokens, best first (ties by numeric taskID), else the first `limit`. */
  readonly relevantTasks: (
    occupationID: Orchestration.NodeID,
    mission: string,
    limit: number,
  ) => ReadonlyArray<OrchestrationTasks.Task>
}

export const make = (registry: OrchestrationRegistry.Registry, tasks: OrchestrationTasks.Index): Router => {
  const domainNodes = registry
    .byTemplate("worker")
    .filter(
      (node) => node.kind === "occupation-agent" || (node.kind === "extension-agent" && !META_AGENTS.has(node.id)),
    )
  const dwaNodes = registry.byKind("detailed-activity")

  const domainPool = buildPool(domainNodes, tasks, true)
  const dwaPool = buildPool(dwaNodes, tasks, false)
  const nodeByID = new Map(domainNodes.map((node) => [node.id, node]))

  return {
    shortlist: (mission, limit) =>
      limit <= 0 ? [] : rankPool(mission, domainPool).ranked.filter((item) => item.score > 0).slice(0, limit),

    plan: (mission, request = "", scope = []) => {
      const scored = rankPool(mission, domainPool)
      const several = asksForWorkers(mission) || asksForWorkers(request)
      const coded = scope.filter((item) => CODE_FILE.test(item) || SOURCE_FOLDER.test(item)).length * 2 > scope.length
      const software = coded
        ? scored.ranked.find((item) => item.score > 0 && domainOf(nodeByID, item.id) === SOFTWARE_DOMAIN)
        : softwareCandidate(mission, scored.ranked, nodeByID)
      const best = scored.ranked[0]
      // In a code repository, software work goes to a software occupation instead of the residual synthesizer or a
      // same-sounding clerk ("billing", "invoice"); a genuinely cross-domain mission still walks the hierarchy below.
      if (software && best && (CODE_FILE.test(mission) || best.coverage < MIN_COVERAGE || (domainOf(nodeByID, best.id) !== SOFTWARE_DOMAIN && !crossDomain(scored.ranked, nodeByID) && software.score >= SOFTWARE_SHARE * best.score))) {
        return several
          ? { route: "hierarchy", targets: [Orchestration.NodeID.make(SOFTWARE_DOMAIN)], dwa: [], top: software }
          : { route: "fast", targets: [software.id], dwa: [], top: software }
      }
      const top = scored.ranked[0] ?? { id: registry.root, score: 0, coverage: 0 }
      if (several && top.coverage < MIN_COVERAGE && /\b(?:src|tests?|code|modules?|functions?)\b/i.test(mission))
        return { route: "hierarchy", targets: [Orchestration.NodeID.make(SOFTWARE_DOMAIN)], dwa: [], top }
      if (scored.total === 0 || top.score === 0 || (top.coverage < MIN_COVERAGE && !several)) {
        const dwaScored = rankPool(mission, dwaPool)
        const dwa = dwaScored.ranked
          .filter((item) => item.score > 0)
          .slice(0, MAX_RESIDUAL_DWAS)
          .map((item) => item.id)
        return {
          route: "residual",
          targets: [RESIDUAL_TARGET],
          dwa,
          top,
        }
      }

      const topDomain = domainOf(nodeByID, top.id)
      const other = scored.ranked.find((item) => domainOf(nodeByID, item.id) !== topDomain)
      if (!several && (other === undefined || top.score >= FAST_MARGIN * other.score)) {
        return {
          route: "fast",
          targets: [top.id],
          dwa: [],
          top,
        }
      }

      const threshold = CONTENDER_RATIO * top.score
      const domains = collectDomains(scored.ranked, nodeByID, threshold)
      return {
        route: "hierarchy",
        targets: domains,
        dwa: [],
        top,
      }
    },

    rankWithin: (mission, leadID, limit) => {
      if (limit <= 0) return []
      const scored = rankPool(mission, domainPool)
      return scored.ranked
        .filter((item) => {
          const node = nodeByID.get(item.id)
          return item.score > 0 && node !== undefined && node.path.includes(leadID)
        })
        .slice(0, limit)
    },

    relevantTasks: (occupationID, mission, limit) => {
      if (limit <= 0) return []
      const all = tasks.forOccupation(occupationID)
      if (all.length === 0) return []
      const querySet = new Set(tokens(mission))
      if (querySet.size === 0) return all.slice(0, limit)
      const matched = all
        .map((task) => {
          const taskTokenSet = new Set(tokens(task.text))
          const hits = Array.from(querySet).filter((token) => taskTokenSet.has(token)).length
          return { task, hits }
        })
        .filter((entry) => entry.hits > 0)
        .toSorted((a, b) => {
          if (b.hits !== a.hits) return b.hits - a.hits
          return compareTaskID(a.task.taskID, b.task.taskID)
        })
        .map((entry) => entry.task)
      if (matched.length === 0) return all.slice(0, limit)
      return matched.slice(0, limit)
    },
  }
}

export const SHORTLIST = 5

export const pickSystem =
  "You route a task to the one specialist whose work it is. Judge by what the task needs done, not by words it shares with a title. Reply with JSON only."

/** The one question put to the cheap model: the mission and the shortlist, each with what the specialist does. */
export const pickRequest = (
  mission: string,
  options: ReadonlyArray<{ readonly id: string; readonly name: string; readonly detail: string }>,
  results: ReadonlyMap<string, { readonly passed: number; readonly judged: number }> = new Map(),
) =>
  [
    `Task:\n${mission.slice(0, 2_000)}`,
    "",
    "Specialists:",
    ...options.map((option) => {
      const result = results.get(option.id)
      const record = result && result.judged > 0 ? ` | passed ${result.passed} of ${result.judged} past tasks` : ""
      return `- ${option.id} | ${option.name} | ${option.detail.replace(/\s+/g, " ").slice(0, 200)}${record}`
    }),
    "",
    "A past record counts only between specialists who fit the task equally well.",
    'Choose the one specialist that should do this task. Reply with only {"id": "<one id from the list>", "reason": "<one sentence>"}.',
  ].join("\n")

const Choice = Schema.fromJsonString(Schema.Struct({ id: Schema.String, reason: Schema.String }))

/** The model's choice, or undefined when it did not answer with one id from the shortlist (the word-overlap pick then stands). */
export const parsePick = (text: string, allowed: ReadonlyArray<string>) => {
  const json = /\{[\s\S]*\}/.exec(text)?.[0]
  const choice = json === undefined ? undefined : Schema.decodeUnknownOption(Choice)(json)
  if (choice?._tag !== "Some" || !allowed.includes(choice.value.id)) return undefined
  return { id: choice.value.id, reason: choice.value.reason.trim().slice(0, 300) }
}

const RESIDUAL_TARGET = Orchestration.NodeID.make("EXT-C4-16")

/** Offered for every software mission: its words often match a tester or a designer better than the developer whose work it is. */
export const DEVELOPER = Orchestration.NodeID.make("15-1252.00")

/** The occupation family a coding harness serves first: Computer and Mathematical Occupations. */
export const SOFTWARE_DOMAIN = "15-0000"
const WORKER = "(?:workers?|(?:sub)?agents?|specialists?)"
const START = "(?:use|using|with|assign|assigning|start|spawn|launch|dispatch) (?:(?:up to|exactly|one|two|three|four|several|multiple|\\d+) )*"
const WORKER_REQUEST = new RegExp(
  `\\b${START}parallel ${WORKER}\\b|\\b${START}${WORKER} (?:working )?in parallel\\b|\\b(?:${START}|with an? )(?:\\w+ )?${WORKER} (?:per|(?:for|to) each) (?!(?:cpu |logical )?(?:core|thread|process|cpu)s?\\b)|\\bfan out (?:the|this|these) (?:work|tasks?|mission|job)\\b|\\b(?:use|using|assign|start|spawn|launch|dispatch) (?:(?:up to|exactly) )?(?:two|three|four|several|multiple|many|different|separate|[2-9]|\\d{2,}) (?:sub)?(?:agents|specialists)\\b`,
  "gi",
)
/** Earlier in the same clause: a refusal, or a command whose own workers are meant (`bun test with 4 parallel workers`). */
const NOT_A_REQUEST = /(?:\b(?:not|never|no|without|dont|bun|npm|pnpm|yarn|cargo|go (?:run|test|build)|jest|vitest|pytest|playwright)\b|n't\b)(?:[^.;,\n]|\.(?=\w))*$/i

/** The mission asks for several workers in so many words. Only a lead can start them, so one worker must not get it. */
export const asksForWorkers = (mission: string) =>
  [...mission.matchAll(WORKER_REQUEST)].some((match) => !NOT_A_REQUEST.test(mission.slice(0, match.index)))

/** Words that mark a mission as software work in this repository, after stemming (alias keys count too). */
const SOFTWARE_WORDS: ReadonlySet<string> = new Set([
  "software",
  "program",
  "test",
  "typecheck",
  "compile",
  "build",
  "lint",
  "schema",
  "migration",
  "database",
  "server",
  "web",
  "http",
  "json",
  "sql",
  "cli",
])

/** Nouns that name a software product: a mission that builds one is software work whatever else it says. */
const SOFTWARE_PRODUCTS: ReadonlySet<string> = new Set(["website", "webpage", "webapp", "app", "frontend", "backend", "api", "landing"])

/** How close the best software occupation must come to the overall best to take a software mission. */
export const SOFTWARE_SHARE = 0.4

/**
 * How much of the mission the software occupation must cover to take it on a software signal. A long mission for a
 * document or a game names a command or two ("typst compile", "json") in passing; every live one of those went to a web
 * designer covering 2-5% of it, while real software missions cover 14% and more.
 */
export const SOFTWARE_COVERAGE = MIN_COVERAGE / 2

/** The best-scoring software occupation, when the mission reads as software work; otherwise none. */
function softwareCandidate(
  mission: string,
  ranked: ReadonlyArray<Candidate>,
  nodeByID: ReadonlyMap<Orchestration.NodeID, Orchestration.Node>,
) {
  const named = CODE_FILE.test(mission)
  const words = tokens(mission)
  if (!named && !words.some((token) => SOFTWARE_WORDS.has(token) || SOFTWARE_PRODUCTS.has(token) || token in ALIASES)) return undefined
  const found = ranked.find((item) => item.score > 0 && domainOf(nodeByID, item.id) === SOFTWARE_DOMAIN)
  // A named file counts too: a long mission that mentions its helper script (`verify_report.py`) is still not code work.
  // A mission that names the thing it builds as software ("a website", "an app") is software work however loosely
  // the rest is worded: a short, misspelt website request covered 6% and went to the residual synthesizer.
  return found && (found.coverage >= SOFTWARE_COVERAGE || words.some((token) => SOFTWARE_PRODUCTS.has(token))) ? found : undefined
}

/** Whether a second domain contends closely enough that the mission is cross-domain (the hierarchy rule, unchanged). */
function crossDomain(ranked: ReadonlyArray<Candidate>, nodeByID: ReadonlyMap<Orchestration.NodeID, Orchestration.Node>) {
  const top = ranked[0]
  if (!top || top.coverage < MIN_COVERAGE) return false
  const other = ranked.find((item) => domainOf(nodeByID, item.id) !== domainOf(nodeByID, top.id))
  return other !== undefined && top.score < FAST_MARGIN * other.score
}

const STOPWORDS: ReadonlySet<string> = new Set(
  "the and for with that this from into are was will can all any not but you your our has have its per use using used such may should must each other more than also new via out off one two".split(
    " ",
  ),
)

interface PoolEntry {
  readonly id: Orchestration.NodeID
  readonly weights: ReadonlyMap<string, number>
}

interface Pool {
  readonly entries: ReadonlyArray<PoolEntry>
  readonly df: ReadonlyMap<string, number>
}

/**
 * Everyday software words the O*NET task text never uses ("app", "endpoint", "refactor"), mapped to the words it does use.
 * Only the mission is expanded, never the registry, so scores of non-software missions are unchanged.
 */
const ALIASES: Readonly<Record<string, ReadonlyArray<string>>> = {
  app: ["application", "software"],
  webapp: ["web", "application", "software"],
  code: ["program", "software", "computer"],
  coding: ["program", "software", "computer"],
  codebase: ["program", "software", "computer"],
  endpoint: ["web", "software", "application"],
  api: ["software", "application", "interface"],
  module: ["software", "program"],
  function: ["program", "software"],
  bug: ["error", "software", "program"],
  fix: ["correct", "error", "modify"],
  failing: ["error", "test"],
  refactor: ["modify", "software", "program"],
  typescript: ["program", "software", "computer"],
  javascript: ["program", "software", "computer"],
  python: ["program", "software", "computer"],
  repo: ["software", "program"],
  repository: ["software", "program"],
  frontend: ["web", "interface", "software"],
  backend: ["server", "database", "software"],
  deploy: ["install", "software", "system"],
  docker: ["install", "software", "system"],
  kubernete: ["install", "software", "system"],
  component: ["software", "interface"],
  unit: ["test", "software"],
}

/**
 * A source file named in the mission (`src/pipe.ts`): the work is code whatever the file's words say ("pipe", "flow" once
 * sent a one-line edit to science and construction leads). Its extension is too short to survive tokenizing, so it is
 * recognized here.
 */
export const CODE_FILE = /\b[\w./-]*\w\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|rb|php|cs|cpp|cc|c|h|hpp|swift|scala|sh|sql|vue|svelte)\b/i

const SOURCE_FOLDER = /^(?:\.\/)?(?:src|lib|tests?|packages)\/(?!.*\.\w+$)/i

/** Extracts all distinct source file paths named in a prompt or mission. */
export function mentionedFiles(text: string): ReadonlyArray<string> {
  const matches = text.match(new RegExp(CODE_FILE.source, "gi")) ?? []
  return [...new Set(matches)]
}

/** The mission's tokens plus the registry words its software vocabulary (and any source file it names) stands for. */
export function queryTokens(text: string): ReadonlyArray<string> {
  return [
    ...new Set([
      ...tokens(text).flatMap((token) => [token, ...(ALIASES[token] ?? [])]),
      ...(CODE_FILE.test(text) ? ["program", "software", "computer"] : []),
    ]),
  ]
}

export function tokens(text: string): ReadonlyArray<string> {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token))
    .map(stem)
}

function stem(token: string): string {
  if (token.endsWith("ies") && token.length > 4) return `${token.slice(0, -3)}y`
  if (token.endsWith("s") && !token.endsWith("ss") && token.length > 3) return token.slice(0, -1)
  return token
}

function buildPool(
  nodes: ReadonlyArray<Orchestration.Node>,
  tasks: OrchestrationTasks.Index,
  withTasks: boolean,
): Pool {
  const df = new Map<string, number>()
  const entries = nodes.map((node): PoolEntry => {
    const weights = new Map<string, number>()
    addWeights(weights, tokens(node.name), 3)
    addWeights(weights, tokens(node.detail), 1)
    if (withTasks && node.kind === "occupation-agent") {
      tasks.forOccupation(node.id).forEach((task) => {
        addWeights(weights, tokens(task.text), 1)
      })
    }
    weights.forEach((_, token) => {
      df.set(token, (df.get(token) ?? 0) + 1)
    })
    return { id: node.id, weights }
  })
  return { entries, df }
}

function addWeights(weights: Map<string, number>, list: ReadonlyArray<string>, delta: number): void {
  list.forEach((token) => {
    weights.set(token, (weights.get(token) ?? 0) + delta)
  })
}

function rankPool(mission: string, pool: Pool): { readonly ranked: ReadonlyArray<Candidate>; readonly total: number } {
  const n = pool.entries.length
  const query = Array.from(new Set(queryTokens(mission)))
  const idf = new Map<string, number>(
    query.map((token) => [token, Math.log(1 + n / Math.max(pool.df.get(token) ?? 0, 1))]),
  )
  const total = Array.from(idf.values()).reduce((sum, value) => sum + value, 0)
  const ranked = pool.entries
    .map((entry): Candidate => {
      const score = query.reduce((sum, token) => {
        const w = entry.weights.get(token)
        if (w === undefined) return sum
        return sum + (idf.get(token) ?? 0) * (w / (w + 2))
      }, 0)
      return {
        id: entry.id,
        score,
        coverage: total > 0 ? score / total : 0,
      }
    })
    .toSorted((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      return compareString(a.id, b.id)
    })
  return { ranked, total }
}

function domainOf(
  nodeByID: ReadonlyMap<Orchestration.NodeID, Orchestration.Node>,
  id: Orchestration.NodeID,
): Orchestration.NodeID {
  const node = nodeByID.get(id)
  return node?.path[1] ?? id
}

function collectDomains(
  ranked: ReadonlyArray<Candidate>,
  nodeByID: ReadonlyMap<Orchestration.NodeID, Orchestration.Node>,
  threshold: number,
): ReadonlyArray<Orchestration.NodeID> {
  return ranked.reduce<{ readonly done: boolean; readonly domains: Orchestration.NodeID[] }>(
    (acc, candidate) => {
      if (acc.done) return acc
      if (candidate.score < threshold || acc.domains.length === MAX_DOMAINS) {
        return { done: true, domains: acc.domains }
      }
      const domain = domainOf(nodeByID, candidate.id)
      if (!acc.domains.includes(domain)) {
        acc.domains.push(domain)
      }
      return acc
    },
    { done: false, domains: [] },
  ).domains
}

function compareString(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function compareTaskID(a: string, b: string): number {
  const numA = Number(a)
  const numB = Number(b)
  if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
    return numA - numB
  }
  return compareString(a, b)
}
