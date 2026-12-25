export * as PromptImproverCore from "./prompt-improver-core.js"

/**
 * Core of OpenCode's built-in Prompt Improver: repo context indexing, keyword
 * pre-check, relevance ranking, prompt-mode decisions, nudges, and non-mutating
 * system update injection.
 *
 * Keeps everything except OpenCode plugin/service wiring self-contained and pure
 * where possible so all decision, ranking, and pre-check logic is directly unit
 * testable.
 */
import { OrchestrationExecutive } from "../orchestration/executive.js"
import { Protected } from "../filesystem/protected.js"
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { readdir, readFile, stat } from "node:fs/promises"
import path from "node:path"
import { Option, Schema } from "effect"

export const SKILL_ID = "prompt-improver"
export const METADATA_KEY = "promptImprover"

/** First line of the message `/improve` sends; the prompt hook recognises it. */
export const IMPROVE_ONLY_HEADER = "Improve this prompt without carrying it out:"

/**
 * Harness-generated text that can arrive as a prompt. Keeps pasted transcripts
 * and plugin-made prompts from triggering prompt evaluation.
 */
const MACHINE_PREFIXES = [
  "<task-notification>",
  "<command-name>",
  "<command-message>",
  "<local-command-stdout>",
  "<local-command-stderr>",
  "<local-command-caveat>",
  "<system-reminder>",
  "<system-update>",
  "<background-result",
]

// ---------------------------------------------------------------------------
// Instruction texts. No < or > in these: OpenCode escapes them inside updates.
// ---------------------------------------------------------------------------

const IMPROVED_PROMPT_FORMAT = `Show the improved prompt like this, before you start the work, and leave out a line that would say nothing:

**Improved prompt**
Goal: (what will be true when it is done, in one sentence)
Where: (files and symbols, as path:line or path symbol(), in the order they change: shared code first, then what uses it, then tests)
Change: (what to do in each)
Constraints: (rules and patterns this project already follows; what must not change; assumptions marked "assumed")
Done when: (the project's own check for the files touched, plus the behaviour to see)

Build it only from the user's words, their answers and what you found in the repo. Every path and symbol must be one you saw. Keep the user's intent and add no features. Their own message stays as it is.`

function confirmLine(confirm: boolean): string {
  return confirm
    ? `Then ask with the question tool whether to run it ("Run improved prompt (Recommended)", "Run my original prompt", "Stop") and follow the answer.`
    : `Then carry out the improved prompt straight away.`
}

const CONTEXT_LINE = `Start from the "Likely relevant" list and the repo map below (if present): they come from a keyword match and a file scan, so confirm them with grep and read before relying on them.`

export function evaluationText(confirm = false): string {
  return `PROMPT EVALUATION (prompt-improver plugin)

The message above may be too vague to act on. If the conversation or the project makes its meaning clear, go ahead and do not mention this. Otherwise:
1. Look for the meaning in the project. ${CONTEXT_LINE} Stop as soon as you can name the files and the behaviour involved. For a request that spans packages, load the ${SKILL_ID} skill (skill tool).
2. If two readings would still lead to different work, ask 1-3 questions in one call to the question tool, with options that come from what you found. If one reading is clearly likelier, take it and mark it "assumed".
3. ${IMPROVED_PROMPT_FORMAT}
4. ${confirmLine(confirm)}`
}

/** For a clear request that reaches several files: the connections are what gets missed, not the meaning. */
export function briefText(confirm = false): string {
  return `WORK BRIEF (prompt-improver plugin)

The message above may reach several files. If it asks for a change to more than one, read the files that matter below together, follow "used by" to the callers the change would break, and then, before the first edit:
${IMPROVED_PROMPT_FORMAT}
${confirmLine(confirm)} For a question or a change to one file, skip the brief and do not mention this.`
}

/** For mode "always": every prompt gets a quick improved prompt before work starts. */
export function alwaysText(confirm = false): string {
  return `PROMPT IMPROVEMENT (prompt-improver plugin)

Before acting on the user's message directly above, improve it:
1. Check the conversation. ${CONTEXT_LINE} If the target is still not obvious, search across the repository (grep or glob for the names, errors or features mentioned) so the improved prompt names real files and symbols.
2. If the message is genuinely vague, load the ${SKILL_ID} skill (skill tool) and ask 1-3 grounded questions with the question tool first. If it is already specific, do not ask anything.
3. ${IMPROVED_PROMPT_FORMAT}
   For a prompt that is already precise, keep the improved prompt to two or three lines.
4. ${confirmLine(confirm)}`
}

/** For `/improve`: rewrite only, never execute. */
export const IMPROVE_ONLY_TEXT = `PROMPT IMPROVEMENT ONLY (prompt-improver plugin)

The user ran /improve. Rewrite the draft prompt in the message directly above into a better prompt. Do NOT carry it out and do NOT edit, create or delete any file.
1. Load the ${SKILL_ID} skill (skill tool) and follow its research phase with read-only tools (grep, glob, read, git log/diff, explore subagents) to find the real files, symbols, tests and conventions involved. ${CONTEXT_LINE}
2. Ask 1-3 grounded questions with the question tool only if the draft is genuinely ambiguous after research.
3. Reply with one short line on what you changed, then the improved prompt in a single fenced code block so it can be copied, using these headings: Goal, Where, Change, Constraints, Done when. Name files as path:line or path symbol(), and use the project's own commands from the Commands line in Done when.
4. Stop there. Do not start the work.`

// ---------------------------------------------------------------------------
// Nudges ported from the original's nudges/UserPromptSubmit/*.json
// ---------------------------------------------------------------------------

export type NudgeID = "approach" | "readability" | "decisions"

interface NudgeDef {
  readonly match: RegExp
  readonly text: string
}

export const NUDGES: Record<NudgeID, NudgeDef> = {
  approach: {
    match: /\b(implement|build|refactor|migrate|redesign|rewrite|integrate|add .* (feature|support)|set up|across (the|all)|multiple)\b/i,
    text: "Match the effort to the task: do a small change directly, and use an explore subagent only for research that would fill your context. It cannot see this conversation, so pass it what it needs.",
  },
  readability: {
    match: /\b(report|summary|summari[sz]e|review|analysis|analy[sz]e|compare|comparison|breakdown|write[- ]?up|overview|audit)\b/i,
    text: "If the answer is a report, review, summary or comparison, lead with the conclusion, keep sections short and explain a term the first time it appears.",
  },
  decisions: {
    match: /\b(which|should (i|we)|prefer|choose|choice|decide|decision|options?|recommend\w*|better|versus|vs|trade-?offs?|pick)\b/i,
    text: "If a choice is really the user's (a real tradeoff or a missing requirement), ask with the question tool and give options with their tradeoffs. For a minor or reversible choice, take a sensible default, say so and go on.",
  },
}

const NUDGE_IDS: ReadonlyArray<NudgeID> = ["approach", "readability", "decisions"]

export function pickNudges(text: string, enabled: Readonly<Record<NudgeID, boolean>>): NudgeID[] {
  const stripped = text.trimStart()
  if (stripped.startsWith("/")) return []
  return NUDGE_IDS.filter((id) => enabled[id] && NUDGES[id].match.test(stripped))
}

// ---------------------------------------------------------------------------
// Options and decisions
// ---------------------------------------------------------------------------

export type Mode = "vague" | "always" | "off"

export interface Options {
  readonly mode: Mode
  readonly confirmImproved: boolean
  readonly repoMap: boolean
  readonly repoMapMaxChars: number
  readonly command: string | false
  readonly bypassPrefix: string | false
  readonly skipSubagents: boolean
  readonly registerSkill: boolean
  readonly enabled: boolean
  readonly precheck: boolean
  readonly relevant: boolean
  readonly relevantMaxFiles: number
  readonly conventions: boolean
  readonly nudges: Readonly<Record<NudgeID, boolean>>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function readNudges(value: unknown): Record<NudgeID, boolean> {
  if (value === false) return { approach: false, readability: false, decisions: false }
  const obj = isRecord(value) ? value : {}
  return {
    approach: obj.approach !== false,
    readability: obj.readability !== false,
    decisions: obj.decisions !== false,
  }
}

function pickBool(obj: Record<string, unknown>, camel: string, snake: string, fallback: boolean): boolean {
  const raw = obj[camel] ?? obj[snake]
  if (typeof raw === "boolean") return raw
  return fallback
}

export function readOptions(raw: boolean | Record<string, unknown> | undefined): Options {
  const value = isRecord(raw) ? raw : {}
  const mode = value.mode === "always" || value.mode === "off" ? value.mode : "vague"
  const rawMax = value.repoMapMaxChars ?? value.repo_map_max_chars
  const max = typeof rawMax === "number" && rawMax >= 300 ? rawMax : 2500
  const rawRelMax = value.relevantMaxFiles ?? value.relevant_max_files
  const relevantMax = typeof rawRelMax === "number" && rawRelMax >= 1 ? Math.min(20, Math.floor(rawRelMax)) : 6
  const command =
    value.command === false
      ? false
      : typeof value.command === "string" && /^[A-Za-z0-9_-]+$/.test(value.command)
        ? value.command
        : "improve"
  const rawBypass = value.bypassPrefix ?? value.bypass_prefix
  const bypassPrefix =
    rawBypass === false ? false : typeof rawBypass === "string" && rawBypass.length > 0 ? rawBypass : "*"
  const enabled = raw === false ? false : value.enabled !== false

  return {
    mode,
    confirmImproved: pickBool(value, "confirmImproved", "confirm_improved", false),
    repoMap: pickBool(value, "repoMap", "repo_map", true),
    repoMapMaxChars: Math.floor(max),
    command,
    bypassPrefix,
    skipSubagents: pickBool(value, "skipSubagents", "skip_subagents", true),
    registerSkill: pickBool(value, "registerSkill", "register_skill", true),
    enabled,
    precheck: value.precheck !== false,
    relevant: value.relevant !== false,
    relevantMaxFiles: relevantMax,
    conventions: value.conventions !== false,
    nudges: readNudges(value.nudges),
  }
}

/** "clear" is set later by the pre-check; `decide` itself never returns it. */
export type Decision = "evaluate" | "always" | "improve-only" | "bypass" | "skip" | "clear"

/** Decision for one submitted prompt text. */
export function decide(text: string, options: Options): Decision {
  const stripped = text.trimStart()
  if (!stripped) return "skip"
  if (stripped.startsWith(IMPROVE_ONLY_HEADER)) return "improve-only"
  if (options.bypassPrefix && stripped.startsWith(options.bypassPrefix)) return "bypass"
  if (stripped.startsWith("/")) return "skip"
  if (MACHINE_PREFIXES.some((prefix) => stripped.startsWith(prefix))) return "skip"
  if (options.mode === "off") return "skip"
  return options.mode === "always" ? "always" : "evaluate"
}

/** The text `/improve` sends as the user's message. */
export function improveOnlyMessage(draft: string): string {
  const body = draft.trim() || "(no draft given: ask me for the prompt I want improved)"
  return `${IMPROVE_ONLY_HEADER}\n\n${body}`
}

// ---------------------------------------------------------------------------
// Marker and injection
// ---------------------------------------------------------------------------

/** What the prompt hook stores on the user message. Frozen per message so requests stay cache-stable. */
export interface Marker {
  /** true when a system update should be added after this message */
  readonly evaluate: boolean
  readonly decision: Decision
  readonly confirm?: boolean
  /** pre-check hint for a likely vague first prompt */
  readonly hint?: string
  /** the prompt matches files in several folders, so the work is planned across them first */
  readonly brief?: boolean
  /** "Likely relevant" block for this prompt */
  readonly relevant?: string
  /** nudge ids whose keyword gate matched */
  readonly nudges?: ReadonlyArray<NudgeID>
  readonly repo?: { readonly structure: string; readonly hash: string; readonly changes?: string }
  /** pre-check result, for debugging */
  readonly precheck?: Precheck
}

export function marker(metadata: Record<string, unknown> | undefined): Marker | undefined {
  const value = metadata?.[METADATA_KEY]
  if (!isRecord(value)) return undefined
  if (typeof value.evaluate !== "boolean" || typeof value.decision !== "string") return undefined
  return value as unknown as Marker
}

function instructionFor(mark: Marker): string | undefined {
  if (mark.decision === "improve-only") return IMPROVE_ONLY_TEXT
  if (mark.decision === "always") return alwaysText(mark.confirm === true)
  // The whole procedure only where the pre-check found the prompt vague; elsewhere the skill itself holds it.
  if (mark.decision === "evaluate" && mark.hint) return evaluationText(mark.confirm === true)
  if (mark.decision === "evaluate" && mark.brief) return briefText(mark.confirm === true)
  return undefined
}

/**
 * The system update for one marked message. `lastHash` is the hash of the repo
 * map last shown in this conversation; the map is repeated only when it changed.
 */
export function renderUpdate(mark: Marker, lastHash?: string): { text: string; hash?: string } {
  const parts: string[] = []
  const instruction = instructionFor(mark)
  if (instruction) parts.push(instruction)
  if (mark.hint) parts.push(mark.hint)
  if (mark.relevant) parts.push(mark.relevant)
  const repoResult = renderRepoSection(mark.repo, lastHash)
  parts.push(...repoResult.parts)
  for (const id of mark.nudges ?? []) {
    if (NUDGES[id]) parts.push(NUDGES[id].text)
  }
  return { text: parts.join("\n\n"), hash: repoResult.hash }
}

function renderRepoSection(
  repo: Marker["repo"],
  lastHash?: string,
): { parts: string[]; hash?: string } {
  if (!repo) return { parts: [], hash: lastHash }
  const parts = repo.hash !== lastHash ? [repo.structure] : []
  const nextHash = repo.hash !== lastHash ? repo.hash : lastHash
  if (repo.changes) parts.push(repo.changes)
  return { parts, hash: nextHash }
}

export interface InjectedSystemMessage {
  readonly role: "system"
  readonly content: Array<{ readonly type: "text"; readonly text: string }>
}

/**
 * Returns a new message list with a system update right after every user
 * message the prompt hook flagged. Never touches the user's own content, and
 * gives the same output for the same history so the request prefix stays stable.
 */
export function inject<M extends { readonly role: string; readonly metadata?: Record<string, unknown> }>(
  messages: ReadonlyArray<M>,
): Array<M | InjectedSystemMessage> {
  const out: Array<M | InjectedSystemMessage> = []
  const state: { hash?: string } = {}
  for (const message of messages) {
    out.push(message)
    if (message.role !== "user") continue
    const mark = marker(message.metadata)
    if (mark?.evaluate !== true) continue
    const rendered = renderUpdate(mark, state.hash)
    state.hash = rendered.hash
    if (rendered.text) {
      out.push({ role: "system", content: [{ type: "text", text: rendered.text }] })
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const STOPWORDS = new Set(
  (
    "a an the this that these those it its is are was were be been to of in on at for from with by and or not no " +
    "please can could would should will you your i me my we our us do does did done make makes made get let " +
    "fix fixes fixed add adds added update updates change changes improve improves better faster slower clean " +
    "up out into about some any all every each more less new old also just now then when where what why how " +
    "which there here bug bugs issue issues problem problems error errors thing things stuff code file files " +
    "function functions work works working broken wrong need needs want wants use using used have has had " +
    "something somewhere somehow app project repo test tests way one two like than too very really again"
  ).split(" "),
)

/** Light stemming so "users" matches "user" and "crashing" matches "crash". */
export function stem(word: string): string {
  const w = word.toLowerCase()
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3)
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2)
  if (w.length > 4 && w.endsWith("es") && /(ss|x|ch|sh)es$/.test(w)) return w.slice(0, -2)
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1)
  return w
}

/** Splits identifiers and paths into lower-case word stems: getUserById -> get, user, by, id. */
export function splitWords(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length > 0)
    .map(stem)
}

/** Meaningful words of a prompt, without stopwords. */
export function keywords(text: string): string[] {
  return [...new Set(splitWords(text).filter((w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w)))]
}

// ---------------------------------------------------------------------------
// Symbols and imports
// ---------------------------------------------------------------------------

export type SymbolKind = "function" | "class" | "type" | "const" | "method" | "route"

export interface SymbolInfo {
  readonly name: string
  readonly kind: SymbolKind
  readonly line: number
}

const JS_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte)$/
const SOURCE_EXT =
  /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|vue|svelte|py|go|rs|java|kt|kts|cs|rb|php|swift|scala|c|cc|cpp|h|hpp|dart|ex|exs)$/
const NOT_KEYWORDS = new Set([
  "if",
  "for",
  "while",
  "switch",
  "catch",
  "function",
  "return",
  "constructor",
  "else",
  "do",
  "try",
  "with",
  "super",
  "new",
  "typeof",
])

type LineRule = { readonly re: RegExp; readonly kind: SymbolKind; readonly name: (m: RegExpMatchArray) => string }

const JS_RULES: LineRule[] = [
  { re: /^\s*export\s+(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/, kind: "function", name: (m) => m[1] },
  { re: /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: "class", name: (m) => m[1] },
  { re: /^(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/, kind: "function", name: (m) => m[1] },
  { re: /^\s*export\s+(?:declare\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/, kind: "type", name: (m) => m[1] },
  {
    re: /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/,
    kind: "function",
    name: (m) => m[1],
  },
  { re: /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, kind: "const", name: (m) => m[1] },
  {
    re: /^\s{2,}(?:(?:public|private|protected|static|async|override|readonly)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/,
    kind: "method",
    name: (m) => m[1],
  },
]
const JS_ROUTE =
  /\b(?:[A-Za-z_$][\w$]*(?:app|App|router|Router|server|Server|api|Api|routes?|Routes?)|app|router|server|api|fastify|r)\.(get|post|put|patch|delete|all|use)\(\s*['"`](\/[^'"`]*)['"`]/

const PY_RULES: LineRule[] = [
  { re: /^(?:async\s+)?def\s+([A-Za-z_]\w*)/, kind: "function", name: (m) => m[1] },
  { re: /^class\s+([A-Za-z_]\w*)/, kind: "class", name: (m) => m[1] },
  { re: /^\s+(?:async\s+)?def\s+([A-Za-z_]\w*)/, kind: "method", name: (m) => m[1] },
]
const PY_ROUTE = /^\s*@\w+\.(get|post|put|patch|delete|route|api_route)\(\s*['"]([^'"]+)['"]/

const OTHER_RULES: Record<string, LineRule[]> = {
  go: [
    { re: /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, kind: "function", name: (m) => m[1] },
    { re: /^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/, kind: "type", name: (m) => m[1] },
  ],
  rs: [
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/, kind: "function", name: (m) => m[1] },
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+([A-Za-z_]\w*)/, kind: "type", name: (m) => m[1] },
  ],
  jvm: [
    { re: /\b(?:class|interface|enum|record|object)\s+([A-Z]\w*)/, kind: "class", name: (m) => m[1] },
    {
      re: /^\s+(?:(?:public|private|protected|internal|static|final|override|suspend|async|virtual)\s+)+[\w<>\[\],.? ]*?\s*\b([a-z]\w*)\s*\(/,
      kind: "method",
      name: (m) => m[1],
    },
    { re: /^\s*fun\s+(?:[\w.<>]+\.)?([a-z]\w*)\s*\(/, kind: "function", name: (m) => m[1] },
  ],
  rb: [
    { re: /^\s*def\s+(?:self\.)?([a-z_]\w*[?!]?)/, kind: "method", name: (m) => m[1] },
    { re: /^\s*(?:class|module)\s+([A-Z]\w*)/, kind: "class", name: (m) => m[1] },
  ],
  php: [
    {
      re: /^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+([A-Za-z_]\w*)/,
      kind: "function",
      name: (m) => m[1],
    },
    { re: /^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait)\s+([A-Za-z_]\w*)/, kind: "class", name: (m) => m[1] },
  ],
}
const JVM_ROUTE = /@(Get|Post|Put|Delete|Patch|Request)Mapping\(\s*(?:value\s*=\s*|path\s*=\s*)?"([^"]+)"/

function language(file: string): "js" | "py" | "go" | "rs" | "jvm" | "rb" | "php" | undefined {
  if (JS_EXT.test(file)) return "js"
  if (file.endsWith(".py")) return "py"
  if (file.endsWith(".go")) return "go"
  if (file.endsWith(".rs")) return "rs"
  if (/\.(java|kt|kts|cs|scala|swift|dart)$/.test(file)) return "jvm"
  if (file.endsWith(".rb")) return "rb"
  if (file.endsWith(".php")) return "php"
  return undefined
}

const JS_IMPORT =
  /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g
const PY_IMPORT = /^\s*from\s+(\.*[\w.]*)\s+import\b|^\s*import\s+([\w.]+)/gm

/** Symbols (with 1-based line numbers) and raw import specifiers of one file. */
export function extractSymbols(file: string, content: string): { symbols: SymbolInfo[]; imports: string[] } {
  const lang = language(file)
  const symbols: SymbolInfo[] = []
  const imports: string[] = []
  if (!lang) return { symbols, imports }
  const rules = lang === "js" ? JS_RULES : lang === "py" ? PY_RULES : OTHER_RULES[lang]
  const route = lang === "js" ? JS_ROUTE : lang === "py" ? PY_ROUTE : lang === "jvm" ? JVM_ROUTE : undefined
  const lines = content.split(/\r?\n/)
  const seen = new Set<string>()
  for (let i = 0; i < lines.length && symbols.length < 400; i++) {
    const line = lines[i]
    if (line.length > 400) continue
    const routeMatch = route ? line.match(route) : null
    if (routeMatch) {
      const method = routeMatch[1].toUpperCase().replace(/MAPPING$/, "")
      const verb = method === "REQUEST" || method === "ROUTE" || method === "USE" || method === "ALL" ? "ANY" : method
      symbols.push({ name: `${verb} ${routeMatch[2]}`, kind: "route", line: i + 1 })
      continue
    }
    for (const rule of rules) {
      const m = line.match(rule.re)
      if (!m) continue
      const name = rule.name(m)
      if (!name || NOT_KEYWORDS.has(name) || (rule.kind === "method" && name.startsWith("__"))) break
      const key = `${rule.kind}:${name}`
      if (!seen.has(key)) {
        seen.add(key)
        symbols.push({ name, kind: rule.kind, line: i + 1 })
      }
      break
    }
  }
  if (lang === "js") {
    for (const m of content.matchAll(JS_IMPORT)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4]
      if (spec) imports.push(spec)
    }
  }
  if (lang === "py") {
    for (const m of content.matchAll(PY_IMPORT)) {
      const spec = m[1] ?? m[2]
      if (spec) imports.push(spec)
    }
  }
  return { symbols, imports }
}

const RESOLVE_EXT = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte", ".d.ts"]

/** Resolves an import specifier to a repo file, for relative imports, workspace packages and Python modules. */
export function resolveImport(
  from: string,
  spec: string,
  files: ReadonlySet<string>,
  packages: ReadonlyMap<string, string>,
): string | undefined {
  const tryAll = (base: string): string | undefined => {
    const clean = base.replace(/^\.\//, "")
    const noJs = clean.replace(/\.(m|c)?jsx?$/, "")
    const candidates = [clean, ...RESOLVE_EXT.map((e) => noJs + e), ...RESOLVE_EXT.map((e) => `${clean}/index${e}`)]
    return candidates.find((c) => files.has(c))
  }
  if (from.endsWith(".py")) {
    const dots = /^\.*/.exec(spec)?.[0].length ?? 0
    const rest = spec.slice(dots).replace(/\./g, "/")
    const roots =
      dots > 0
        ? [path.posix.normalize(path.posix.join(path.posix.dirname(from), ...Array(dots - 1).fill("..")))]
        : ["", "src"]
    for (const root of roots) {
      const base = path.posix.join(root === "." ? "" : root, rest)
      for (const c of [`${base}.py`, `${base}/__init__.py`]) if (files.has(c)) return c
    }
    return undefined
  }
  if (spec.startsWith(".")) return tryAll(path.posix.normalize(path.posix.join(path.posix.dirname(from), spec)))
  for (const [name, dir] of packages) {
    if (spec === name) return tryAll(`${dir}/src/index`) ?? tryAll(`${dir}/index`) ?? tryAll(`${dir}/src/main`)
    if (spec.startsWith(name + "/")) {
      const sub = spec.slice(name.length + 1)
      return tryAll(`${dir}/${sub}`) ?? tryAll(`${dir}/src/${sub}`)
    }
  }
  return undefined
}

export interface RepoIndex {
  readonly files: ReadonlyArray<string>
  readonly symbols: ReadonlyMap<string, ReadonlyArray<SymbolInfo>>
  readonly importers: ReadonlyMap<string, ReadonlyArray<string>>
  readonly changed: ReadonlySet<string>
  /** symbol names as written, for the pre-check */
  readonly names: ReadonlySet<string>
  /** lower-case symbol names, for the pre-check */
  readonly lowerNames: ReadonlySet<string>
}

/** Pure: builds the index from file contents already read. */
export function buildIndex(
  files: ReadonlyArray<string>,
  parsed: ReadonlyMap<string, { symbols: ReadonlyArray<SymbolInfo>; imports: ReadonlyArray<string> }>,
  packages: ReadonlyMap<string, string>,
  changed: ReadonlyArray<string> = [],
): RepoIndex {
  const fileSet = new Set(files)
  const symbols = new Map<string, ReadonlyArray<SymbolInfo>>()
  const importers = new Map<string, string[]>()
  const names = new Set<string>()
  const lowerNames = new Set<string>()
  for (const [file, info] of parsed) {
    if (info.symbols.length) symbols.set(file, info.symbols)
    for (const s of info.symbols) {
      if (s.kind === "route") continue
      names.add(s.name)
      lowerNames.add(s.name.toLowerCase())
    }
    for (const spec of info.imports) {
      const target = resolveImport(file, spec, fileSet, packages)
      if (!target || target === file) continue
      const list = importers.get(target) ?? []
      if (!list.includes(file)) list.push(file)
      importers.set(target, list)
    }
  }
  return { files, symbols, importers, changed: new Set(changed), names, lowerNames }
}

// ---------------------------------------------------------------------------
// Relevance
// ---------------------------------------------------------------------------

const TEST_HINT = /(^|\/)(tests?|__tests__|spec|specs|e2e)(\/|$)|\.(test|spec)\.[a-z0-9]+$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/i

function isTest(file: string): boolean {
  return TEST_HINT.test(file)
}

/** Number of leading path segments two files share. */
function sharedSegments(a: string, b: string): number {
  const x = a.split("/")
  const y = b.split("/")
  const limit = Math.min(x.length - 1, y.length - 1)
  const idx = Array.from({ length: limit }, (_, i) => i).find((i) => x[i] !== y[i])
  return idx ?? limit
}

/** A test belongs to a source file when they share the subject name and the same package area. */
function testsFor(file: string, testFiles: ReadonlyArray<string>, importers: ReadonlyArray<string>): string[] {
  const subject = subjectOf(file)
  const need = Math.min(2, file.split("/").length - 1)
  return testFiles.filter(
    (t) => importers.includes(t) || (subjectOf(t) === subject && sharedSegments(t, file) >= need),
  )
}

/** "src/routes/auth.test.ts" -> "auth"; "tests/test_seed.py" -> "seed". */
function subjectOf(file: string): string {
  const base = file.split("/").pop() ?? file
  return base
    .replace(/\.[^.]+$/, "")
    .replace(/\.(test|spec)$/, "")
    .replace(/_test$/, "")
    .replace(/^test_/, "")
    .toLowerCase()
}

export interface RelevantFile {
  readonly file: string
  readonly score: number
  readonly symbols: ReadonlyArray<SymbolInfo>
  readonly tests: ReadonlyArray<string>
  readonly usedBy: ReadonlyArray<string>
  readonly changed: boolean
}

/** Files that are rarely where a change is made: tests, generated code, and tool folders such as `.opencode/` or `.github/`. */
function isSide(file: string): boolean {
  return isTest(file) || file.startsWith(".") || /(^|\/)(generated|vendor|third_party|fixtures?)\/|\.gen\.[a-z]+$/.test(file)
}

interface Hit {
  readonly file: string
  readonly base: ReadonlySet<string>
  readonly dir: ReadonlySet<string>
  readonly path: boolean
  readonly symbols: ReadonlyArray<{ readonly s: SymbolInfo; readonly exact: boolean; readonly words: ReadonlyArray<string> }>
}

function matchFile(
  file: string,
  wordSet: ReadonlySet<string>,
  lowerPrompt: string,
  mentioned: ReadonlySet<string>,
  index: RepoIndex,
): Hit | undefined {
  if (!SOURCE_EXT.test(file) && !/\.(md|sql|graphql|proto|ya?ml|json|toml|html|css|scss)$/.test(file)) return undefined
  const parts = file.split("/")
  const name = parts[parts.length - 1] ?? file
  const known = (text: string) => new Set(splitWords(text).filter((w) => wordSet.has(w)))
  const base = known(name.replace(/\.[^.]+$/, ""))
  const dir = known(parts.slice(0, -1).join(" "))
  const symbols = (index.symbols.get(file) ?? [])
    .map((s) => ({ s, exact: s.kind !== "route" && mentioned.has(s.name.toLowerCase()), words: [...known(s.name)] }))
    .filter((m) => m.exact || m.words.length > 0)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.words.length - a.words.length || a.s.line - b.s.line)
  const path = lowerPrompt.includes(name.toLowerCase())
  return base.size || dir.size || symbols.length || path ? { file, base, dir, path, symbols } : undefined
}

const RARE = 5

/** A word found in a handful of files says where to look; one found all over the repo ("session") hardly does. */
function rarity(count: number, total: number): number {
  if (count <= RARE) return 1
  return Math.min(1, Math.max(0.2, 1 - Math.log10((count / total) * 100) / 2))
}

/** Ranks files by how well their path, symbols and routes match the prompt's words. Empty when nothing matches well enough to be worth reading. */
export function findRelevant(prompt: string, index: RepoIndex, max = 6): RelevantFile[] {
  const words = keywords(prompt)
  if (!words.length) return []
  const wordSet = new Set(words)
  const lowerPrompt = prompt.toLowerCase()
  const backticked = new Set([...prompt.matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/\(\)$/, "").toLowerCase()))
  const mentioned = new Set(
    [...prompt.matchAll(/[A-Za-z_$][\w$]*(\(\))?/g)]
      .filter((m) => m[1] || /[a-z][A-Z]|_|\$|\d/.test(m[0].slice(1)) || /^[A-Z][a-z]+[A-Z]/.test(m[0]))
      .map((m) => m[0].replace(/\(\)$/, "").toLowerCase())
      .concat([...backticked]),
  )
  const hits = index.files
    .map((file) => matchFile(file, wordSet, lowerPrompt, mentioned, index))
    .filter((hit): hit is Hit => hit !== undefined)
  const seenIn = new Map<string, number>()
  for (const hit of hits)
    for (const word of new Set([...hit.base, ...hit.dir, ...hit.symbols.flatMap((m) => m.words)])) seenIn.set(word, (seenIn.get(word) ?? 0) + 1)
  const weigh = (list: Iterable<string>) => [...list].reduce((sum, w) => sum + rarity(seenIn.get(w) ?? 0, index.files.length), 0)
  if (words.length === 1 && weigh(words) < 0.5) return []
  const scored = hits
    .map((hit) => {
      const inSymbols = new Set(hit.symbols.flatMap((m) => m.words))
      const covered = new Set([...hit.base, ...hit.dir, ...inSymbols])
      const together = Math.max(0, ...hit.symbols.filter((m) => m.words.length > 1).map((m) => weigh(m.words)))
      const exact = hit.symbols.filter((m) => m.exact).length
      const raw =
        3 * weigh(hit.base) + weigh(hit.dir) + 2 * weigh(inSymbols) + together + 8 * Math.min(4, exact) + (hit.path ? 8 : 0)
      const score = raw * (0.5 + (0.5 * covered.size) / words.length) + (index.changed.has(hit.file) ? 1 : 0)
      const strong = hit.path || exact > 0 || hit.base.size > 0 || covered.size > 1 || [...inSymbols].some((w) => (seenIn.get(w) ?? 0) <= RARE)
      return { file: hit.file, symbols: hit.symbols, strong, score: isSide(hit.file) ? score * 0.5 : score }
    })
    .filter((entry) => entry.strong)
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
  const near = new Set(scored.slice(0, 30).map((s) => s.file))
  const linked = new Set([...near].flatMap((file) => (index.importers.get(file) ?? []).filter((from) => near.has(from)).flatMap((from) => [file, from])))
  const ranked = scored
    .slice(0, 200)
    .map((s) => (linked.has(s.file) ? { ...s, score: s.score * 1.15 } : s))
    .sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
  const best = ranked[0]?.score ?? 0
  const top = ranked.filter((s) => !isTest(s.file) && s.score >= Math.max(1.5, best * 0.25)).slice(0, max)
  const pool = top.length ? top : ranked.filter((s) => s.score >= 1.5).slice(0, max)
  const testFiles = index.files.filter(isTest)
  return pool.map((entry) => {
    const tests = isTest(entry.file)
      ? []
      : testsFor(entry.file, testFiles, index.importers.get(entry.file) ?? []).slice(0, 3)
    const usedBy = (index.importers.get(entry.file) ?? []).filter((f) => !isTest(f)).slice(0, 3)
    return {
      file: entry.file,
      score: Math.round(entry.score * 10) / 10,
      symbols: entry.symbols.slice(0, 4).map((m) => m.s),
      tests,
      usedBy,
      changed: index.changed.has(entry.file),
    }
  })
}

function symbolLabel(s: SymbolInfo): string {
  if (s.kind === "route") return `${s.name} L${s.line}`
  if (s.kind === "function" || s.kind === "method") return `${s.name}() L${s.line}`
  return `${s.kind} ${s.name} L${s.line}`
}

export function formatRelevant(list: ReadonlyArray<RelevantFile>): string | undefined {
  if (!list.length) return undefined
  const lines = [`Likely relevant (keyword match on paths, symbols and routes; L = line):`]
  for (const r of list) {
    const bits = [r.file + (r.changed ? " (uncommitted changes)" : "")]
    if (r.symbols.length) bits.push(r.symbols.map(symbolLabel).join(", "))
    if (r.tests.length) bits.push(`tests: ${r.tests.join(", ")}`)
    if (r.usedBy.length) bits.push(`used by: ${r.usedBy.join(", ")}`)
    lines.push(`- ${bits.join(" | ")}`)
  }
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// Pre-check
// ---------------------------------------------------------------------------

export interface Precheck {
  readonly level: "clear" | "vague" | "unsure"
  readonly reasons: ReadonlyArray<string>
}

const GENERIC_REF =
  /\b(the|this|that|it'?s?|some)\s+(?:\w+\s+)?(bug|issue|problem|error|thing|stuff|crash|code)\b|\b(it|this|that)\b(?!\s+\w+\s*\()/i

/**
 * A cheap, conservative keyword check that runs before any model turn.
 * "clear": names a real file or symbol and says enough; the evaluation is skipped.
 * "vague": short with nothing concrete; the model gets a hint (on the first prompt only).
 * "unsure": everything else; the model decides.
 */
export function precheck(text: string, index?: Pick<RepoIndex, "files" | "names" | "lowerNames">): Precheck {
  const words = text.trim().split(/\s+/).filter(Boolean)
  const strong: string[] = []
  const weak: string[] = []
  const tokens = text.match(/[\w$./@-]+(?:\(\))?/g) ?? []
  tokens.forEach((raw, position) => {
    const t = raw.replace(/[.,:;]+$/, "").replace(/\(\)$/, "")
    if (t.length > 3 && /[a-z]/i.test(t)) {
      const hit = index
        ? /\/|\.[a-z]{1,5}$/.test(t) &&
          index.files.find((f) => f === t || f.endsWith("/" + t) || f.startsWith(t.replace(/\/$/, "") + "/"))
        : /\.[a-z]{1,5}$/.test(t) && /[\w-]\.[a-z]{1,5}$/.test(t)
      if (hit) {
        strong.push(`names ${t}`)
        return
      }
    }
    const code = /^[a-z]+[A-Z]\w*$|^[A-Z][a-z]+[A-Z]\w*$|^[a-z]+_[a-z_]+$/.test(t) || raw.endsWith("()")
    const capitalised = position > 0 && /^[A-Z][a-z]{2,}$/.test(t)
    if (index && ((code && index.lowerNames.has(t.toLowerCase())) || (capitalised && index.names.has(t)))) {
      strong.push(`names ${t}`)
      return
    }
    if (!index && code && (raw.endsWith("()") || text.includes("`"))) weak.push(`mentions ${t}`)
  })
  if (/\bline\s+\d+\b|:\d+\b/.test(text)) weak.push("gives a line number")
  if (/["'`][^"'`\n]{12,}["'`]/.test(text)) weak.push("quotes a message")
  if (words.length >= 15) weak.push(`${words.length} words`)
  const genericRef = GENERIC_REF.test(text)
  const unique = (list: string[]) => [...new Set(list)]
  if (strong.length && words.length >= 5 && !(genericRef && words.length < 10)) {
    return { level: "clear", reasons: unique(strong) }
  }
  if (!strong.length && !weak.length && words.length <= 8 && (genericRef || keywords(text).length < 2)) {
    const reasons = [`only ${words.length} word${words.length === 1 ? "" : "s"}`, "names no file, symbol or error"]
    if (genericRef) reasons.push("refers to something without saying which")
    return { level: "vague", reasons }
  }
  return { level: "unsure", reasons: unique([...strong, ...weak]) }
}

const GREETING = /^(?:hi|hello|hey|yo|thanks?|thank you|thx|nice|cool|great|good|wow|lol|ok(?:ay)?|yes|yeah|yep|no|nope|sure|done)\b(?:[\s,.!]+\S+){0,3}$/i

function isReply(text: string): boolean {
  const said = text.trim()
  if (OrchestrationExecutive.followUp(said) === "continue" || /^(?:\W*\w{1,2}\W*|con+t+in+u?e?)$/i.test(said)) return true
  return GREETING.test(said) && !/\b(?:fix|add|make|change|remove|build|write|create|update|run)\b/i.test(said)
}

export function precheckHint(result: Precheck): string | undefined {
  if (result.level !== "vague") return undefined
  return `Pre-check (keyword heuristic, not a verdict): this looks vague because it has ${result.reasons.join(", ")}. Check the conversation first; it may already make the request clear.`
}

// ---------------------------------------------------------------------------
// Conventions
// ---------------------------------------------------------------------------

const RULE_FILES =
  /^(AGENTS\.md|CLAUDE\.md|CONTRIBUTING\.md|CONVENTIONS\.md|STYLEGUIDE\.md|\.cursorrules|\.editorconfig|\.github\/copilot-instructions\.md|\.cursor\/rules\/[^/]+|docs\/(CONVENTIONS|STYLE|CONTRIBUTING)[^/]*\.md)$/i
const SCRIPT_NAMES = [
  "test",
  "test:unit",
  "test:e2e",
  "e2e",
  "lint",
  "typecheck",
  "type-check",
  "check",
  "build",
  "format",
  "fmt",
]
const MAKE_TARGETS = new Set(["test", "tests", "check", "lint", "typecheck", "build", "fmt", "format"])

export interface Conventions {
  readonly commands: ReadonlyArray<string>
  readonly rules: ReadonlyArray<string>
  /** workspace package name -> dir, from package.json files */
  readonly packages: ReadonlyMap<string, string>
}

type ReadText = (file: string) => Promise<string | undefined>

const decodeJsonObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.optional(Schema.Unknown),
      scripts: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
      packageManager: Schema.optional(Schema.Unknown),
    }),
  ),
)

/** Reads the project's own commands (package scripts, Makefile, Python, Go, Rust, Deno) and rules files. */
export async function readConventions(files: ReadonlyArray<string>, read: ReadText): Promise<Conventions> {
  const has = (f: string) => files.includes(f)
  const commands: string[] = []
  const packages = new Map<string, string>()
  const pm =
    has("bun.lock") || has("bun.lockb")
      ? "bun"
      : has("pnpm-lock.yaml")
        ? "pnpm"
        : has("yarn.lock")
          ? "yarn"
          : "npm"
  const pkgFiles = files.filter((f) => f.endsWith("package.json") && !f.includes("node_modules/")).slice(0, 60)
  const workspaceLines: string[] = []
  for (const file of pkgFiles) {
    const raw = await read(file)
    if (!raw) continue
    const parsed = decodeJsonObject(raw)
    if (Option.isNone(parsed)) continue
    const json = parsed.value
    const dir = path.posix.dirname(file)
    if (typeof json.name === "string" && dir !== ".") packages.set(json.name, dir)
    const scripts = Object.keys(json.scripts ?? {}).filter((s) => SCRIPT_NAMES.includes(s))
    if (!scripts.length) continue
    const runner = dir === "." && typeof json.packageManager === "string" ? json.packageManager.split("@")[0] : pm
    if (dir === ".") {
      commands.push(...scripts.map((s) => `${s}: \`${runner} run ${s}\``))
      continue
    }
    if (workspaceLines.length < 6) workspaceLines.push(`${dir} (${scripts.join(", ")})`)
  }
  if (workspaceLines.length) {
    commands.push(`package scripts in ${workspaceLines.join(", ")}; run them from that folder with \`${pm} run\``)
  }
  const makefile = files.find((f) => f === "Makefile" || f === "makefile" || f === "GNUmakefile")
  if (makefile) {
    const raw = (await read(makefile)) ?? ""
    const targets = [...raw.matchAll(/^([A-Za-z0-9_-]+)\s*:/gm)]
      .map((m) => m[1])
      .filter((t) => MAKE_TARGETS.has(t))
    commands.push(...[...new Set(targets)].map((t) => `${t}: \`make ${t}\``))
  }
  if (has("justfile") || has("Justfile")) commands.push("recipes: `just --list`")
  if (has("pyproject.toml")) {
    const raw = (await read("pyproject.toml")) ?? ""
    if (/\[tool\.pytest|pytest/.test(raw) || files.some((f) => /(^|\/)test_[^/]+\.py$|_test\.py$/.test(f))) {
      commands.push("test: `pytest`")
    }
    if (/\[tool\.ruff/.test(raw)) commands.push("lint: `ruff check .`")
    if (/\[tool\.mypy/.test(raw)) commands.push("typecheck: `mypy .`")
  }
  if (has("Cargo.toml")) commands.push("test: `cargo test`", "lint: `cargo clippy`")
  if (has("go.mod") || has("go.work")) commands.push("test: `go test ./...`", "lint: `go vet ./...`")
  const deno = files.find((f) => f === "deno.json" || f === "deno.jsonc")
  if (deno) {
    const raw = (await read(deno)) ?? ""
    const tasks = /"tasks"\s*:\s*\{([^}]*)\}/.exec(raw)?.[1] ?? ""
    for (const m of tasks.matchAll(/"([\w:-]+)"\s*:/g)) {
      if (SCRIPT_NAMES.includes(m[1])) commands.push(`${m[1]}: \`deno task ${m[1]}\``)
    }
  }
  const rules = files.filter((f) => RULE_FILES.test(f)).slice(0, 8)
  return { commands: [...new Set(commands)].slice(0, 12), rules, packages }
}

// ---------------------------------------------------------------------------
// Repo map
// ---------------------------------------------------------------------------

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "coverage",
  ".venv",
  "venv",
  "__pycache__",
  ".mypy_cache",
  ".pytest_cache",
  "vendor",
  ".idea",
  ".vscode",
  ".gradle",
  ".dart_tool",
  "Pods",
  ".terraform",
])

const MANIFESTS = new Set([
  "package.json",
  "pnpm-workspace.yaml",
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "yarn.lock",
  "turbo.json",
  "nx.json",
  "lerna.json",
  "deno.json",
  "tsconfig.json",
  "pyproject.toml",
  "requirements.txt",
  "setup.py",
  "Pipfile",
  "Cargo.toml",
  "go.mod",
  "go.work",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "settings.gradle",
  "Gemfile",
  "composer.json",
  "mix.exs",
  "CMakeLists.txt",
  "Makefile",
  "Dockerfile",
  "docker-compose.yml",
  "compose.yaml",
  "pubspec.yaml",
  "Package.swift",
  "AGENTS.md",
  "CLAUDE.md",
  "README.md",
  "opencode.json",
  "opencode.jsonc",
])

const PACKAGE_MANIFEST =
  /(^|\/)(package\.json|Cargo\.toml|go\.mod|pyproject\.toml|pom\.xml|build\.gradle(\.kts)?|composer\.json|pubspec\.yaml)$/

export interface RepoFacts {
  readonly root: string
  readonly files: ReadonlyArray<string>
  readonly truncated?: boolean
  /** display form, e.g. "src/a.ts (M)" */
  readonly changed?: ReadonlyArray<string>
  /** plain paths of changed files */
  readonly changedPaths?: ReadonlyArray<string>
  readonly recent?: ReadonlyArray<string>
  readonly commands?: ReadonlyArray<string>
  readonly rules?: ReadonlyArray<string>
}

function isManifest(file: string): boolean {
  const base = file.split("/").pop() ?? file
  return MANIFESTS.has(base) || base.endsWith(".csproj") || base.endsWith(".sln")
}

function countBy<T>(items: ReadonlyArray<T>, key: (item: T) => string | undefined): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of items) {
    const k = key(item)
    if (k !== undefined) counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  return counts
}

function top(counts: Map<string, number>, n: number): Array<[string, number]> {
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n)
}

function clip(lines: string[], max: number): string {
  const out: string[] = []
  const state = { size: 0 }
  for (const line of lines) {
    if (state.size + line.length + 1 > max) {
      out.push("… (map trimmed)")
      break
    }
    out.push(line)
    state.size += line.length + 1
  }
  return out.join("\n")
}

function ignored(file: string): boolean {
  return file.split("/").some((part) => IGNORED_DIRS.has(part))
}

/** Pure summary of a file list. */
export function summarizeRepo(
  facts: RepoFacts,
  maxChars = 2500,
): { structure: string; hash: string; changes?: string } {
  const files = facts.files.filter((file) => !ignored(file))
  const lines: string[] = [
    `Repo map (prompt-improver, ${files.length}${facts.truncated ? "+" : ""} files, root ${facts.root}). Start research here, then confirm with grep, glob and read.`,
  ]
  if (facts.commands?.length) lines.push(`Commands (use them in Done when): ${facts.commands.join("; ")}`)
  if (facts.rules?.length) lines.push(`Rules files (read them for Constraints): ${facts.rules.join(", ")}`)

  const manifests = files
    .filter(isManifest)
    .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))
  if (manifests.length) {
    const shown = manifests.slice(0, 14)
    const extra = manifests.length > shown.length ? `, +${manifests.length - shown.length} more` : ""
    lines.push(`Manifests and docs: ${shown.join(", ")}${extra}`)
  }

  const packageDirs = [
    ...new Set(
      manifests
        .filter((file) => PACKAGE_MANIFEST.test(file))
        .map((file) => path.posix.dirname(file))
        .filter((dir) => dir !== "."),
    ),
  ].sort()
  if (packageDirs.length) {
    const owner = (file: string) =>
      packageDirs.filter((dir) => file.startsWith(dir + "/")).sort((a, b) => b.length - a.length)[0]
    const perPackage = countBy(files, owner)
    const shown = packageDirs.slice(0, 20).map((dir) => `${dir} (${perPackage.get(dir) ?? 0})`)
    const extra = packageDirs.length > 20 ? `, +${packageDirs.length - 20} more` : ""
    lines.push(`Packages: ${shown.join(", ")}${extra}`)
  }

  const languages = countBy(files, (file) => {
    const base = file.split("/").pop() ?? ""
    const dot = base.lastIndexOf(".")
    return dot > 0 ? base.slice(dot + 1).toLowerCase() : undefined
  })
  if (languages.size) {
    lines.push(
      `File types: ${top(languages, 8)
        .map(([ext, n]) => `${ext} ${n}`)
        .join(", ")}`,
    )
  }

  const topLevel = countBy(files, (file) => (file.includes("/") ? file.split("/")[0] + "/" : file))
  const dirs = top(new Map([...topLevel].filter(([name]) => name.endsWith("/"))), 12)
  const rootFiles = [...topLevel.keys()].filter((name) => !name.endsWith("/")).sort()
  if (dirs.length || rootFiles.length) {
    lines.push("Layout:")
    for (const [dir, n] of dirs) {
      const inside = files.filter((file) => file.startsWith(dir))
      const sub = top(
        countBy(inside, (file) => {
          const rest = file.slice(dir.length)
          return rest.includes("/") ? rest.split("/")[0] + "/" : undefined
        }),
        6,
      )
      const subText = sub.length ? `: ${sub.map(([name, count]) => `${name} ${count}`).join(", ")}` : ""
      lines.push(`- ${dir} ${n} files${subText}`)
    }
    if (rootFiles.length) {
      lines.push(`- root files: ${rootFiles.slice(0, 12).join(", ")}${rootFiles.length > 12 ? ", …" : ""}`)
    }
  }

  const tests = files.filter((file) => TEST_HINT.test(file))
  if (tests.length) {
    const testDirs = top(
      countBy(tests, (file) => path.posix.dirname(file)),
      5,
    ).map(([dir, n]) => `${dir} (${n})`)
    lines.push(`Tests: ${tests.length} files, mostly in ${testDirs.join(", ")}`)
  }

  if (facts.recent?.length) lines.push(`Recently committed: ${facts.recent.slice(0, 12).join(", ")}`)

  const structure = clip(lines, maxChars)
  const hash = createHash("sha1").update(structure).digest("hex").slice(0, 12)
  const changes = facts.changed?.length
    ? `Uncommitted changes right now: ${facts.changed.slice(0, 15).join(", ")}${facts.changed.length > 15 ? `, +${facts.changed.length - 15} more` : ""}`
    : undefined
  return changes ? { structure, hash, changes } : { structure, hash }
}

function run(cmd: string, args: string[], cwd: string, timeout = 4000): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
      resolve(error ? undefined : stdout.toString())
    })
  })
}

const MAX_FILES = 20000
const ALLOWED_DOT_DIRS = new Set([".github", ".opencode", ".cursor"])

async function walk(root: string): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = []
  const queue = [""]
  while (queue.length && files.length < MAX_FILES) {
    const rel = queue.shift()
    if (rel === undefined) break
    const entries = await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => undefined)
    if (!entries) continue
    for (const entry of entries) {
      const child = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        const hidden = entry.name.startsWith(".") && !ALLOWED_DOT_DIRS.has(entry.name)
        if (!IGNORED_DIRS.has(entry.name) && !hidden) queue.push(child)
      }
      if (entry.isFile()) files.push(child)
      if (files.length >= MAX_FILES) break
    }
  }
  return { files, truncated: files.length >= MAX_FILES }
}

export interface CollectOptions {
  /** use git when available (default true) */
  readonly git?: boolean
  /** absolute directories to leave out, such as fixture or plugin folders */
  readonly exclude?: ReadonlyArray<string>
}

/** Leaves out an untracked folder that mostly repeats the project's own files under another name: the originals are listed already. */
function withoutCopies(untracked: string[], status: string, tracked: ReadonlySet<string>): string[] {
  const copies = status
    .split("\n")
    .filter((line) => line.startsWith("?? ") && line.endsWith("/"))
    .map((line) => line.slice(3))
    .filter((folder) => {
      const inside = untracked.filter((file) => file.startsWith(folder))
      return inside.filter((file) => tracked.has(file.slice(folder.length))).length * 2 > inside.length
    })
  return untracked.filter((file) => !copies.some((folder) => file.startsWith(folder)))
}

/** Files of the folders with the most recent commits first, so that a cut in a very large repo keeps the code people work on. */
function activeFirst(files: ReadonlyArray<string>, log: string | undefined): string[] {
  const folder = (file: string) => file.split("/").slice(0, -1).slice(0, 2).join("/")
  const commits = countBy(
    (log ?? "").split("\0").flatMap((commit) => [...new Set(commit.split("\n").filter(Boolean).map(folder))]),
    (name) => name,
  )
  const rank = new Map(files.map((file) => [file, (commits.get(folder(file)) ?? 0) * (isSide(file) ? 0.5 : 1)]))
  return files.toSorted((a, b) => rank.get(b)! - rank.get(a)!)
}

/** Gathers repo facts with git when available, else a bounded directory walk. */
export async function collectRepo(directory: string, options: CollectOptions = {}): Promise<RepoFacts> {
  const keep = (root: string) => {
    const prefixes = (options.exclude ?? [])
      .map((dir) => path.relative(root, dir).split(path.sep).join("/"))
      .filter((rel) => rel && !rel.startsWith(".."))
    return (file: string) => !prefixes.some((p) => file === p || file.startsWith(p + "/"))
  }
  const root =
    options.git === false ? undefined : (await run("git", ["rev-parse", "--show-toplevel"], directory))?.trim()
  if (root) {
    const tracked = await run("git", ["ls-files", "--cached"], root)
    if (tracked !== undefined) {
      const ok = keep(root)
      const untracked = (await run("git", ["ls-files", "--others", "--exclude-standard"], root)) ?? ""
      const status = await run("git", ["status", "--porcelain", "--untracked-files=normal"], root)
      const own = tracked.split("\n").filter(Boolean)
      const all = [...own, ...withoutCopies(untracked.split("\n").filter(Boolean), status ?? "", new Set(own))].filter((file) => ok(file) && !ignored(file))
      const log = await run("git", ["log", "-n", "15", "--name-only", "--pretty=format:"], root)
      const entries = (status ?? "")
        .split("\n")
        .filter(Boolean)
        .map((line) => {
          const code = line.slice(0, 2).trim() || "?"
          const target = line.slice(3).trim().split(" -> ").pop() ?? ""
          return { code, target: target.replace(/^"|"$/g, "") }
        })
        .filter((e) => e.target && ok(e.target))
      const recent = [...new Set((log ?? "").split("\n").map((line) => line.trim()).filter(Boolean))].filter(ok)
      return {
        root,
        files: all.length > MAX_INDEX_FILES ? activeFirst(all, await run("git", ["log", "-n", "300", "--name-only", "--pretty=format:%x00"], root)).slice(0, MAX_FILES) : all,
        truncated: all.length > MAX_FILES,
        changed: entries.map((e) => `${e.target} (${e.code})`),
        changedPaths: entries.map((e) => e.target),
        recent,
      }
    }
  }
  const walked = await walk(directory)
  const ok = keep(directory)
  return { root: directory, files: walked.files.filter(ok), truncated: walked.truncated }
}

// ---------------------------------------------------------------------------
// Repo context with caching
// ---------------------------------------------------------------------------

const MAX_INDEX_FILES = 6000
const MAX_INDEX_BYTES = 256 * 1024

export interface RepoContext {
  readonly facts: RepoFacts
  readonly summary: ReturnType<typeof summarizeRepo>
  readonly index: RepoIndex
}

/** Per-plugin cache: repo context per directory (30 s) and parsed symbols per file (by mtime). */
export class RepoCache {
  private contexts = new Map<string, { at: number; value: Promise<RepoContext | undefined> }>()
  private parsed = new Map<string, { mtime: number; size: number; value: ReturnType<typeof extractSymbols> }>()

  constructor(
    readonly ttlMs = 30_000,
    readonly collect: CollectOptions = {},
  ) {}

  get(
    directory: string,
    options: Pick<Options, "repoMapMaxChars" | "conventions">,
  ): Promise<RepoContext | undefined> {
    const cached = this.contexts.get(directory)
    if (cached && Date.now() - cached.at < this.ttlMs) return cached.value
    const value = this.build(directory, options).catch(() => undefined)
    this.contexts.set(directory, { at: Date.now(), value })
    return value
  }

  private async build(
    directory: string,
    options: Pick<Options, "repoMapMaxChars" | "conventions">,
  ): Promise<RepoContext | undefined> {
    const base = await collectRepo(directory, this.collect)
    if (!base.files.length) return undefined
    const files = base.files.filter((f) => !ignored(f))
    const readText: ReadText = (file) => readFile(path.join(base.root, file), "utf8").catch(() => undefined)
    const conventions = options.conventions
      ? await readConventions(files, readText)
      : { commands: [], rules: [], packages: new Map<string, string>() }
    const facts: RepoFacts = { ...base, commands: conventions.commands, rules: conventions.rules }
    const summary = summarizeRepo(facts, options.repoMapMaxChars)
    const sources = files.filter((f) => language(f) && !/\.min\.js$|\.d\.ts$/.test(f)).toSorted((a, b) => Number(isSide(a)) - Number(isSide(b))).slice(0, MAX_INDEX_FILES)
    const parsed = new Map<string, ReturnType<typeof extractSymbols>>()
    for (let i = 0; i < sources.length; i += 64) {
      await Promise.all(
        sources.slice(i, i + 64).map(async (file) => {
          const abs = path.join(base.root, file)
          const info = await stat(abs).catch(() => undefined)
          if (!info || info.size > MAX_INDEX_BYTES) return
          const known = this.parsed.get(abs)
          if (known && known.mtime === info.mtimeMs && known.size === info.size) {
            parsed.set(file, known.value)
            return
          }
          const content = await readFile(abs, "utf8").catch(() => undefined)
          if (content === undefined) return
          const value = extractSymbols(file, content)
          this.parsed.set(abs, { mtime: info.mtimeMs, size: info.size, value })
          parsed.set(file, value)
        }),
      )
    }
    const index = buildIndex(files, parsed, conventions.packages, base.changedPaths ?? [])
    return { facts, summary, index }
  }
}

// ---------------------------------------------------------------------------
// One prompt, end to end (shared by the plugin and tests)
// ---------------------------------------------------------------------------

export interface PrepareEnv {
  /** folder of the session; no repo context without it */
  readonly directory?: string
  /** first prompt of the session (the vague hint is only given then) */
  readonly firstPrompt?: boolean
  /** session has a parent (subagent) */
  readonly child?: boolean
  readonly cache?: RepoCache
}

/** Builds the marker for one submitted prompt, or undefined when nothing should be stored. */
export async function prepare(text: string, options: Options, env: PrepareEnv = {}): Promise<Marker | undefined> {
  const initialDecision = decide(text, options)
  if (initialDecision === "skip") return undefined
  if (initialDecision === "bypass") return { evaluate: false, decision: initialDecision }
  if (options.skipSubagents && env.child && initialDecision !== "improve-only") return undefined

  // A question is answered, and a greeting, a short reply or "continue" is taken as it is: neither is improved.
  if (initialDecision === "evaluate" && options.precheck && (OrchestrationExecutive.isQuestionOnly(text.trim()) || isReply(text))) return { evaluate: false, decision: "clear" }

  const draft = initialDecision === "improve-only" ? text.trimStart().slice(IMPROVE_ONLY_HEADER.length) : text
  const wantRepo = options.repoMap || options.relevant || options.precheck
  const context = wantRepo && env.directory && !Protected.isHome(env.directory) && path.dirname(path.resolve(env.directory)) !== path.resolve(env.directory) ? await (env.cache ?? new RepoCache()).get(env.directory, options) : undefined

  const result = initialDecision === "evaluate" && options.precheck ? precheck(draft, context?.index) : undefined
  const decision = result?.level === "clear" ? "clear" : initialDecision
  const nudges = decision === "improve-only" ? [] : pickNudges(draft, options.nudges)
  if (decision === "clear") {
    return nudges.length
      ? { evaluate: true, decision, nudges, precheck: result }
      : { evaluate: false, decision, precheck: result }
  }

  const hint = result && env.firstPrompt !== false ? precheckHint(result) : undefined
  const files = options.relevant && context ? findRelevant(draft, context.index, options.relevantMaxFiles) : []
  const relevant = formatRelevant(files)
  const brief = decision === "evaluate" && !hint && new Set(files.map((item) => path.dirname(item.file))).size > 1
  const map = options.repoMap && context && (decision !== "evaluate" || hint || relevant) ? context.summary : undefined
  if (decision === "evaluate" && !hint && !relevant && !nudges.length) return { evaluate: false, decision, ...(result ? { precheck: result } : {}) }
  return {
    evaluate: true,
    decision,
    confirm: options.confirmImproved,
    ...(hint ? { hint } : {}),
    ...(brief ? { brief } : {}),
    ...(relevant ? { relevant } : {}),
    ...(nudges.length ? { nudges } : {}),
    ...(map ? { repo: map } : {}),
    ...(result ? { precheck: result } : {}),
  }
}

// ---------------------------------------------------------------------------
// Skill file
// ---------------------------------------------------------------------------

/** Minimal YAML front matter reader for the bundled SKILL.md (name and description only). */
export function parseSkill(markdown: string): { name: string; description: string; content: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(markdown)
  if (!match) return { name: SKILL_ID, description: "", content: markdown }
  const fields: Record<string, string> = {}
  for (const line of match[1].split(/\r?\n/)) {
    const pair = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (pair) fields[pair[1]] = pair[2].replace(/^["']|["']$/g, "")
  }
  return {
    name: fields.name || SKILL_ID,
    description: fields.description || "",
    content: markdown.slice(match[0].length),
  }
}
