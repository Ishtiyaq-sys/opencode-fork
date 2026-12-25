export * as SpreadsheetVerifier from "./spreadsheet.js"

import { Effect, Result } from "effect"
import { ArtifactFormat } from "../../artifact/format.js"
import type { Verifiers } from "./index.js"
import { VerifierOffice } from "./office.js"

const ERROR = /^#(?:REF!|DIV\/0!|VALUE!|N\/A|NAME\?|NUM!|NULL!)$/
/** Results that differ on every calculation, so a stored value that differs proves nothing. */
const VOLATILE = /\b(?:NOW|TODAY|RAND|RANDBETWEEN|RANDARRAY)\s*\(/i
const MAX_LISTED = 5

const number = (value: string) => (value.trim() === "" ? Number.NaN : Number(value))
const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 1e-6)

/** Cells whose formula gives an error or another result than the one stored in the file. */
export const compare = (stored: ReadonlyArray<ArtifactFormat.Sheet>, recalculated: ReadonlyArray<ArtifactFormat.Sheet>) => {
  const volatile = stored.some((sheet) => sheet.cells.some((cell) => cell.formula && VOLATILE.test(cell.formula)))
  return stored.flatMap((sheet) => {
    const fresh = new Map(recalculated.find((other) => other.name === sheet.name)?.cells.map((cell) => [cell.ref, cell.value]))
    return sheet.cells.flatMap((cell) => {
      if (cell.formula === undefined) return []
      const at = `${sheet.name}!${cell.ref} (=${cell.formula})`
      const now = fresh.get(cell.ref) ?? ""
      if (ERROR.test(cell.value)) return [`${at} holds the error ${cell.value}`]
      // #NAME? means LibreOffice lacks the function, not that the sheet is wrong.
      if (ERROR.test(now)) return now === "#NAME?" ? [] : [`${at} gives ${now}`]
      const before = number(cell.value)
      const after = number(now)
      if (volatile || Number.isNaN(before) || Number.isNaN(after) || same(before, after)) return []
      return [`${at} stores ${cell.value} but recalculates to ${now}`]
    })
  })
}

/** Typed-in totals that do not equal the numbers above them. A person may mean something else by "total", so these are notes. */
export const unreconciled = (sheets: ReadonlyArray<ArtifactFormat.Sheet>) =>
  sheets.flatMap((sheet) => {
    const at = new Map(sheet.cells.map((cell) => [`${cell.col}:${cell.row}`, cell]))
    const totals = new Set(sheet.cells.filter((cell) => /^(?:grand )?totals?:?$/i.test(cell.value.trim())).map((cell) => cell.row))
    return sheet.cells.flatMap((cell) => {
      if (!totals.has(cell.row) || cell.formula !== undefined || Number.isNaN(number(cell.value))) return []
      const column = Array.from({ length: cell.row - 1 }, (_, index) => number(at.get(`${cell.col}:${cell.row - 1 - index}`)?.value ?? ""))
      const end = column.findIndex(Number.isNaN)
      const above = end === -1 ? column : column.slice(0, end)
      const sum = above.reduce((total, value) => total + value, 0)
      if (above.length < 2 || Math.abs(sum - number(cell.value)) < 0.01) return []
      return [`${sheet.name}!${cell.ref} is a typed total of ${cell.value}, but the ${above.length} numbers above it add up to ${sum}`]
    })
  })

const list = (lines: ReadonlyArray<string>) =>
  `${lines.slice(0, MAX_LISTED).join("; ")}${lines.length > MAX_LISTED ? `; and ${lines.length - MAX_LISTED} more` : ""}`

/** Recalculates every formula in LibreOffice and compares the results with what the file stores. Returns the recalculated sheets too. */
export const verify = (file: string, label: string): Effect.Effect<Verifiers.Report & { readonly sheets: ReadonlyArray<ArtifactFormat.Sheet> }> =>
  VerifierOffice.scratch((directory) =>
    Effect.gen(function* () {
      const read = (target: string) =>
        Effect.promise(() => Bun.file(target).bytes()).pipe(Effect.flatMap(ArtifactFormat.workbook), Effect.result)
      const stored = yield* read(file)
      if (Result.isFailure(stored)) return { failed: [`${label} cannot be opened as a spreadsheet: ${stored.failure.message}`], notes: [], sheets: [] }
      const totals = unreconciled(stored.success).map((line) => `${label}: ${line}`)
      const formulas = stored.success.flatMap((sheet) => sheet.cells).filter((cell) => cell.formula !== undefined).length
      if (formulas === 0) return { failed: [], notes: totals, sheets: stored.success }
      const converted = yield* VerifierOffice.convert(file, "xlsx", directory)
      const fresh = "file" in converted ? yield* read(converted.file) : undefined
      if (fresh === undefined || Result.isFailure(fresh)) {
        const broken = compare(stored.success, stored.success)
        const why = "unavailable" in converted ? converted.unavailable : "failed" in converted ? converted.failed : "its output could not be read"
        return {
          failed: broken.length > 0 ? [`${label}: ${list(broken)}`] : [],
          notes: [...totals, `${label}: its ${formulas} formulas were not recalculated (${why}); check them by hand`],
          sheets: stored.success,
        }
      }
      const wrong = compare(stored.success, fresh.success)
      return {
        failed: wrong.length > 0 ? [`${label}: ${list(wrong)}`] : [],
        notes: [...totals, ...(wrong.length === 0 ? [`harness recalculated the ${formulas} formulas of ${label}: no errors and no stale values`] : [])],
        sheets: fresh.success,
      }
    }),
  )
