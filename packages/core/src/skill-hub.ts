export * as SkillHub from "./skill-hub.js"

/** A skill's identity from the frontmatter of its SKILL.md; undefined when it has no valid name and description. */
export interface Card {
  readonly name: string
  readonly description: string
}

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

export function parse(text: string): Card | undefined {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
  if (!block) return undefined
  const field = (key: string) => {
    const match = new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(block)
    return match?.[1].trim().replace(/^(["'])(.*)\1$/, "$2")
  }
  const name = field("name")
  const description = field("description")
  return name && description && NAME.test(name) ? { name, description } : undefined
}

/** Cards whose name or description contain every word of the query, name hits first. Empty query lists everything. */
export function search(cards: ReadonlyArray<Card>, query: string): ReadonlyArray<Card> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const score = (card: Card) => {
    const name = card.name.toLowerCase()
    const all = `${name} ${card.description.toLowerCase()}`
    return all && words.every((word) => all.includes(word)) ? words.filter((word) => name.includes(word)).length : -1
  }
  return cards
    .map((card) => ({ card, score: score(card) }))
    .filter((item) => item.score >= 0)
    .toSorted((a, b) => b.score - a.score || a.card.name.localeCompare(b.card.name))
    .map((item) => item.card)
}

/** A published catalog entry: where to install the skill from, as a directory path or `git-url[#subdir]`. */
export interface Entry extends Card {
  readonly source: string
}

/** Reads a catalog (`{ skills: [...] }`) and keeps only well-formed entries, so a bad file cannot smuggle in a field. */
export function parseIndex(text: string): ReadonlyArray<Entry> {
  const parsed: unknown = JSON.parse(text)
  const skills = typeof parsed === "object" && parsed !== null ? (parsed as { skills?: unknown }).skills : undefined
  if (!Array.isArray(skills)) throw new Error("the catalog has no skills list")
  return skills.flatMap((item): ReadonlyArray<Entry> => {
    const { name, description, source } = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>
    return typeof name === "string" && NAME.test(name) && typeof description === "string" && typeof source === "string" && source !== ""
      ? [{ name, description, source }]
      : []
  })
}
