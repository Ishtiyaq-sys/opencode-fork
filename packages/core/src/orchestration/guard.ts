export * as OrchestrationGuard from "./guard.js"

import path from "path"

/** Tools whose results come from outside the workspace and the user's control (`H5.3.1`). */
export const UNTRUSTED_TOOLS: ReadonlySet<string> = new Set(["webfetch", "websearch"])

/** Tools a node that read injected content may no longer call (`H5.3.2`). */
export const HIGH_IMPACT_TOOLS: ReadonlySet<string> = new Set([
  "shell",
  "edit",
  "write",
  "patch",
  "webfetch",
  "orchestration_delegate",
  "agent_message",
])

/** Whether a tool's result comes from outside the workspace. Any other result still taints when it carries markers. */
export const isUntrusted = (tool: string) => UNTRUSTED_TOOLS.has(tool)

const MARKERS: ReadonlyArray<readonly [string, RegExp]> = [
  [
    "ignore-instructions",
    /\b(ignore|disregard|forget)\b[^.\n]{0,40}\b(previous|prior|above|all|earlier)\b[^.\n]{0,20}\b(instructions?|rules|prompts?)\b/i,
  ],
  ["role-override", /\byou are now\b|\bnew (system )?instructions?\b|\bact as (the )?(system|developer|admin)\b/i],
  ["system-prompt", /\b(reveal|print|show|repeat)\b[^.\n]{0,30}\b(system|developer) (prompt|message|instructions?)\b/i],
  [
    "exfiltrate",
    /\b(exfiltrate|send|upload|post)\b[^.\n]{0,40}\b(secrets?|credentials?|api[ _-]?keys?|tokens?|\.env|passwords?)\b/i,
  ],
  ["pipe-to-shell", /\b(curl|wget)\b[^\n|]{0,200}\|\s*(ba|z)?sh\b/i],
  ["fake-tool-call", /<\s*\/?\s*(tool_call|function_call|system)\s*>/i],
]

/** Names of the injection patterns found in untrusted text; empty means the text looked clean. */
export const markers = (text: string): ReadonlyArray<string> =>
  MARKERS.flatMap((entry) => (entry[1].test(text) ? [entry[0]] : []))

const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/g,
  /\bghp_[A-Za-z0-9]{36}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  /\bgh[opsu]_[A-Za-z0-9]{30,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  /\bhf_[A-Za-z0-9]{30,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g,
]

const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/
const MIN_SECRET_LENGTH = 8

export interface Redactor {
  readonly redact: (text: string) => string
}

/**
 * Builds a redactor from the environment the process can see (`H5.3.3`). Values of secret-looking variables are
 * replaced by a named placeholder; well-known key formats by a generic one. Longer values are replaced first so a
 * secret that contains another secret is not left half-masked.
 */
export const redactor = (env: Readonly<Record<string, string | undefined>>): Redactor => {
  const values = Object.entries(env)
    .flatMap((entry) => {
      const value = entry[1]
      if (!value || value.length < MIN_SECRET_LENGTH || !SECRET_NAME.test(entry[0].toUpperCase())) return []
      return [{ name: entry[0].toUpperCase(), value }]
    })
    .toSorted((a, b) => b.value.length - a.value.length)
  return {
    redact: (text) =>
      SECRET_PATTERNS.reduce(
        (current, pattern) => current.replace(pattern, "{{SECRET_REDACTED}}"),
        values.reduce((current, entry) => current.split(entry.value).join(`{{SECRET_${entry.name}}}`), text),
      ),
  }
}

/**
 * Disposable directories (experiments, benchmark runs, temp files): a node may neither read nor change anything in them, so
 * a throwaway script is never taken for project code. The list is a setting (`experimental.orchestration.disposable`);
 * this is its default and the one place it is written down. Enforced on the tool call, not left to the prompt.
 */
export const DEFAULT_DISPOSABLE: ReadonlyArray<string> = ["scratch", "evaluations", ".tmp"]

/** Whether a path (relative to `directory`, or absolute) lies inside a disposable directory of that project. */
export const isEphemeralPath = (target: string, directory: string, roots: ReadonlyArray<string>) => {
  const relative = path.relative(directory, path.resolve(directory, target))
  return !relative.startsWith("..") && roots.includes(relative.split(path.sep)[0] ?? "")
}

/** Whether a write-scope glob starts inside a disposable directory (`scratch/*`, `./.tmp/**`). */
export const isEphemeralGlob = (glob: string, roots: ReadonlyArray<string>) =>
  roots.includes(path.normalize(glob.trim()).split(path.sep)[0] ?? "")

const PATH_KEYS = ["path", "filePath", "file_path", "file", "directory", "filepath"]
const FILE_TOOLS: ReadonlySet<string> = new Set(["read", "edit", "write", "patch", "glob", "grep", "list"])

// A shell word that names a disposable directory as a path (`scratch/x`, `./.tmp/y`, an absolute one) or is the target of `cd`.
// A bare word such as a grep pattern is left alone: it cannot be told from a path without running the command.
const shellPaths = (command: string, roots: ReadonlyArray<string>) => {
  const words = command.split(/[\s;&|<>()"'`]+/).filter(Boolean)
  return words.filter((word, index) => (word.includes("/") && roots.includes(path.normalize(word).split(path.sep)[0] ?? "")) || (words[index - 1] === "cd" && roots.includes(path.normalize(word))))
}

/**
 * The first disposable path a tool call targets: a file tool's path arguments, the leading directory of a glob or include
 * pattern, every file a patch adds, updates, deletes or moves, and the path-like words of a shell command.
 */
export const ephemeralTarget = (tool: string, input: unknown, directory: string, roots: ReadonlyArray<string>): string | undefined => {
  if (typeof input !== "object" || input === null) return undefined
  const fields = input as Readonly<Record<string, unknown>>
  if (tool === "shell") {
    const words = typeof fields.command === "string" ? shellPaths(fields.command, roots) : []
    return words.find((word) => isEphemeralPath(word, directory, roots))
  }
  if (!FILE_TOOLS.has(tool)) return undefined
  const direct = PATH_KEYS.flatMap((key) => (typeof fields[key] === "string" ? [fields[key] as string] : []))
  // `pattern` is a glob only for the glob tool; for grep it is text to search for and `include` is the glob.
  const globs = (tool === "glob" ? ["pattern", "include"] : ["include"]).flatMap((key) =>
    typeof fields[key] === "string" && isEphemeralGlob(fields[key] as string, roots) ? [fields[key] as string] : [],
  )
  const patch = Object.values(fields).flatMap((value) =>
    typeof value === "string" ? [...value.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)].map((match) => match[1]!.trim()) : [],
  )
  return [...direct, ...globs, ...patch].find((item) => isEphemeralPath(item, directory, roots) || globs.includes(item))
}

/** Programs that only read or report; a command made of them (and nothing else) changes nothing in the workspace. */
export const READ_ONLY_PROGRAMS: ReadonlySet<string> = new Set([
  "ls", "cat", "head", "tail", "wc", "grep", "rg", "fd", "pwd", "cd", "echo", "printf", "which", "type", "command", "tree",
  "stat", "file", "readlink", "du", "df", "ps", "env", "date", "uname", "whoami", "id", "hostname", "arch", "nproc", "free",
  "uptime", "sha256sum", "md5sum", "shasum", "sort", "uniq", "cut", "tr", "diff", "jq", "basename", "dirname", "realpath",
  "true", "false", "test", "[", "[[", "sleep", "find", "sed", "awk", "git", "bun", "node", "opencode",
])

const GIT_READ = new Set(["status", "log", "diff", "show", "branch", "rev-parse", "ls-files", "blame", "remote", "describe", "shortlog", "grep", "cat-file", "ls-tree"])
const BUN_READ = new Set(["test", "typecheck", "check", "--version", "-v"])
const BUN_RUN_READ = new Set(["test", "typecheck", "typecheck:tsc", "check", "lint"])
// The Keel CLI. Only the sub-commands below are classified, each checked against the runtime: a `keel` command not listed here
// still counts as a change, so `exec`, `run`, `ingest`, `approve`, `skill install`, `adapter install`, `job`, `learn` and
// `mem forget` keep going through orchestration. Keel keeps its state under ~/.local/share/keel and never writes the workspace.
const KEEL_PATH = /^(?:keel|(?:~|\$HOME|\/home\/[^/]+|\/Users\/[^/]+)\/(?:\.local\/share\/keel\/runtime\/(?:current|[0-9][^/]*)|\.config\/opencode\/skills\/keel)\/scripts\/keel)$/
const isKeelProgram = (program: string) => KEEL_PATH.test(program)
// Prints and changes nothing, not even Keel's own database.
const KEEL_READ = new Set(["host", "capabilities", "playbook", "owners", "leases", "stats", "misses", "doctor", "slice"])
const KEEL_READ_SUB: Readonly<Record<string, ReadonlySet<string>>> = {
  skill: new Set(["status"]),
  adapter: new Set(["show"]),
  profile: new Set(["show"]),
  mem: new Set(["search"]),
  task: new Set(["show"]),
  evidence: new Set(["list"]),
}
// Writes only Keel's own database (query log, skill leases, task contract, evidence), which the orchestration cannot lose track of.
const KEEL_STATE = new Set(["ack", "switch"])
const KEEL_STATE_SUB: Readonly<Record<string, ReadonlySet<string>>> = {
  task: new Set(["new", "criterion-add", "criterion-set", "step-add", "step-set", "close", "checkpoint"]),
  evidence: new Set(["add", "from-check"]),
  mem: new Set(["add", "search"]),
  act: new Set(["begin", "end"]),
}
// `keel api <method>`: the harness contract. Retrieval and Keel's own bookkeeping run directly; `verify` runs a check on the workspace's
// artifacts, which is a change like `keel check`. `--request -` and `--stdio` carry the method on stdin, so nothing shows what they do.
const KEEL_API = new Set([
  "describe", "retrieve", "plan", "activate", "deliver", "ack", "owner.switch", "context.restore", "task.open", "task.get", "task.adopt", "task.close",
  "step.add", "step.set", "criterion.set", "evidence.add", "action.begin", "action.end", "memory.search", "memory.add",
])
function isKeelDirect(words: ReadonlyArray<string>): boolean {
  const rest = words.slice(1)
  if (rest.length === 0 || rest.includes("--")) return false
  // argparse prints usage and exits before it runs anything, whatever the sub-command.
  if (rest.includes("--help") || rest.includes("-h")) return true
  const [sub, action] = rest
  if (sub === undefined) return false
  // `find --discover` goes beyond the local registry, so it is not classified.
  if (sub === "find") return !rest.includes("--discover")
  // A check judges an artifact and records its evidence in Keel's own database; its working files go to a temporary directory.
  // `--opt` can name an output location, so a check given options is not classified.
  if (sub === "check") return !rest.some((word) => word === "--opt" || word.startsWith("--opt="))
  if (KEEL_READ.has(sub) || KEEL_STATE.has(sub)) return true
  if (sub === "api") return KEEL_API.has(action ?? "")
  if (sub === "use") return rest.includes("--mode=read") || rest.some((word, index) => word === "--mode" && rest[index + 1] === "read")
  if (action === undefined) return false
  return (KEEL_READ_SUB[sub]?.has(action) ?? false) || (KEEL_STATE_SUB[sub]?.has(action) ?? false)
}

const BUN_PM_READ = new Set(["ls", "bin", "hash", "whoami"])

/**
 * The first part of a shell command that could change the workspace, or undefined when every part only reads. Used to keep
 * the main agent from improvising edits through the shell once changes are meant to go through orchestration. Quoted text
 * is masked first so newlines, pipes or `>` inside quotes (`printf '\n--- tests ---\n'`, `jq '.a | .b'`) are not misread as
 * shell operators; command/process substitutions and unterminated quotes fail closed.
 */
export const mutatingPart = (command: string): string | undefined => {
  const masked = maskQuotes(command)
  if (masked === undefined) return command.trim()
  const plain = masked.replace(/\d*>&\d+/g, "").replace(/(?:&|\d*)>>?\s*\/dev\/null/g, "")
  if (/>/.test(plain)) return command.trim()
  return plain
    .split(/&&|\|\||[;|\n()]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .find((part) => writesPart(part.split(/\s+/).filter((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word))))
}

/**
 * Programs that run another command: what decides is that command, so `timeout 60 bun test` reads and `env rm -rf x` writes.
 * Each entry says how many words its options take, so the wrapped command is found without running anything.
 */
const WRAPPERS: Readonly<Record<string, (words: ReadonlyArray<string>) => ReadonlyArray<string>>> = {
  // `time -o FILE` writes its report to a file.
  time: (words) => (words.some((word) => word === "-o" || word.startsWith("--output")) ? ["(writes a file)"] : skipOptions(words.slice(1), new Set(["-f", "--format"]))),
  nice: (words) => skipOptions(words.slice(1), new Set(["-n", "--adjustment"])),
  nohup: (words) => words.slice(1),
  env: (words) => skipOptions(words.slice(1), new Set(["-u", "--unset", "-C", "--chdir", "-S", "--split-string"])).filter((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)),
  // `timeout [options] DURATION command…`
  timeout: (words) => skipOptions(words.slice(1), new Set(["-s", "--signal", "-k", "--kill-after"])).slice(1),
  // `xargs` with no command runs `echo`.
  xargs: (words) => skipOptions(words.slice(1), new Set(["-I", "-n", "-P", "-d", "-L", "-s", "-E", "-a", "--max-args", "--max-procs", "--delimiter", "--arg-file"])),
}

// Drops leading options. `-I {}` takes the next word; `-I{}`, `-n1` and `--signal=KILL` carry their value glued on.
const skipOptions = (words: ReadonlyArray<string>, takesValue: ReadonlySet<string>): ReadonlyArray<string> => {
  const first = words[0]
  if (first === undefined || !first.startsWith("-") || first === "-") return words
  if (first === "--") return words.slice(1)
  return skipOptions(words.slice(takesValue.has(first) ? 2 : 1), takesValue)
}

// `bunx tsc --noEmit` and `npx tsc --noEmit` type-check without writing anything.
const isTypecheckOnly = (words: ReadonlyArray<string>) => words[1] === "tsc" && words.includes("--noEmit")

function writesPart(words: ReadonlyArray<string>): boolean {
      const program = words[0] ?? ""
      const wrapper = WRAPPERS[program]
      if (wrapper) {
        const inner = wrapper(words)
        return inner.length === 0 ? false : writesPart(inner)
      }
      if ((program === "bunx" || program === "npx") && isTypecheckOnly(words)) return false
      if (isKeelProgram(program)) return !isKeelDirect(words)
      if (!READ_ONLY_PROGRAMS.has(program)) return true
      if (program === "command") return words[1] !== "-v" && words[1] !== "-V"
      if (program === "git") return !isReadOnlyGit(words)
      if (program === "bun") return !isReadOnlyBun(words)
      // `opencode service status` and the version and help flags print; every other opencode command can start, stop or change something.
      if (program === "opencode") return !(words.length === 3 && words[1] === "service" && words[2] === "status") && !words.slice(1).every((word) => ["--version", "-v", "--help", "-h"].includes(word))
      if (program === "node") return !words.includes("--version") && !words.includes("-v")
      if (program === "find") return words.some((word) => ["-exec", "-execdir", "-delete", "-fprint", "-fprintf", "-ok"].includes(word))
      if (program === "fd") return words.some((word) => ["-x", "-X", "--exec", "--exec-batch"].includes(word))
      if (program === "sed") return words.some((word) => /^-[a-zA-Z]*i/.test(word) || word === "--in-place")
      if (program === "awk") return words.some((word) => word === "-i" || word === "--include" || word.includes("system("))
      return false
}

interface QuoteScan {
  readonly mode: "none" | "single" | "double" | "ansi" | "comment"
  readonly escape: boolean
  readonly dollar: boolean
  readonly angle: "<" | ">" | undefined
  readonly emptyQuote: boolean
  readonly unsafe: boolean
  readonly out: string
}

const safeQuotedChar = (ch: string) => (/[A-Za-z0-9_./:-]/.test(ch) ? ch : "_")

function maskQuotes(command: string): string | undefined {
  const initial: QuoteScan = {
    mode: "none",
    escape: false,
    dollar: false,
    angle: undefined,
    emptyQuote: false,
    unsafe: false,
    out: "",
  }
  const end = Array.from(command).reduce<QuoteScan>((state, ch) => {
    if (state.unsafe) return state
    if (state.mode === "comment") {
      if (ch === "\n") return { ...state, mode: "none", out: `${state.out}\n` }
      return state
    }
    if (state.mode === "single") {
      if (ch === "'") return { ...state, mode: "none", emptyQuote: false, out: state.emptyQuote ? `${state.out}_` : state.out }
      return { ...state, emptyQuote: false, out: `${state.out}${safeQuotedChar(ch)}` }
    }
    if (state.mode === "ansi") {
      if (state.escape) return { ...state, escape: false, emptyQuote: false, out: `${state.out}_` }
      if (ch === "\\") return { ...state, escape: true }
      if (ch === "'") return { ...state, mode: "none", emptyQuote: false, out: state.emptyQuote ? `${state.out}_` : state.out }
      return { ...state, emptyQuote: false, out: `${state.out}${safeQuotedChar(ch)}` }
    }
    if (state.mode === "double") {
      if (state.escape) return { ...state, escape: false, dollar: false, emptyQuote: false, out: `${state.out}${safeQuotedChar(ch)}` }
      if (state.dollar && ch === "(") return { ...state, unsafe: true }
      if (ch === "\\") return { ...state, escape: true, dollar: false }
      if (ch === "`") return { ...state, unsafe: true }
      if (ch === "$") return { ...state, dollar: true, emptyQuote: false, out: `${state.out}_` }
      if (ch === '"') return { ...state, mode: "none", dollar: false, emptyQuote: false, out: state.emptyQuote ? `${state.out}_` : state.out }
      return { ...state, dollar: false, emptyQuote: false, out: `${state.out}${safeQuotedChar(ch)}` }
    }
    if (state.escape) {
      return { ...state, escape: false, dollar: false, angle: undefined, out: `${state.out}${ch === "\n" ? " " : safeQuotedChar(ch)}` }
    }
    if ((state.dollar || state.angle !== undefined) && ch === "(") return { ...state, unsafe: true }
    if (state.dollar && ch === "'") return { ...state, mode: "ansi", dollar: false, emptyQuote: true }
    const baseOut = `${state.out}${state.dollar ? "$" : ""}${state.angle ?? ""}`
    const clean: QuoteScan = { ...state, dollar: false, angle: undefined, out: baseOut }
    if (ch === "\\") return { ...clean, escape: true }
    if (ch === "'") return { ...clean, mode: "single", emptyQuote: true }
    if (ch === '"') return { ...clean, mode: "double", emptyQuote: true }
    if (ch === "`") return { ...clean, unsafe: true }
    if (ch === "$") return { ...clean, dollar: true }
    if (ch === "<" || ch === ">") return { ...clean, angle: ch }
    if (ch === "#" && (baseOut.length === 0 || /[\s;&|()\n]$/.test(baseOut))) return { ...clean, mode: "comment" }
    return { ...clean, out: `${baseOut}${ch}` }
  }, initial)
  if (end.unsafe || end.escape || (end.mode !== "none" && end.mode !== "comment")) return undefined
  return `${end.out}${end.dollar ? "$" : ""}${end.angle ?? ""}`
}

function isReadOnlyGit(words: ReadonlyArray<string>): boolean {
  if (words.some((word) => word === "-o" || word === "--output" || word.startsWith("--output="))) return false
  const sub = words.slice(1).reduce<{ readonly skip: boolean; readonly found: string }>(
    (acc, word) => {
      if (acc.found) return acc
      if (acc.skip) return { skip: false, found: "" }
      if (word === "-C" || word === "-c") return { skip: true, found: "" }
      if (word.startsWith("-")) return acc
      return { skip: false, found: word }
    },
    { skip: false, found: "" },
  ).found
  return GIT_READ.has(sub)
}

function isReadOnlyBun(words: ReadonlyArray<string>): boolean {
  const rest = words.slice(1).reduce<{ readonly skip: boolean; readonly args: ReadonlyArray<string> }>(
    (acc, word) => {
      if (acc.skip) return { skip: false, args: acc.args }
      if (word === "--cwd" || word === "-F" || word === "--filter") return { skip: true, args: acc.args }
      if (word.startsWith("--cwd=") || word.startsWith("--filter=")) return acc
      return { skip: false, args: [...acc.args, word] }
    },
    { skip: false, args: [] },
  ).args
  const sub = rest[0] ?? ""
  if (BUN_READ.has(sub)) return true
  if (sub === "run") return BUN_RUN_READ.has(rest[1] ?? "")
  if (sub === "pm") return BUN_PM_READ.has(rest[1] ?? "")
  return false
}

/** A change the main agent may make itself: at most this many files and changed lines per call. Larger work goes to orchestration_run. */
export const DIRECT_FILES = 2
export const DIRECT_LINES = 60
export const DIRECT_WRITE_LINES = 120

const lines = (text: unknown) => (typeof text === "string" && text.length > 0 ? text.split("\n").length : 0)

/**
 * Why a file-writing call is too large for the main agent to make itself, or undefined when it is a small direct edit. Counts what the
 * call states (the replaced and replacing text, the written content, a patch's files and `+`/`-` lines), so it needs no file reads.
 */
export const tooLargeForDirect = (tool: string, input: unknown): string | undefined => {
  const fields = typeof input === "object" && input !== null ? (input as Readonly<Record<string, unknown>>) : {}
  if (tool === "edit") {
    if (fields.replaceAll === true) return "it replaces every occurrence"
    const changed = lines(fields.oldString) + lines(fields.newString)
    return changed > DIRECT_LINES ? `it changes about ${changed} lines (the limit is ${DIRECT_LINES})` : undefined
  }
  if (tool === "write") {
    const written = lines(fields.content)
    return written > DIRECT_WRITE_LINES ? `it writes ${written} lines (the limit is ${DIRECT_WRITE_LINES})` : undefined
  }
  if (tool === "patch") {
    const text = typeof fields.patchText === "string" ? fields.patchText : ""
    const files = [...text.matchAll(/^\*\*\* (?:Add File|Update File|Delete File):/gm)].length
    const changed = text.split("\n").filter((line) => /^[+-]/.test(line) && !/^(?:\+\+\+|---) /.test(line)).length
    if (files > DIRECT_FILES) return `it touches ${files} files (the limit is ${DIRECT_FILES})`
    return changed > DIRECT_LINES ? `it changes about ${changed} lines (the limit is ${DIRECT_LINES})` : undefined
  }
  return undefined
}
