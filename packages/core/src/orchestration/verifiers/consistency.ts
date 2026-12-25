export * as ConsistencyVerifier from "./consistency.js"

import type { ArtifactFormat } from "../../artifact/format.js"

/** One labelled value: a spreadsheet row, or a point of a chart. */
export interface Figure {
  readonly label: string
  readonly value: number
}

const SCALE: Readonly<Record<string, number>> = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 }
const NUMBER = /^([$€£₹]\s?)?(-?\d[\d,]*(?:\.\d+)?)(?:\s?(k|thousand|mn|million|m|bn|billion|b)\b)?(\s?%)?/i

const fold = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
const numeric = (value: string) => (value.trim() === "" ? Number.NaN : Number(value.trim().replace(/^[$€£₹]\s?/, "").replaceAll(",", "")))

/** Each row's first text cell with every number of that row. */
export const rows = (table: ReadonlyArray<ReadonlyArray<string>>): ReadonlyArray<Figure> =>
  table.flatMap((cells) => {
    const label = cells.find((cell) => /\p{L}{2}/u.test(cell))
    if (!label) return []
    return cells
      .map(numeric)
      .filter((value) => !Number.isNaN(value))
      .map((value) => ({ label, value }))
  })

export const sheetFigures = (sheets: ReadonlyArray<ArtifactFormat.Sheet>) =>
  sheets.flatMap((sheet) =>
    rows([...Map.groupBy(sheet.cells, (cell) => cell.row).values()].map((cells) => cells.toSorted((a, b) => a.col - b.col).map((cell) => cell.value))),
  )

/** A number as written, and how far a value may be from it and still round to it. */
const written = (match: RegExpExecArray) => {
  const digits = match[2]!.replaceAll(",", "")
  const scale = SCALE[match[3]?.toLowerCase() ?? ""] ?? 1
  return { value: Number(digits) * scale, slack: 0.5 * 10 ** -(digits.split(".")[1]?.length ?? 0) * scale + 1e-9 }
}

/** Only numbers that read as amounts are compared: not percentages, years, or small counts ("Rent for 3 rooms"). */
const amount = (match: RegExpExecArray) =>
  !match[4] && Boolean(match[1] || match[3] || /[,.]/.test(match[2]!) || (match[2]!.length >= 4 && !/^(?:19|20)\d\d$/.test(match[2]!)))

const values = (known: ReadonlyArray<Figure>) => [...new Set(known.map((figure) => figure.value))].slice(0, 4).join(", ")

/**
 * Statements in a text that give a labelled figure another value than the table does. A statement counts only when an amount
 * follows the label in the same sentence, and that amount is found nowhere in the table.
 */
export const conflicts = (figures: ReadonlyArray<Figure>, text: string) => {
  const flat = text.replace(/\s+/g, " ")
  return [...Map.groupBy(figures, (figure) => fold(figure.label))].flatMap(([label, known]) => {
    if (label.length < 4) return []
    const phrase = new RegExp(`(?<![\\p{L}\\p{N}])${label.split(" ").join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])[^.;!?\\d$€£₹-]{0,30}`, "giu")
    return [...flat.matchAll(phrase)].flatMap((match) => {
      const found = NUMBER.exec(flat.slice(match.index + match[0].length))
      if (!found || !amount(found)) return []
      const said = written(found)
      if (figures.some((figure) => Math.abs(Math.abs(figure.value) - Math.abs(said.value)) <= said.slack)) return []
      return [`it says "${`${match[0]}${found[0]}`.trim()}", the table has ${values(known)} for "${known[0]!.label}"`]
    })
  })
}

/** Chart points whose label the table has, with another value. */
export const chartConflicts = (figures: ReadonlyArray<Figure>, points: ReadonlyArray<Figure & { readonly chart: string }>) =>
  points.flatMap((point) => {
    const known = figures.filter((figure) => fold(figure.label) === fold(point.label))
    if (known.length === 0 || known.some((figure) => Math.abs(figure.value - point.value) <= Math.max(0.005, Math.abs(figure.value) * 1e-4))) return []
    return [`${point.chart} draws "${point.label}" as ${point.value}, the table has ${values(known)}`]
  })
