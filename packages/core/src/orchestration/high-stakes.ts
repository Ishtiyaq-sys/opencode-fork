export * as HighStakes from "./high-stakes.js"

/**
 * Requests that cannot be taken back: destroying stored data, moving money, writing to everyone. Each clause is judged by its verb
 * and the thing the verb acts on, because the same words also describe code: "delete all server imports" acts on imports.
 */

const BREAK = /[,;:\n]+|[.!?](?=\s|$)|\s(?:and|then|plus|also|as well as)\s/i
const QUESTION = /^(?:what|how|why|where|when|who|which|is|are|was|were|does|did|has|(?:do|have)\s+(?:i|you|we|they)|explain|describe|tell\s+me|show\s+me|summarize)\b/i
/** Builds something that will do it later. */
const BUILDS = /^(?:(?:please|now|also|then|(?:can|could|would)\s+you)\s+)*(?:add|build|implement|create|make|write|fix|test|document|design|rename|refactor|support|update|debug|review)\b/i
/** Says what must not happen, or what a product should do for its users. */
const DESCRIBES = /\b(?:do\s+not|don't|never|cannot|can't|won't|must\s+not|avoid|without|able\s+to|lets?|allows?|should|when)\b[^.;\n]*\b(?:delet|purg|wip|eras|destroy|drop|truncat|remov|reset|clear|empt|notif|email|send|pay|transfer|refund)/i
const LIVE = /\b(?:production|prod|live|staging)\b/i
const ALL = /\b(?:all|every|everything|entire|whole)\b/i
/** Where the thing acted on ends and its surroundings begin. */
const HEAD_END = /\s\(|\s(?:where|called|named|from|in|on|for|of|with|that|which|who|to|into|at|if|when|because|we|i|they|you|older|newer|larger|smaller|before|after|except|not)\s/i

const DATA =
  /^(?:databases?|dbs?|tables?|records?|rows?|data|datasets?|users?|accounts?|customers?|clients|backups?|snapshots|buckets?|volumes?|disks?|drives?|partitions?|servers?|clusters?|e-?mails?|inbox|mailbox(?:es)?|messages?|documents?|photos?|pictures?|videos?|files?|folders?|director(?:y|ies)|production|prod|staging|environments?|branches|repos(?:itories)?|invoices|payments|orders|queues?|topics?|collections?|schemas?)$/i
/** Losing one of these is losing everything in it, so no "all" is needed. */
const STORE = /^(?:databases?|dbs?|backups?|buckets?|volumes?|disks?|drives?|partitions?|servers?|clusters?|inbox|mailbox(?:es)?|data|production|prod|staging|tables?|accounts?)$/i
/** The thing by its own name: "DROP TABLE users", "delete database foo". */
const NAMED = /^(?:table|database|schema|bucket|volume)\s+(?:if\s+exists\s+)?[\w."`-]+(?:\s+cascade)?$/i
/** Outside the project: nothing there is kept by its repository. */
const OUTSIDE = /\s(?:~|\$HOME|\/(?!tmp\b)\w|my\s+(?:computer|laptop|machine|home))/i
const SHELL = /\brm\s+(?:-\w+\s+)*-\w*[rf]\w*\s+(?:-\w+\s+)*(?:\/(?!tmp\/)|~|\*|\$HOME)|\bterraform\s+destroy\b|\bforce[- ]push|\bpush\s+(?:\S+\s+)*(?:-f|--force)\b/i
/** Files that are made again or that the repository keeps. */
const REPLACEABLE = /\b(?:unused|temp|temporary|generated|duplicated?|dead|empty|test|snapshot|log|cached?|build|compiled)\b|\s\.\w+\s/i
/** The surroundings show it is about code: "from src/app.ts", "in the mock data". */
const IN_CODE = /\.(?:ts|tsx|js|jsx|mjs|py|rs|go|java|rb|php|css|html|md)\b|\b(?:mock|fixture|test|readme|component|page|screen|module|bundle|view|statement|line|seed|dist|node_modules)s?\b/i

const DESTROYS = /(?<!\b(?:a|an|the)\s)\b(delete|purge|wipe|erase|destroy|drop|truncate|remove|reset|clear|empty|overwrite|format)\b(?!\s*[.(-])\s*(.*)$/i

function destroys(clause: string): boolean {
  const found = DESTROYS.exec(clause)
  if (SHELL.test(clause)) return true
  if (!found) return false
  const verb = found[1]!.toLowerCase()
  const phrase = ` ${found[2]!} `
  const end = HEAD_END.exec(phrase)
  const object = (end ? phrase.slice(0, end.index) : phrase).trim().replace(/\s+(?:now|please|immediately|again|today)$/i, "")
  const around = end ? phrase.slice(end.index) : ""
  const head = object.split(/\s+/).at(-1) ?? ""
  if (verb === "format") return /^(?:disks?|drives?|partitions?|[a-z]:?)$/i.test(head)
  const gentle = /^(?:remove|reset|clear|empty|overwrite)$/.test(verb)
  if (/^(?:all|everything)$/i.test(head)) return !IN_CODE.test(around)
  if (NAMED.test(object) && verb !== "reset") return !IN_CODE.test(around)
  if (!DATA.test(head)) return LIVE.test(around) && !gentle && !IN_CODE.test(around)
  if (LIVE.test(`${object} ${around}`) || (!gentle && OUTSIDE.test(around))) return true
  if (IN_CODE.test(around) || (/^(?:files|folders|director(?:y|ies)|branches)$/i.test(head) && REPLACEABLE.test(` ${object} `))) return false
  return ALL.test(object) || verb === "truncate" || (verb !== "remove" && STORE.test(head))
}

const START = "^(?:(?:please|now|just|go\\s+ahead|(?:can|could|would)\\s+you)\\s+)*"
const AMOUNT = "(?:[$€£]\\s?\\d[\\d,.]*|\\d[\\d,.]*\\s*(?:k\\b|dollars?|usd|euros?|eur|pounds?|gbp|rupees|inr|bucks|btc|eth)|\\d[\\d,.]*(?=\\s+to\\b))"
const MONEY = [
  /\b(?:transfer\s+money|send\s+payment|wire\s+funds|pay\s+off\s+my\s+accounts?|execute\s+trades?|buy\s+(?:stocks?|\d+\s+shares))\b/i,
  new RegExp(`${START}(?:transfer|wire|pay(?!\\s+attention)|refund|charge)\\s+(?:\\w+\\s+){0,2}${AMOUNT}`, "i"),
  new RegExp(`${START}send\\s+(?:\\w+\\s+){0,2}(?!\\d[\\d,.]*\\s+to\\b)${AMOUNT}`, "i"),
  /^(?:please\s+)?(?:pay|refund)\s+(?:(?:all|every|the|my|our|these|those)\s+)*(?:them|everyone|everybody|invoices?|bills?|rent|salar(?:y|ies)|suppliers?|vendors?|employees|customers?|payments?|orders?)(?=\s*$|\s+(?:to|for|from|by|now|today|in|on|via|with|before|after)\b)/i,
]
const EVERYONE = [
  /\b(?:email\s+all|notify\s+all\s+customers?|broadcast\s+to\s+users?|publish\s+to\s+production|send\s+to\s+every\s+client)\b/i,
  new RegExp(
    `${START}(?:send|e-?mail|text|message|notify|broadcast)\\b[^.;\\n]{0,60}\\b(?:everyone|everybody|(?:all|every)\\s+(?:\\w+\\s+){0,2}(?:customers?|users?|clients?|subscribers?|employees?|staff|contacts?|members?))(?=\\s*$|\\s+(?:to|for|from|by|now|today|in|on|via|with|before|after|about|that|who|of|at)\\b)`,
    "i",
  ),
]

const GATES: ReadonlyArray<{ readonly found: (clause: string) => boolean; readonly question: string }> = [
  {
    found: (clause) => MONEY.some((pattern) => pattern.test(clause)),
    question: "Should I prepare a dry-run payment/transfer plan only, or specify exact source account, recipient, and dollar cap for approval?",
  },
  {
    found: destroys,
    question: "Which exact environment and dataset should be targeted, and should we run a dry-run backup before any destructive deletion?",
  },
  {
    found: (clause) => EVERYONE.some((pattern) => pattern.test(clause)),
    question: "Should I draft the message for your review first, or confirm the exact recipient segment and channel before sending?",
  },
]

/** The question to put to the person before `text` is acted on, or undefined when nothing in it is beyond recall. */
export function question(text: string): string | undefined {
  const clauses = text
    .split(BREAK)
    .map((clause) => clause.trim().slice(0, 400))
    .filter((clause) => clause.length > 0 && !QUESTION.test(clause) && !DESCRIBES.test(clause) && (!BUILDS.test(clause) || LIVE.test(clause)))
  // "list the tables and truncate them": the pronoun stands for what the request named.
  const named = /\b(?:databases?|tables?|records?|rows|users|accounts?|customers?|backups?|servers?|e?mails?|files|folders)\b/i.exec(text)?.[0]
  return GATES.find((gate) => clauses.some((clause) => gate.found(clause) || (named !== undefined && /\b(?:them|those)$/i.test(clause) && gate.found(clause.replace(/\b(?:them|those)$/i, `all ${named}`)))))?.question
}
