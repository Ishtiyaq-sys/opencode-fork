export * as Research from "./research.js"

/**
 * Deep research (`2.4`), the pure part: pick relevant passages out of fetched pages, score each source with a rule a
 * person can check, flag numbers that disagree across sources, and render a report where every finding is a quoted
 * passage ending in its [n] citation. No model call: nothing here can invent content.
 */

export interface Source {
  readonly n: number
  readonly url: string
  readonly title: string
  readonly text: string
  readonly published?: number
}

export interface Finding {
  readonly source: number
  readonly passage: string
}

export interface Reliability {
  readonly score: number
  readonly reasons: ReadonlyArray<string>
}

export interface Contradiction {
  readonly term: string
  readonly values: ReadonlyArray<{ readonly value: string; readonly source: number }>
}

const STOP = new Set(
  "about above after again also among been before being between both could does doing during each from further have having here into more most other over same should some such than that their them then there these they this those through under until very what when where which while whom will with would your how why who".split(
    " ",
  ),
)

/** The question's content words (4+ letters, no stop words), lower case, in order, unique. */
export function terms(question: string): string[] {
  return [...new Set(question.toLowerCase().match(/[a-z0-9][a-z0-9-]{3,}/g) ?? [])].filter((w) => !STOP.has(w))
}

const hits = (sentence: string, words: ReadonlyArray<string>) => {
  const lower = sentence.toLowerCase()
  return words.filter((w) => lower.includes(w)).length
}

/** The `limit` sentences of a page that name the most question terms, in page order; sentences naming none are never kept. */
export function passages(text: string, words: ReadonlyArray<string>, limit = 2): string[] {
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 500)
  const need = Math.max(1, Math.ceil(words.length * 0.3))
  return sentences
    .map((s, i) => ({ s, i, score: hits(s, words) }))
    .filter((x) => x.score >= need)
    .toSorted((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .toSorted((a, b) => a.i - b.i)
    .map((x) => x.s)
}

const REFERENCE = /(^|\.)(gov|edu|int|mil)(\.[a-z]{2})?$|(^|\.)(wikipedia\.org|arxiv\.org|doi\.org|nih\.gov|who\.int|europa\.eu|nature\.com|science\.org|acm\.org|ieee\.org|w3\.org|ietf\.org|rfc-editor\.org|developer\.mozilla\.org|python\.org|nodejs\.org)$/
const LOW = /(^|\.)(reddit\.com|quora\.com|pinterest\.com|facebook\.com|x\.com|twitter\.com|tiktok\.com)$/

/** 0..1 from https, the kind of domain, a publish date, and how many other sources say something close; reasons say why. */
export function reliability(url: string, published: number | undefined, corroboratedBy: number): Reliability {
  const reasons: string[] = []
  let score = 0
  const parsed = URL.canParse(url) ? new URL(url) : undefined
  if (parsed?.protocol === "https:") (score += 0.2), reasons.push("https")
  const host = parsed?.hostname.replace(/^www\./, "") ?? ""
  if (REFERENCE.test(host)) (score += 0.4), reasons.push("reference or official domain")
  else if (LOW.test(host)) (score += 0.05), reasons.push("social or forum site")
  else (score += 0.2), reasons.push("general site")
  if (published !== undefined) (score += 0.1), reasons.push("dated")
  if (corroboratedBy > 0) (score += Math.min(0.3, corroboratedBy * 0.15)), reasons.push(`corroborated by ${corroboratedBy}`)
  return { score: Math.round(Math.min(1, score) * 100) / 100, reasons }
}

/** For each source, how many other sources have a finding sharing at least 3 question terms with one of its findings. */
export function corroboration(findings: ReadonlyArray<Finding>, words: ReadonlyArray<string>): Map<number, number> {
  const termsOf = (p: string) => new Set(words.filter((w) => p.toLowerCase().includes(w)))
  const bySource = new Map<number, Set<string>[]>()
  for (const f of findings) bySource.set(f.source, [...(bySource.get(f.source) ?? []), termsOf(f.passage)])
  const out = new Map<number, number>()
  for (const [a, mine] of bySource) {
    let n = 0
    for (const [b, theirs] of bySource) {
      if (a === b) continue
      if (mine.some((x) => theirs.some((y) => [...x].filter((w) => y.has(w)).length >= 3))) n++
    }
    out.set(a, n)
  }
  return out
}

const NUMBER = /(\d[\d,]*(?:\.\d+)?)\s*(%|percent|million|billion|thousand|km|kg|mph|ms|gb|mb)?/gi

/** A question term followed within six words by a number, per finding; years (1500–2099) are skipped as dates, not values. */
function values(passage: string, words: ReadonlyArray<string>) {
  const out: { term: string; value: string }[] = []
  const lower = passage.toLowerCase()
  for (const term of words) {
    const at = lower.indexOf(term)
    if (at < 0) continue
    const window = lower.slice(at + term.length).split(/\s+/).slice(0, 7).join(" ")
    for (const m of window.matchAll(NUMBER)) {
      const raw = m[1]!.replace(/,/g, "")
      if (!m[2] && /^(1[5-9]|20)\d\d$/.test(raw)) continue
      out.push({ term, value: `${Number(raw)}${m[2] ? ` ${m[2].toLowerCase()}` : ""}` })
      break
    }
  }
  return out
}

// shortcut: a term followed by different numbers across sources; misses paraphrased claims, upgrade with a claim model in 3.1 verifiers.
export function contradictions(findings: ReadonlyArray<Finding>, words: ReadonlyArray<string>): Contradiction[] {
  const byTerm = new Map<string, { value: string; source: number }[]>()
  for (const f of findings)
    for (const v of values(f.passage, words)) byTerm.set(v.term, [...(byTerm.get(v.term) ?? []), { value: v.value, source: f.source }])
  return [...byTerm]
    .filter(([, vs]) => new Set(vs.map((v) => v.value)).size > 1 && new Set(vs.map((v) => v.source)).size > 1)
    .map(([term, vs]) => ({ term, values: vs.filter((v, i) => vs.findIndex((x) => x.value === v.value && x.source === v.source) === i) }))
}

/** The cited report: sources with reliability, findings each ending in [n], then disagreements. */
export function render(
  question: string,
  sources: ReadonlyArray<Source & { readonly reliability: Reliability }>,
  findings: ReadonlyArray<Finding>,
  conflicts: ReadonlyArray<Contradiction>,
  failed: ReadonlyArray<string> = [],
): string {
  const lines = [`# Research: ${question}`, "", "## Sources"]
  for (const s of sources)
    lines.push(`[${s.n}] ${s.title} — ${s.url} (reliability ${s.reliability.score}: ${s.reliability.reasons.join(", ")})`)
  lines.push("", "## Findings (quoted from the sources)")
  if (findings.length === 0) lines.push("No fetched page contained a passage about the question.")
  for (const f of findings) lines.push(`- "${f.passage}" [${f.source}]`)
  lines.push("", "## Contradictions")
  if (conflicts.length === 0) lines.push("None detected (numbers only; read the findings before relying on agreement).")
  for (const c of conflicts) lines.push(`- ${c.term}: ${c.values.map((v) => `${v.value} [${v.source}]`).join(" vs ")}`)
  if (failed.length) lines.push("", "## Not read", ...failed.map((f) => `- ${f}`))
  return lines.join("\n")
}
