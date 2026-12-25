export * as Verifiers from "./index.js"

import path from "path"
import { Effect, Result } from "effect"
import { ArtifactFormat } from "../../artifact/format.js"
import { CitationVerifier } from "./citations.js"
import { ConsistencyVerifier } from "./consistency.js"
import { DocumentVerifier } from "./document.js"
import { SpreadsheetVerifier } from "./spreadsheet.js"

/**
 * Output-specific verifiers (item 3.1): deterministic checks of deliverables no test command judges. `failed` lines are facts and
 * fail the attempt like a failed check; `notes` go to the model verifier. A missing program is a note, never a failure. Code is
 * judged by the contract's own commands.
 */
export interface Report {
  readonly failed: ReadonlyArray<string>
  readonly notes: ReadonlyArray<string>
}

interface Checked extends Report {
  readonly cited?: boolean
  readonly sheets?: ReadonlyArray<ArtifactFormat.Sheet>
}

/** Beyond this many deliverables the rest are left to the model verifier, and the record says so. */
const MAX_FILES = 12
const MAX_CONFLICTS = 5

const isDocument = (file: string) => /\.(?:pdf|docx|pptx)$/i.test(file)
const isSheet = (file: string) => /\.(?:xlsx|xlsm)$/i.test(file)
const isTable = (file: string) => isSheet(file) || /\.(?:csv|tsv)$/i.test(file)
const isProse = (file: string) => /\.(?:md|mdx|txt|rst)$/i.test(file)

/** Files these verifiers can judge or compare. */
export const isDeliverable = (file: string) => isDocument(file) || isTable(file) || isProse(file)

/**
 * Checks what an attempt changed. `linked` are deliverables that earlier nodes of the same run produced: they are not judged again,
 * only compared with the changed ones. `cited` says a changed report rests on sources, so a claims verifier should read them.
 */
export const check = (input: {
  readonly directory: string
  readonly changed: ReadonlyArray<string>
  readonly linked: ReadonlyArray<string>
}): Effect.Effect<Report & { readonly cited: boolean }> =>
  Effect.gen(function* () {
    const present = (files: ReadonlyArray<string>) =>
      Effect.promise(async () => {
        const found = await Promise.all(files.map((file) => Bun.file(path.join(input.directory, file)).exists()))
        return files.filter((_, index) => found[index])
      })
    const all = yield* present(input.changed.filter(isDeliverable))
    const changed = all.slice(0, MAX_FILES)
    if (changed.length === 0) return { failed: [], notes: [], cited: false }
    const linked = (yield* present(input.linked.filter((file) => isDeliverable(file) && !input.changed.includes(file)))).slice(0, MAX_FILES)

    const reports = yield* Effect.forEach(
      changed,
      (file): Effect.Effect<Checked> => {
        const target = path.join(input.directory, file)
        if (isSheet(file)) return SpreadsheetVerifier.verify(target, file)
        if (isDocument(file)) return DocumentVerifier.verify(target, file)
        if (isProse(file)) return CitationVerifier.verify(target, file, input.directory)
        return Effect.succeed({ failed: [], notes: [] })
      },
      { concurrency: 2 },
    )

    const files = [...changed, ...linked]
    const read = (file: string) => Effect.promise(() => Bun.file(path.join(input.directory, file)).bytes())
    const texts = files.filter((file) => isDocument(file) || isProse(file))
    const tables = yield* Effect.forEach(texts.length === 0 ? [] : files.filter(isTable), (file) =>
      Effect.gen(function* () {
        if (!isSheet(file)) return { file, figures: ConsistencyVerifier.rows(ArtifactFormat.csvRows(new TextDecoder().decode(yield* read(file)))) }
        // A sheet written by a library stores no results, so a linked one is recalculated as well.
        const sheets = reports[changed.indexOf(file)]?.sheets ?? (yield* SpreadsheetVerifier.verify(path.join(input.directory, file), file)).sheets
        return { file, figures: ConsistencyVerifier.sheetFigures(sheets) }
      }),
    )
    const conflicts = yield* Effect.forEach(tables.length === 0 ? [] : texts, (file) =>
      Effect.gen(function* () {
        const content = yield* read(file)
        // A file that cannot be read already failed its own check.
        const pieces = yield* ArtifactFormat.chunks(content, ArtifactFormat.detect(file)).pipe(Effect.result)
        const text = Result.isSuccess(pieces) ? pieces.success.map((piece) => piece.text).join("\n") : ""
        const points = /\.pptx$/i.test(file) ? yield* ArtifactFormat.charts(content).pipe(Effect.orElseSucceed(() => [])) : []
        return tables
          .filter((table) => changed.includes(file) || changed.includes(table.file))
          .flatMap((table) =>
            [...ConsistencyVerifier.conflicts(table.figures, text), ...ConsistencyVerifier.chartConflicts(table.figures, points)]
              .slice(0, MAX_CONFLICTS)
              .map((line) => `${file} disagrees with ${table.file}: ${line}`),
          )
      }),
    ).pipe(Effect.map((lines) => lines.flat()))

    return {
      failed: [...reports.flatMap((report) => report.failed), ...conflicts],
      notes: [
        ...reports.flatMap((report) => report.notes),
        ...(tables.length > 0 && conflicts.length === 0
          ? [`harness compared the amounts in ${texts.join(", ")} with ${tables.map((table) => table.file).join(", ")}: no disagreement found`]
          : []),
        ...(all.length > MAX_FILES ? [`harness checked ${MAX_FILES} of ${all.length} deliverables; the rest are unchecked`] : []),
      ],
      cited: reports.some((report) => report.cited === true),
    }
  })
