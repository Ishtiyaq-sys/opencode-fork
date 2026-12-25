export * as OrchestrationSkills from "./skills.js"

import { Effect } from "effect"
import type { Skill } from "../skill.js"
import { OrchestrationRouter } from "./router.js"

/**
 * Skill binding. A skill belongs to the specialist domain its description reads like, found by asking the router which
 * occupation would take that text; nothing is stored, so a skill added later is bound the next time a node launches.
 * For one task a worker is offered every skill bound to its domain (or to no domain) that is relevant to the task, and never
 * two that cover the same job, because a worker handed two sets of conventions for one job blends them. The number is not
 * capped: the worker sees one line per skill and loads only the ones its work needs.
 */

/** Word overlap above which two skills are the same job. */
export const SIMILAR = 0.5

const words = (skill: Skill.Info) => new Set(OrchestrationRouter.tokens(`${skill.name} ${skill.description ?? ""}`))

/** How alike two skills are, 0 to 1, by the words of their names and descriptions. */
export const similarity = (first: Skill.Info, second: Skill.Info) => {
  const a = words(first)
  const b = words(second)
  const union = new Set([...a, ...b]).size
  return union === 0 ? 0 : [...a].filter((word) => b.has(word)).length / union
}

/** The major-group prefix (`15` for `15-1252.00`) of the specialist a skill's text reads like; undefined for generic skills. */
const domains = new WeakMap<OrchestrationRouter.Router, Map<string, string | undefined>>()

export const domainOf = (router: OrchestrationRouter.Router, skill: Skill.Info) => {
  const cache = domains.get(router) ?? new Map<string, string | undefined>()
  domains.set(router, cache)
  const key = `${skill.id}\n${skill.description ?? ""}`
  if (cache.has(key)) return cache.get(key)
  // A residual match means no occupation fits: the skill is generic and may serve any domain.
  const plan = router.plan(`${skill.name} ${skill.description ?? ""}`)
  const domain = plan.route === "residual" ? undefined : /^(\d{2})-/.exec(plan.targets[0] ?? "")?.[1]
  cache.set(key, domain)
  return domain
}

/** Skills offered to one worker for one task, best first; the order is the precedence when two disagree. */
export const select = (input: {
  readonly task: string
  readonly nodeID: string
  readonly catalog: ReadonlyArray<Skill.Info>
  readonly router: OrchestrationRouter.Router
  /** Skills already allowed (a pack's or a lead's); they are never offered twice. */
  readonly pinned?: ReadonlyArray<string>
  /** Verified pass rate, 0 to 1, that breaks a tie between equally fitting skills (`2.0A`). */
  readonly evidence?: (id: string) => number
}): ReadonlyArray<Skill.Info> => {
  const here = /^(\d{2})-/.exec(input.nodeID)?.[1]
  const pinned = input.pinned ?? []
  return search({
    ...input,
    // A pinned skill still counts when words are weighed; one of another domain is never offered.
    pinned: [...pinned, ...input.catalog.flatMap((skill) => {
      const domain = domainOf(input.router, skill)
      return domain !== undefined && domain !== here ? [skill.id] : []
    })],
  })
}

/** Words of asking, not of the work: "what does this repo do" was given a code review skill for "what", "does" and "repo". */
const ASKING = /\b(?:what|which|how|why|when|where|who|does|tell|going|make|need|want|please|help)\b/gi

/** Fewest documents assumed when weighing words: a handful of skills says nothing about which words are rare. */
const MIN_CATALOG = 100
/** A pick needs this score and share of the request's meaning, or the strong score and a smaller share (a long request dilutes it). */
const SCORE = 5
const COVERAGE = 0.4
const STRONG = 15
/**
 * The ordinary words of a long brief add up to any score, so a strong one also needs a share of the request's meaning (measured on
 * live briefs: chance reaches 0.11, right picks start at 0.21) or most of what the skill says of itself (chance reaches 0.25).
 */
const STRONG_COVERAGE = 0.15
const OWN = 0.5

/**
 * Skills for a task, best first: BM25 over the whole catalog, on the person's own words. Counting
 * shared words let a long description win by chance ("fix" expands to registry words like "error" and "modify", and a one-line
 * code fix was given `google-workspace`). Constants measured over a 184-skill catalog, then on 24 requests kept aside: right picks
 * 14 to 20, wrong 6 to 1. No confident match means no skill.
 */
export const search = (input: {
  readonly task: string
  readonly catalog: ReadonlyArray<Skill.Info>
  readonly pinned?: ReadonlyArray<string>
  readonly evidence?: (id: string) => number
}): ReadonlyArray<Skill.Info> => {
  const evidence = input.evidence ?? (() => 0.5)
  const docs = input.catalog.map((skill) => ({
    skill,
    name: new Set(OrchestrationRouter.tokens(skill.name)),
    // "Do NOT use for PDFs" must not make the skill match a request about PDFs.
    text: OrchestrationRouter.tokens((skill.description ?? "").replace(/\b(?:do not|don't|not) (?:use|for|trigger)\b[^.]*\.?/gi, " ")),
  }))
  const average = docs.reduce((sum, doc) => sum + doc.text.length, 0) / Math.max(1, docs.length) || 1
  const size = Math.max(MIN_CATALOG, docs.length)
  const query = [...new Set(OrchestrationRouter.tokens(input.task.replace(ASKING, " ")))].map((word) => {
    const found = docs.filter((doc) => doc.name.has(word) || doc.text.includes(word)).length
    return { word, weight: Math.log(1 + (size - found + 0.5) / (found + 0.5)) }
  })
  // "forecast.xlsx" asks for the skill named xlsx as plainly as a request can.
  const asked = input.task.replace(/\b(?:do not|don't|never|ignore|leave|skip|except|without)\b.*?(?=[;,\n]|\.\s|\band\b|$)/gi, " ")
  const types = new Set([...asked.matchAll(/\w\.([a-z]\w{1,7})\b(?![.(]\w|\()/gi)].map((match) => match[1]!.toLowerCase()))
  const total = query.reduce((sum, item) => sum + item.weight, 0)
  return docs
    .filter((doc) => !input.pinned?.includes(doc.skill.id))
    .flatMap((doc) => {
      const hits = query.flatMap((item) => {
        const times = (doc.name.has(item.word) ? 2 : 0) + (doc.text.includes(item.word) ? 1 : 0)
        return times === 0 ? [] : [{ weight: item.weight, times, named: doc.name.has(item.word), described: doc.text.includes(item.word) }]
      })
      const length = 0.5 + (0.5 * doc.text.length) / average
      const score = hits.reduce((sum, hit) => sum + (hit.weight * hit.times * 2.2) / (hit.times + 1.2 * length), 0)
      const coverage = hits.reduce((sum, hit) => sum + hit.weight, 0) / total
      const own = hits.filter((hit) => hit.described).length / Math.max(1, new Set(doc.text).size)
      // Two ordinary words in common ("fix", "range") is chance, however rare they are in this catalog, and so is one word of a longer name ("test").
      if (hits.length < 3 && !types.has(doc.skill.name.toLowerCase()) && hits.filter((hit) => hit.named).length * 2 <= doc.name.size) return []
      return types.has(doc.skill.name.toLowerCase()) || (score >= STRONG && (coverage >= STRONG_COVERAGE || own >= OWN)) || (score >= SCORE && coverage >= COVERAGE) ? [{ skill: doc.skill, score: score * (0.75 + evidence(doc.skill.id) / 2) }] : []
    })
    // Scores rarely tie exactly, so the verified record moves a match by up to a quarter instead.
    .toSorted((a, b) => b.score - a.score || a.skill.id.localeCompare(b.skill.id))
    .reduce<ReadonlyArray<Skill.Info>>(
      (chosen, item) => (chosen.some((other) => similarity(other, item.skill) >= SIMILAR) ? chosen : [...chosen, item.skill]),
      [],
    )
}

/**
 * What people say when they need a skill they do not name, and the skills that do that job, best first. A word match cannot see
 * that "sounds like a robot" is the humanizer's work.
 * shortcut: a fixed list of common jobs, first match wins; replace it with search by meaning once a local embedding model is chosen.
 */
const INTENTS: ReadonlyArray<readonly [RegExp, ReadonlyArray<string>]> = [
  [/\bopen\s?code\b/i, ["opencode"]],
  [/\b(?:sounds?|reads?|written|looks?)\b[^.\n]{0,40}\b(?:robot|robotic|ai|machine|chatgpt|natural|(?:a\s+)?(?:real\s+)?human)\b|\b(?:humani[sz]e|less\s+(?:ai|robotic)|natural\s+voice)\b/i, ["humanizer", "ce-noslop", "zero-slop"]],
  [/\b(?:excel|xlsx|spreadsheets?|budget\s+sheet)\b/i, ["xlsx"]],
  [/\b(?:pptx|power\s?point|slides?|(?:pitch|slide)\s+deck|presentation)\b/i, ["pptx"]],
  [/\b(?:docx|word\s+(?:doc|document|file))\b/i, ["docx"]],
  [/\b(?:an?|the|this|my|as|from|to|into|these|those)\s+(?:\w+\s+)?pdfs?\b/i, ["pdf"]],
  // "Foreign policy and security" is not a code audit: the bare word counts only beside something that is secured.
  [/\b(?:vulnerab\w*|hacked|(?:sql|code|command|script|prompt)\s+injection)\b|\b(?:security|secure)\b[^.\n]{0,40}\b(?:audit|review|check|hole|bug|issue|app|api|site|website|server|code|login|auth|endpoint|repo|project)\w*|\b(?:audit|review|app|api|site|website|server|code|login|auth|endpoint|repo|project)\b[^.\n]{0,40}\b(?:security|secure)\b|\b(?:safe|protected)\s+(?:from|against)\s+(?:hack|attack)\w*/i, ["audit-security", "security-and-hardening"]],
  [/\b(?:landing\s*page|web\s?(?:site|page)|homepage|(?<!\bfor\s+(?:an?|the|my|our)\s+(?:\w+\s+){0,3})web\s?app|one[- ]page\s+site|(?:build|create|make)\b[^.\n]{0,30}\bsite|dark\s+mode|redesign|ui|css|front\s?end|(?:in|as|an?)\s+html|html\s+pages?|looks?\s+(?:ugly|bad|dated|boring)|look\s+(?:\w+\s+)?(?:modern|nicer|prettier)|(?:build|create|make|design)\b[^.\n]{0,40}\bdashboard)\b/i, ["frontend-design", "frontend-design-anti-slop", "frontend-ui-engineering"]],
  [/\b(?:review|look\s+over)\b[^.\n]{0,30}\b(?:code|changes?|diff|pr|commit)\b/i, ["code-review", "mp-code-review", "ce-code-review", "requesting-code-review"]],
  [/\b(?:bugs?|broken|crash(?:es|ed|ing)?|(?:is|are|come|comes|came|goes|went)\s+(?:out\s+)?wrong|doesn'?t\s+work|(?:not|isn'?t|aren'?t|stopped)\s+(?:working|loading|showing|opening|saving|updating|responding)|fails?|failing|slow|hangs?|figure\s+out\s+why|does\s+nothing|nothing\s+happens|(?:won'?t|can'?t|cannot|doesn'?t)\s+(?:start|open|load|run|build|compile|connect|save|log\s?in|install)|(?:gives?|get(?:s|ting)?|shows?|throws?)\s+(?:me\s+)?(?:an?\s+)?(?:\w+\s+)?(?:error|exception)s?)\b/i, ["systematic-debugging", "mp-diagnosing-bugs", "ce-debug", "debugging-and-error-recovery"]],
  [/\b(?:build|create|implement|write|add|make)\b(?:[^.\n]|\.\w){0,120}\b(?:tests?|tested|module|function|feature|component|endpoint|api)\b/i, ["test-driven-development", "mp-tdd"]],
  // Last: "check keel for anything useful" is an aside in a request whose real job has a skill of its own.
  [/\bkeel\b/i, ["keel"]],
]

type Wanted = { readonly task: string; readonly catalog: ReadonlyArray<Skill.Info>; readonly evidence?: (id: string) => number }

/** Text a person asks to have written for them. "Add an email field" and "write an email validator" are code. */
const PROSE = /\b(?:write|draft|compose)\b[^.\n]{0,60}?\b(?:(?:blog\s?)?posts?|articles?|essays?|letters?|e-?mails?|newsletters?|speech|bio|press\s+release|product\s+descriptions?|read\s?me)\b(?!\s+(?:field|form|valid|function|address|client|service|parser|regex|api|module|sender|input|component|class|notification|system|editor|app|sign\s?up|box|button|section|link|request|handler|endpoint|method|template)\w*)|\b(?:create|make)\b[^.\n]{0,40}\bread\s?me\b|\ban?\s+(?:[\w-]+,?\s+){0,3}(?:read\s?me|blog\s?post|cover\s+letter|newsletter)\b(?!\s+(?:sign\s?up|box|button|section|link|form|page|template)\w*)/i
/** What such a text is about is not the work: a letter about a broken heater is no debugging job. */
const TOPIC = /\b(posts?|articles?|essays?|letters?|e-?mails?|newsletters?|speech|read\s?me(?:\.md)?)\s+(?:about|on|to|for|telling|saying|that)\b(?:(?!\b(?:and|as)\b)[^,;.\n])*/gi

/** Something that already exists on the computer is to be opened or found; nothing is made or changed. */
export type Errand = "open" | "find"

const CLAUSES = /[,;:\n]+|[.!?](?=\s|$)|\s(?:and|then|plus|also|but)\s/i
const LEAD = /^(?:(?:please|hey|hi|hello|ok(?:ay)?|so|now|just|then|also|i|me|you|us)[,\s]+|(?:can|could|would|will)\s+you\s+|(?:help|want|need|like)\s+(?:me\s+|you\s+)?(?:to\s+)?|i'?d\s+like\s+(?:you\s+)?to\s+)+/i
const THING = /\b(?:folders?|director(?:y|ies)|files?|projects?|repo(?:sitorie)?s?|windows?|apps?|applications?|documents?|downloads?|photos?|pictures?|videos?|songs?|screenshots?)\b|\b(?:i|we)\s+(?:downloaded|saved|made|wrote|built|build|created|worked)\b|\b(?:on|in)\s+(?:my|this)\s+(?:laptop|computer|pc|machine|desktop|disk|drive)\b/i
/** "Open a pull request" and "open a new landing page" make something; "open an account" is not on the computer. */
const OPENING = /^(?:re-?open|open|bring\s+up)\b(?!\s+(?:an?\s+)?(?:new\s+(?!tab|window)|issues?\b|tickets?\b|pull\b|pr\b|accounts?\b|sockets?\b|connections?\b|ports?\b|shop\b|store\b|source\b|discussions?\b))|^(?:launch|start|run)\s+(?:the\s+|my\s+)?(?:[\w-]+\s+)?(?:app|application|browser|terminal|calculator|file\s+manager|editor)\s*$/i
const FINDING = /^(?:find|locate|search\s+for|look\s+for|where(?:'?s|\s+is|\s+are|\s+did)?|which|show(?:\s+me)?|list|tell\s+me\s+(?:where|which))\b/i
const NOT_A_PLACE = /\b(?:bugs?|errors?|why|how|issues?|problems?|causes?|functions?|class(?:es)?|code|handles?|defines?|calls?|uses|best|librar(?:y|ies)|packages?|skills?|mcp|online|internet)\b/i
const MAKING = /^(?:fix|change|edit|rewrite|add|update|cr[ea]{1,3}te|bui?l[dt]|make|design|redesign|improve|refactor|write|draft|implement|develop|convert|delete|remove|rename|move|copy|summari[sz]e|translate|review|debug|test|deploy|publish|install|compare|explain|analy[sz]e|merge|style|generate|prepare|turn|set|send|migrate)\b/i
const MAKING_LATER = new RegExp(`\\bto\\s+${MAKING.source.slice(1)}`, "i")

const clausesOf = (text: string) => text.split(CLAUSES).map((clause) => clause.trim().replace(LEAD, "")).filter((clause) => clause.length > 0)
/** Whether a request says in words that something is to be made or changed. */
export const makes = (text: string) => MAKING_LATER.test(text) || clausesOf(text).some((clause) => MAKING.test(clause))
const errandIn = (text: string): Errand | undefined => {
  if (makes(text)) return undefined
  const clauses = clausesOf(text)
  if (clauses.some((clause) => OPENING.test(clause))) return "open"
  return clauses.some((clause) => FINDING.test(clause) && THING.test(clause) && !NOT_A_PLACE.test(clause)) ? "find" : undefined
}

/** What a small model made of a request whose words the rules do not know. `jobs` are the first skill of an intent. */
export interface Reading {
  readonly jobs: ReadonlyArray<string>
  readonly errand?: Errand
  readonly work: boolean
  readonly several: boolean
  readonly certain: boolean
  /** Installed skills the work needs, best first, chosen from the whole catalog. */
  readonly skills?: ReadonlyArray<string>
  /** What to tell the model of a library skill that covers work no installed one does. */
  readonly library?: string
  /** The special craft, platform or format the work needs, in words fit for a public registry. */
  readonly craft?: string
}
const MAX_READINGS = 500
const readings = new Map<string, Reading>()
const plain = (request: string) => request.trim().replace(/\s+/g, " ")
export const learn = (request: string, reading: Reading) => {
  if (readings.size >= MAX_READINGS) readings.delete(readings.keys().next().value!)
  readings.set(plain(request), reading)
}

export const wasRead = (request: string) => readings.has(plain(request))

type Reader = (request: string, sessionID: string) => Effect.Effect<void>
let reader: Reader | undefined
/** The small model that reads what the wordings do not know (`plugin/request-reader.ts`); without one the rules stand alone. */
export const setReader = (next: Reader) => {
  reader = next
  return () => {
    if (reader === next) reader = undefined
  }
}
/** Has a helper's brief read before its skill is chosen. Any of its hundreds of words could look like a job, so words alone chose wrongly. */
export const consult: Reader = (request, sessionID) => (reader && !wasRead(request) ? reader(request, sessionID) : Effect.void)
/** Whether a second reading found separate things to make in this request. */
export const severalIn = (request: string) => readings.get(plain(request))?.several === true

/** The installed skills a second reading chose for this request; undefined when nobody chose. */
export const chosen = (request: string, catalog: ReadonlyArray<Skill.Info>) => {
  const read = readings.get(plain(request))
  return read?.skills?.flatMap((id) => catalog.find((skill) => skill.id === id) ?? [])
}

export const errand = (request: string): Errand | undefined => {
  const read = readings.get(plain(request))
  return read ? read.errand : errandIn(request)
}

/** The jobs a request describes, whatever is installed: the Executive's mode and Keel's skills rest on this one reading. */
const describedJobs = (request: string) => {
  // "Open the folder of my website" names a website and asks for none.
  if (errand(request)) return []
  const read = readings.get(plain(request))
  const task = PROSE.test(request) ? request.replace(TOPIC, "$1 ") : request
  return INTENTS.filter(([pattern, ids]) => pattern.test(task) || (ids[0] === "humanizer" && PROSE.test(task)) || read?.jobs.includes(ids[0]!))
}

/** For the Executive: how many separate things a request wants made, and whether it describes a job at all. "Sounds human" is a style of one of them, not another. */
export const described = (request: string) => {
  const names = describedJobs(request).map(([, ids]) => ids[0]!)
  const read = readings.get(plain(request))
  return {
    errand: errand(request),
    work: read?.work ?? false,
    several: read?.several ?? false,
    certain: read?.certain ?? false,
    library: read?.library,
    /** Undefined when nobody read the request a second time, empty when it was read and needs no special craft. */
    craft: read ? (read.craft ?? "") : undefined,
    jobs: names.filter((job) => !ASIDE.has(job)),
    deliverables: names.filter((job) => DELIVERABLES.has(job) && (job !== "humanizer" || PROSE.test(request) || read?.jobs.includes(job))),
  }
}

/** The occupations that make each deliverable, most usual first. A mission's subject shares words with the wrong ones: a blog post about coffee went to waiters. */
const MAKERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  humanizer: ["27-3042.00", "27-3043.00"],
  docx: ["27-3042.00", "27-3043.00"],
  pdf: ["27-3042.00"],
  pptx: ["27-1024.00"],
  xlsx: ["13-2051.00", "15-2051.00"],
  "frontend-design": ["15-1255.00", "15-1254.00"],
}

export const makers = (request: string): ReadonlyArray<string> => described(request).deliverables.flatMap((job) => MAKERS[job] ?? [])

/** The installed skills for the jobs a request describes without naming them, one per job; a better verified record moves an alternative ahead. */
const jobs = (input: Wanted) => {
  const evidence = input.evidence ?? (() => 0.5)
  return describedJobs(input.task).flatMap(([, ids]) => {
    const found = ids.flatMap((id) => input.catalog.find((skill) => skill.id === id) ?? [])
    return found.length > 0 ? [{ skill: found.toSorted((a, b) => evidence(b.id) - evidence(a.id))[0]!, job: ids[0]!, deliverable: DELIVERABLES.has(ids[0]!) }] : []
  })
}

/** Jobs that end in something of their own (a text, a sheet, a deck, a page). Debugging, testing or reviewing is a way of working on one of them. */
const DELIVERABLES: ReadonlySet<string> = new Set(["humanizer", "xlsx", "pptx", "docx", "pdf", "frontend-design"])

/** Ways to do ordinary development. A plain coding request gets no skill for them; one that asks for tests or for a cause does. */
const ROUTINE: Readonly<Record<string, RegExp>> = {
  "systematic-debugging": /\b(?:find\s+out|figure\s+out|root\s+cause|why|keeps?|again|since|sometimes|randomly|can'?t\s+(?:find|tell))\b/i,
  "test-driven-development": /\b(?:unit\s+)?tests?\b|\btdd\b/i,
}
const routine = (job: string, request: string) => ROUTINE[job] !== undefined && !ROUTINE[job].test(request)

/** The wordings know what this request is, and it is ordinary development: a skill that shares a word with it is chance. */
export const ordinary = (request: string) => {
  const names = describedJobs(request).map(([, ids]) => ids[0]!)
  return names.length > 0 && names.every((job) => routine(job, request))
}

/** Skills about a tool, not a way of working: an aside about one never joins another job. */
const ASIDE: ReadonlySet<string> = new Set(["opencode", "keel"])

export const intended = (input: Wanted) => jobs(input)[0]?.skill

/**
 * The contexts a request needs: one for each separate deliverable it asks for ("a budget spreadsheet and a pitch deck"), else one.
 * `also` are the ways of working that go with a context's main skill ("a landing page with tests"); with several deliverables
 * they go to the page, the one that is code.
 */
export const plan = (input: Wanted): ReadonlyArray<{ readonly skill: Skill.Info; readonly also: ReadonlyArray<Skill.Info> }> => {
  const all = jobs(input)
  const parts = all.filter((job) => job.deliverable)
  const ways = (main: (typeof all)[number]) =>
    ASIDE.has(main.job) ? [] : all.filter((job) => job !== main && !ASIDE.has(job.job) && (!job.deliverable || parts.length < 2)).map((job) => job.skill)
  if (parts.length > 1) return parts.map((job) => ({ skill: job.skill, also: job.job === "frontend-design" ? ways(job) : [] }))
  return all
    .filter((job) => !routine(job.job, input.task))
    .slice(0, 1)
    .map((job) => ({ skill: job.skill, also: ways(job) }))
}

/** The main skill of each context a request needs. */
export const needed = (input: Wanted): ReadonlyArray<Skill.Info> => plan(input).map((part) => part.skill)

/** Whether a skill makes a deliverable of its own, as opposed to being a way of working on one. */
export const delivers = (skill: Skill.Info) => DELIVERABLES.has(skill.id)

/**
 * Why two skills must not share a context, or undefined when they may: both do one job, or each makes a deliverable of its own.
 * Rules that contradict inside the texts are found by reading them (`SkillIsolation`), not guessed here.
 */
export const conflict = (first: Skill.Info, second: Skill.Info): string | undefined => {
  if (similarity(first, second) >= SIMILAR || INTENTS.some(([, ids]) => ids.includes(first.id) && ids.includes(second.id))) return "they do the same job"
  if (DELIVERABLES.has(first.id) && DELIVERABLES.has(second.id)) return "each makes a deliverable of its own"
  return undefined
}

/** The installed skill a brief names on purpose: "use the `xlsx` skill", "skill: xlsx". A path or a passing word does not count. */
export const named = (task: string, catalog: ReadonlyArray<Skill.Info>) =>
  catalog.find((skill) => {
    const id = skill.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    return new RegExp(`(?<![\\w/.-])[\`"']?${id}[\`"']?\\s+skill\\b|\\bskills?\\s*(?::|named|called)?\\s*\\[?[\`"']?${id}(?![\\w/-])`, "i").test(task)
  })

/** One line per skill for the worker's prompt. */
export const describe = (skills: ReadonlyArray<Skill.Info>) =>
  skills.map((skill) => `${skill.id}${skill.description ? `: ${skill.description.replace(/\s+/g, " ").trim()}` : ""}`)
