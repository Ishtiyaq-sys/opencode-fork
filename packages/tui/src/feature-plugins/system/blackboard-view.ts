import type { OrchestrationBlackboardItemView } from "@opencode/client"

/**
 * How the Blackboard reads for a person: what the notes are about, in the words of that work. The kind of work is told
 * from the notes themselves, so a research project shows evidence and open questions where a code project shows code
 * facts and things to test. Only the words and the order change; every note is always shown.
 */
type Item = Pick<OrchestrationBlackboardItemView, "kind" | "key" | "scope" | "summary" | "status" | "verified" | "confidence" | "timeUpdated">
export type View = "topic" | "stage" | "day"
export const VIEWS: ReadonlyArray<{ readonly id: View; readonly label: string }> = [
  { id: "topic", label: "By topic" },
  { id: "stage", label: "By stage" },
  { id: "day", label: "By day" },
]

type Kind = OrchestrationBlackboardItemView["kind"]
type Work = { readonly name: string; readonly words: RegExp; readonly labels: Readonly<Record<Kind, string>>; readonly stages: ReadonlyArray<Kind> }
const GENERAL: Work = {
  name: "General work",
  words: /(?!)/g,
  labels: { fact: "Known", finding: "Found", assumption: "To check", decision: "Decided", artifact_ref: "File" },
  stages: ["decision", "assumption", "finding", "fact", "artifact_ref"],
}
const WORK: ReadonlyArray<Work> = [
  { ...GENERAL, name: "Software", words: /\b(?:code|test|tests|typecheck|build|bug|api|endpoint|function|module|commit|server|component|database|deploy|refactor|frontend|backend)\b/gi, labels: { ...GENERAL.labels, fact: "Code fact", assumption: "To test" }, stages: ["decision", "assumption", "finding", "fact", "artifact_ref"] },
  { ...GENERAL, name: "Research", words: /\b(?:source|sources|evidence|study|paper|cited|citation|compare|comparison|survey|published|claim|provenance|benchmark|research)\b/gi, labels: { ...GENERAL.labels, fact: "Evidence", assumption: "Open question", decision: "Conclusion" }, stages: ["decision", "finding", "assumption", "fact", "artifact_ref"] },
  { ...GENERAL, name: "Finance", words: /\b(?:revenue|cost|costs|budget|forecast|margin|cash|invoice|tax|profit|financial|valuation|quarter|expense)\b/gi, labels: { ...GENERAL.labels, fact: "Figure", assumption: "Assumption", decision: "Decision" }, stages: ["fact", "assumption", "finding", "decision", "artifact_ref"] },
  { ...GENERAL, name: "Writing", words: /\b(?:draft|chapter|article|audience|tone|headline|copy|blog|letter|outline|paragraph|editor)\b/gi, labels: { ...GENERAL.labels, fact: "Brief", assumption: "To confirm" }, stages: ["fact", "decision", "assumption", "finding", "artifact_ref"] },
  { ...GENERAL, name: "Design", words: /\b(?:layout|colour|color|typography|mockup|wireframe|logo|brand|visual|animation|palette|font)\b/gi, labels: { ...GENERAL.labels, fact: "Constraint", decision: "Chosen" }, stages: ["decision", "fact", "assumption", "finding", "artifact_ref"] },
  { ...GENERAL, name: "Planning", words: /\b(?:deadline|milestone|schedule|meeting|stakeholder|timeline|owner|launch|agenda|priority)\b/gi, labels: { ...GENERAL.labels, fact: "Fixed", assumption: "To confirm", decision: "Agreed" }, stages: ["decision", "assumption", "fact", "finding", "artifact_ref"] },
]

export const workOf = (items: ReadonlyArray<Pick<Item, "summary" | "key">>): Work => {
  const text = items.map((item) => `${item.key.replace(/[-_/]/g, " ")} ${item.summary}`).join("\n")
  const [best] = WORK.map((work) => ({ work, hits: text.match(work.words)?.length ?? 0 })).toSorted((a, b) => b.hits - a.hits)
  return best && best.hits >= 3 ? best.work : GENERAL
}

const plain = (text: string) => {
  const words = text.replace(/[-_]+/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The first part of `topic/note`; a note without one belongs to its scope. */
export const topicOf = (item: Pick<Item, "key" | "scope">) => {
  const parts = item.key.split("/").filter(Boolean)
  return plain(parts.length > 1 ? parts[0]! : /^(?:project|global|run|session)?(?::.*)?$/.test(item.scope) ? "General notes" : item.scope.replace(/^\w+:/, ""))
}

/** The note in one line; one written without a summary is named by its key. */
export const titleOf = (item: Pick<Item, "summary" | "key">) => item.summary.replace(/\s+/g, " ").trim() || plain(item.key.split("/").at(-1) ?? item.key)

export const sureness = (item: Pick<Item, "status" | "verified" | "confidence">) =>
  item.status === "disputed" ? "disputed" : item.verified ? "checked" : item.confidence >= 0.9 ? "very sure, not checked" : item.confidence >= 0.7 ? "fairly sure, not checked" : "unsure"

const DAY = 86_400_000
const dayOf = (time: number, now: number) => {
  const start = (value: number) => new Date(value).setHours(0, 0, 0, 0)
  const days = Math.round((start(now) - start(time)) / DAY)
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : new Date(time).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })
}

export const ago = (time: number, now: number) => {
  const minutes = Math.max(0, Math.floor((now - time) / 60_000))
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} h ago` : `${Math.floor(minutes / 1440)} d ago`
}

export interface Group<T> {
  readonly title: string
  readonly items: ReadonlyArray<T>
  readonly open: number
}

export const groups = <T extends Item>(items: ReadonlyArray<T>, view: View, now: number, work = workOf(items)): ReadonlyArray<Group<T>> => {
  const titled = view === "topic" ? topicOf : view === "stage" ? (item: T) => work.labels[item.kind] : (item: T) => dayOf(item.timeUpdated, now)
  const made = [...Map.groupBy(items, titled)].map(([title, list]) => ({ title, items: list, open: list.filter((item) => item.kind === "assumption" || item.status === "disputed").length }))
  if (view !== "stage") return made
  return made.toSorted((a, b) => work.stages.indexOf(a.items[0]!.kind) - work.stages.indexOf(b.items[0]!.kind))
}
