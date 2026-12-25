export * as LaptopAdapters from "./index.js"

import { Effect } from "effect"
import { LaptopLadder } from "../ladder.js"
import { LaptopVision } from "../vision.js"

export { LaptopFilesAdapter } from "./files.js"
export { LaptopOfficeAdapter } from "./office.js"
export { LaptopPdfAdapter } from "./pdf.js"

export type AdapterName = "files" | "pdf" | "office"

export interface AdapterAvailability {
  readonly adapter: AdapterName
  readonly available: boolean
  readonly binaries: Readonly<Record<string, string | undefined>>
}

/** Reports which typed L1.5 app adapters are ready on this machine (`D3`). */
export const probe = (): ReadonlyArray<AdapterAvailability> => {
  const gio = LaptopVision.which("gio")
  const pdfinfo = LaptopVision.which("pdfinfo")
  const pdftotext = LaptopVision.which("pdftotext")
  const pdftoppm = LaptopVision.which("pdftoppm")
  const gs = LaptopVision.which("gs")
  const libreoffice = LaptopVision.which("libreoffice") ?? LaptopVision.which("soffice")
  return [
    { adapter: "files", available: true, binaries: { gio } },
    { adapter: "pdf", available: Boolean(pdfinfo && pdftotext), binaries: { pdfinfo, pdftotext, pdftoppm, gs } },
    { adapter: "office", available: Boolean(libreoffice), binaries: { libreoffice } },
  ]
}

/**
 * Runs a typed app adapter action as an `L1.5` attempt inside `LaptopLadder.climb` (`D2`, `D3`),
 * recording the exact layer (`L1.5`) and adapter label with zero vision steps.
 */
export const runOnLadder = <A>(input: {
  readonly task?: string
  readonly stepId?: string
  readonly adapter: AdapterName
  readonly action: string
  readonly run: Effect.Effect<A, { readonly message: string }>
  readonly fallbackL2?: Effect.Effect<A, { readonly message: string }>
  readonly fallbackL3?: Effect.Effect<A, { readonly message: string }>
}) =>
  LaptopLadder.climb(
    [
      { layer: "L1.5", label: `${input.adapter}.${input.action}`, run: input.run },
      ...(input.fallbackL2 ? [{ layer: "L2" as const, label: "desktop/dom fallback", run: input.fallbackL2 }] : []),
      ...(input.fallbackL3 ? [{ layer: "L3" as const, label: "vision fallback", run: input.fallbackL3 }] : []),
    ],
    { task: input.task, stepId: input.stepId },
  )
