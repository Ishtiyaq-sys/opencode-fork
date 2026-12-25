export * as LaptopOfficeAdapter from "./office.js"

import crypto from "crypto"
import { existsSync, mkdirSync, readFileSync, rmSync } from "fs"
import path from "path"
import { Global } from "@opencode/util/global"
import { Effect, Schema } from "effect"
import { LaptopSecrets } from "../secrets.js"
import { LaptopVision } from "../vision.js"

/**
 * Typed LibreOffice / Document App Adapter (`D3`, `L1.5`):
 * Runs headless LibreOffice conversions (`pdf`, `csv`, `txt`, `docx`, `xlsx`, `odt`) using an isolated
 * `-env:UserInstallation` profile so it never collides with a user's running LibreOffice session.
 */

export class OfficeAdapterError extends Schema.TaggedError<OfficeAdapterError>()("LaptopOfficeAdapter.Error", {
  message: Schema.String,
}) {}

export type TargetFormat = "pdf" | "csv" | "txt" | "docx" | "xlsx" | "odt" | "html"

export interface OfficeBinaries {
  readonly libreoffice?: string
}

const resolveOffice = (bins: OfficeBinaries = {}): Effect.Effect<string, OfficeAdapterError> => {
  const bin = bins.libreoffice ?? LaptopVision.which("libreoffice") ?? LaptopVision.which("soffice")
  return bin
    ? Effect.succeed(bin)
    : Effect.fail(new OfficeAdapterError({ message: "libreoffice / soffice is not installed" }))
}

const guardPath = (target: string): Effect.Effect<void, OfficeAdapterError> =>
  LaptopSecrets.isCredentialPath(target)
    ? Effect.fail(new OfficeAdapterError({ message: `Refused: "${target}" is a credential path (G8)` }))
    : Effect.void

/** Converts a document or spreadsheet to `format` in `outDir` via headless LibreOffice with an isolated user profile. */
export const convert = (
  inputFile: string,
  format: TargetFormat,
  outDir: string,
  bins: OfficeBinaries = {},
): Effect.Effect<{ readonly outputFile: string; readonly format: TargetFormat; readonly binary: string }, OfficeAdapterError> =>
  Effect.gen(function* () {
    yield* guardPath(inputFile)
    yield* guardPath(outDir)
    if (!existsSync(inputFile)) return yield* new OfficeAdapterError({ message: `Input document not found: ${inputFile}` })
    const bin = yield* resolveOffice(bins)
    mkdirSync(outDir, { recursive: true })
    const profileDir = path.join(Global.Path.cache, "laptop", `opencode-lo-${crypto.randomBytes(6).toString("hex")}`)
    mkdirSync(profileDir, { recursive: true, mode: 0o700 })
    const expectedOutput = path.join(outDir, `${path.basename(inputFile, path.extname(inputFile))}.${format}`)

    return yield* LaptopVision.exec(bin, [
      `-env:UserInstallation=file://${profileDir}`,
      "--headless",
      "--norestore",
      "--nofirststartwizard",
      "--convert-to",
      format,
      "--outdir",
      outDir,
      inputFile,
    ]).pipe(
      Effect.mapError((error) => new OfficeAdapterError({ message: error.message })),
      Effect.flatMap(() =>
        existsSync(expectedOutput)
          ? Effect.succeed({ outputFile: expectedOutput, format, binary: bin })
          : Effect.fail(new OfficeAdapterError({ message: `LibreOffice did not produce expected output: ${expectedOutput}` })),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          rmSync(profileDir, { recursive: true, force: true })
        }),
      ),
    )
  })

/** Extracts plain text from an office document by converting to `.txt` in a private temp directory. */
export const inspectText = (
  inputFile: string,
  bins: OfficeBinaries = {},
): Effect.Effect<string, OfficeAdapterError> =>
  Effect.gen(function* () {
    const tmpDir = path.join(Global.Path.cache, "laptop", `opencode-lo-txt-${crypto.randomBytes(6).toString("hex")}`)
    return yield* convert(inputFile, "txt", tmpDir, bins).pipe(
      Effect.map((res) => readFileSync(res.outputFile, "utf8")),
      Effect.ensuring(
        Effect.sync(() => {
          rmSync(tmpDir, { recursive: true, force: true })
        }),
      ),
    )
  })
