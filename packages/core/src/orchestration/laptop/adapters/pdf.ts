export * as LaptopPdfAdapter from "./pdf.js"

import { existsSync, mkdirSync, readdirSync } from "fs"
import path from "path"
import { Effect, Schema } from "effect"
import { LaptopSecrets } from "../secrets.js"
import { LaptopVision } from "../vision.js"

/**
 * Typed PDF Tools App Adapter (`D3`, `L1.5`):
 * Wraps `pdfinfo`, `pdftotext`, `pdftoppm`, and `gs` (Ghostscript) for reliable metadata reading, text extraction,
 * page rendering, and PDF merging with zero GUI clicks or vision tokens.
 */

export class PdfAdapterError extends Schema.TaggedError<PdfAdapterError>()("LaptopPdfAdapter.Error", {
  message: Schema.String,
}) {}

export interface PdfBinaries {
  readonly pdfinfo?: string
  readonly pdftotext?: string
  readonly pdftoppm?: string
  readonly gs?: string
}

export interface PdfMetadata {
  readonly file: string
  readonly pages: number
  readonly title?: string
  readonly author?: string
  readonly creator?: string
  readonly pageSize?: string
  readonly raw: Readonly<Record<string, string>>
}

const resolveBin = (name: string, override?: string): Effect.Effect<string, PdfAdapterError> => {
  const bin = override ?? LaptopVision.which(name)
  return bin ? Effect.succeed(bin) : Effect.fail(new PdfAdapterError({ message: `${name} is not installed` }))
}

const guardFile = (file: string): Effect.Effect<void, PdfAdapterError> =>
  LaptopSecrets.isCredentialPath(file)
    ? Effect.fail(new PdfAdapterError({ message: `Refused: "${file}" is a credential path (G8)` }))
    : Effect.void

/** Parses `pdfinfo` key-value output into typed `PdfMetadata`. */
export const parsePdfInfo = (file: string, output: string): PdfMetadata => {
  const raw: Record<string, string> = {}
  for (const line of output.split("\n")) {
    const idx = line.indexOf(":")
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    const val = line.slice(idx + 1).trim()
    if (key) raw[key] = val
  }
  const pages = Number(raw.Pages ?? 0)
  return {
    file,
    pages: Number.isFinite(pages) ? pages : 0,
    ...(raw.Title ? { title: raw.Title } : {}),
    ...(raw.Author ? { author: raw.Author } : {}),
    ...(raw.Creator ? { creator: raw.Creator } : {}),
    ...(raw["Page size"] ? { pageSize: raw["Page size"] } : {}),
    raw,
  }
}

/** Reads PDF metadata (`pages`, `title`, `author`, `pageSize`) via `pdfinfo`. */
export const info = (file: string, bins: PdfBinaries = {}): Effect.Effect<PdfMetadata, PdfAdapterError> =>
  Effect.gen(function* () {
    yield* guardFile(file)
    if (!existsSync(file)) return yield* new PdfAdapterError({ message: `PDF not found: ${file}` })
    const bin = yield* resolveBin("pdfinfo", bins.pdfinfo)
    const out = yield* LaptopVision.exec(bin, [file]).pipe(
      Effect.mapError((error) => new PdfAdapterError({ message: error.message })),
    )
    return parsePdfInfo(file, out)
  })

/** Extracts plain text from a PDF via `pdftotext` (optional page range and layout preservation). */
export const extractText = (
  file: string,
  options: { readonly firstPage?: number; readonly lastPage?: number; readonly layout?: boolean; readonly bins?: PdfBinaries } = {},
): Effect.Effect<string, PdfAdapterError> =>
  Effect.gen(function* () {
    yield* guardFile(file)
    if (!existsSync(file)) return yield* new PdfAdapterError({ message: `PDF not found: ${file}` })
    const bin = yield* resolveBin("pdftotext", options.bins?.pdftotext)
    const args: string[] = [
      ...(options.layout ? ["-layout"] : []),
      ...(options.firstPage ? ["-f", String(options.firstPage)] : []),
      ...(options.lastPage ? ["-l", String(options.lastPage)] : []),
      file,
      "-",
    ]
    return yield* LaptopVision.exec(bin, args).pipe(
      Effect.mapError((error) => new PdfAdapterError({ message: error.message })),
    )
  })

/** Renders PDF pages to PNGs via `pdftoppm`. */
export const renderPages = (
  file: string,
  outDir: string,
  options: { readonly dpi?: number; readonly firstPage?: number; readonly lastPage?: number; readonly bins?: PdfBinaries } = {},
): Effect.Effect<ReadonlyArray<string>, PdfAdapterError> =>
  Effect.gen(function* () {
    yield* guardFile(file)
    yield* guardFile(outDir)
    if (!existsSync(file)) return yield* new PdfAdapterError({ message: `PDF not found: ${file}` })
    const bin = yield* resolveBin("pdftoppm", options.bins?.pdftoppm)
    mkdirSync(outDir, { recursive: true })
    const prefix = path.join(outDir, "page")
    const args: string[] = [
      "-png",
      "-r",
      String(options.dpi ?? 150),
      ...(options.firstPage ? ["-f", String(options.firstPage)] : []),
      ...(options.lastPage ? ["-l", String(options.lastPage)] : []),
      file,
      prefix,
    ]
    yield* LaptopVision.exec(bin, args).pipe(
      Effect.mapError((error) => new PdfAdapterError({ message: error.message })),
    )
    return readdirSync(outDir)
      .filter((name) => name.startsWith("page") && name.endsWith(".png"))
      .toSorted()
      .map((name) => path.join(outDir, name))
  })

/** Merges multiple PDFs into `outputFile` via Ghostscript (`gs`). */
export const merge = (
  inputFiles: ReadonlyArray<string>,
  outputFile: string,
  bins: PdfBinaries = {},
): Effect.Effect<{ readonly outputFile: string; readonly inputCount: number }, PdfAdapterError> =>
  Effect.gen(function* () {
    if (inputFiles.length < 2) return yield* new PdfAdapterError({ message: "merge requires at least 2 input PDFs" })
    yield* guardFile(outputFile)
    for (const file of inputFiles) {
      yield* guardFile(file)
      if (!existsSync(file)) return yield* new PdfAdapterError({ message: `Input PDF not found: ${file}` })
    }
    const bin = yield* resolveBin("gs", bins.gs)
    mkdirSync(path.dirname(outputFile), { recursive: true })
    yield* LaptopVision.exec(bin, [
      "-dBATCH",
      "-dNOPAUSE",
      "-q",
      "-sDEVICE=pdfwrite",
      `-sOutputFile=${outputFile}`,
      ...inputFiles,
    ]).pipe(Effect.mapError((error) => new PdfAdapterError({ message: error.message })))
    return { outputFile, inputCount: inputFiles.length }
  })
