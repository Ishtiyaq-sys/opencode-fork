import { filetype } from "../../util/filetype"

/** How a file is best read: as a document, as code, or not in a terminal at all. */
export type Reading =
  | { readonly kind: "document"; readonly text: string }
  | { readonly kind: "code"; readonly text: string; readonly filetype: string | undefined }
  | { readonly kind: "external"; readonly why: string }

const DOCUMENT = /\.(?:md|mdx|markdown|txt|rst|adoc|org|log)$/i
const TABLE = /\.(?:csv|tsv)$/i
/** A string this long, or with line breaks, is a text of its own, not a value. */
const LONG = 240

const cells = (line: string, separator: string) => {
  const found: string[] = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!
    if (char === '"' && quoted && line[i + 1] === '"') cell += line[++i]
    else if (char === '"') quoted = !quoted
    else if (char === separator && !quoted) {
      found.push(cell)
      cell = ""
    } else cell += char
  }
  return [...found, cell]
}

const table = (content: string, separator: string) => {
  const rows = content.split(/\r?\n/).filter((line) => line.trim()).map((line) => cells(line, separator).map((cell) => cell.replaceAll("|", "\\|").trim() || " "))
  const width = Math.max(1, ...rows.map((row) => row.length))
  const line = (row: ReadonlyArray<string>) => `| ${Array.from({ length: width }, (_, index) => row[index] ?? " ").join(" | ")} |`
  return rows.length === 0 ? "" : [line(rows[0]!), line(Array.from({ length: width }, () => "---")), ...rows.slice(1).map(line)].join("\n")
}

/** JSON as its short values, then each long text it carries under the place it came from, readable as what it is. */
const json = (value: unknown) => {
  const texts: Array<{ at: string; text: string }> = []
  const walk = (item: unknown, at: string): unknown => {
    if (typeof item === "string" && (item.length > LONG || item.includes("\n"))) {
      texts.push({ at, text: item })
      return `(${item.length} characters, below)`
    }
    if (Array.isArray(item)) return item.map((entry, index) => walk(entry, `${at}[${index + 1}]`))
    if (typeof item === "object" && item !== null) return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, walk(entry, at ? `${at} › ${key}` : key)]))
    return item
  }
  const short = JSON.stringify(walk(value, ""), null, 2)
  return ["```json", short, "```", ...texts.flatMap((item) => ["", "---", "", `**${item.at || "text"}**`, "", item.text])].join("\n")
}

export const read = (input: { readonly path: string; readonly content?: string; readonly binary: boolean; readonly truncated: boolean }): Reading => {
  if (input.binary || input.content === undefined) return { kind: "external", why: "This kind of file cannot be shown in a terminal. Open it in the program that belongs to it." }
  if (TABLE.test(input.path)) return { kind: "document", text: table(input.content, /\.tsv$/i.test(input.path) ? "\t" : ",") }
  if (DOCUMENT.test(input.path) || !/\.[^/.]+$/.test(input.path)) return { kind: "document", text: input.content }
  // A JSON file that was cut is not JSON any more.
  if (/\.json$/i.test(input.path) && !input.truncated) {
    try {
      return { kind: "document", text: json(JSON.parse(input.content)) }
    } catch {
      return { kind: "code", text: input.content, filetype: "json" }
    }
  }
  return { kind: "code", text: input.content, filetype: filetype(input.path) }
}
