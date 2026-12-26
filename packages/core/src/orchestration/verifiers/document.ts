export * as DocumentVerifier from "./document.js"

import fs from "fs/promises"
import path from "path"
import { Effect } from "effect"
import { ArtifactFormat } from "../../artifact/format.js"
import type { Verifiers } from "./index.js"
import { VerifierOffice } from "./office.js"

/** Text left over from a template. `{{name}}` is not here: a file may be a template on purpose. */
const LEFTOVER = /\blorem ipsum\b|\bclick to add (?:title|text|subtitle)\b/i
/** Points a word may cross the page edge before it counts: glyph boxes are a little larger than their ink. */
const EDGE = 3
const MAX_LISTED = 5
const MAX_PAGES = 200

/** The size, words and edge-crossing words of each page in `pdftotext -bbox` output. */
export const pages = (html: string) =>
  html
    .split("<page ")
    .slice(1)
    .map((page) => {
      const size = /width="([\d.]+)" height="([\d.]+)"/.exec(page)
      const width = Number(size?.[1])
      const height = Number(size?.[2])
      const words = [...page.matchAll(/<word xMin="(-?[\d.]+)" yMin="(-?[\d.]+)" xMax="(-?[\d.]+)" yMax="(-?[\d.]+)">([^<]*)</g)]
      const crossing = words.filter((word) => Number(word[1]) < -EDGE || Number(word[2]) < -EDGE || Number(word[3]) > width + EDGE || Number(word[4]) > height + EDGE)
      return { width, height, text: words.map((word) => word[5]!).join(" "), outside: crossing.map((word) => word[5]!).join(" ") }
    })

/** Each page's lines that leave the page, from Ghostscript's `txtwrite` XML. poppler drops characters past the edge, so it cannot tell. */
export const spilling = (xml: string, sizes: ReadonlyArray<{ readonly width: number; readonly height: number }>) =>
  xml
    .split("<page>")
    .slice(1)
    .map((page, index) => {
      const size = sizes[index]
      if (!size) return ""
      return page
        .split("<span ")
        .slice(1)
        .flatMap((span) => {
          const box = /bbox="(-?\d+) (-?\d+) (-?\d+) (-?\d+)"/.exec(span)?.slice(1).map(Number)
          const text = [...span.matchAll(/ c="([^"]*)"/g)].map((match) => match[1]).join("").trim()
          if (!box || text === "") return []
          return box[0]! < -EDGE || box[1]! < -EDGE || box[2]! > size.width + EDGE || box[3]! > size.height + EDGE ? [text] : []
        })
        .join(" ")
    })

/** Whether a binary PGM picture is one flat colour. */
export const blank = (picture: Uint8Array) => {
  const header = /^P5\s+\d+\s+\d+\s+\d+\s/.exec(new TextDecoder("latin1").decode(picture.subarray(0, 64)))
  const pixels = picture.subarray(header?.[0].length ?? 0)
  return pixels.every((value) => value === pixels[0])
}

/**
 * Renders a PDF, Word file or presentation to pages and looks at the result: it opens, no text runs off a page, nothing is left
 * from a template, and it is not empty.
 * shortcut: text covering other text inside the page is not detected; a picture-reading verifier would see it.
 */
export const verify = (file: string, label: string): Effect.Effect<Verifiers.Report> =>
  VerifierOffice.scratch((directory) =>
    Effect.gen(function* () {
      const byHand = (why: string) => ({ failed: [], notes: [`${label} was not rendered (${why}); check its layout by hand`] })
      if (!Bun.which("pdftotext") || !Bun.which("pdftoppm")) return byHand("poppler is not installed")
      const converted = /\.pdf$/i.test(file) ? { file } : yield* VerifierOffice.convert(file, "pdf", directory)
      if ("unavailable" in converted) return byHand(converted.unavailable)
      if ("failed" in converted) {
        // LibreOffice may be unable to reach a file that is fine, so only one our own reader rejects too is called broken.
        const readable = yield* Effect.promise(() => Bun.file(file).bytes()).pipe(
          Effect.flatMap((bytes) => ArtifactFormat.inspect(bytes, ArtifactFormat.detect(file))),
          Effect.isSuccess,
        )
        return readable ? byHand(converted.failed) : { failed: [`${label} does not open: ${converted.failed}`], notes: [] }
      }
      const boxes = yield* VerifierOffice.exec("pdftotext", ["-bbox", "-l", String(MAX_PAGES), converted.file, "-"])
      if (!boxes.ok) return { failed: [`${label} does not open: ${boxes.error}`], notes: [] }
      const found = pages(boxes.stdout)
      const ghostscript = Bun.which("gs")
      const traced = ghostscript
        ? yield* VerifierOffice.exec(ghostscript, ["-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", `-dLastPage=${MAX_PAGES}`, "-sDEVICE=txtwrite", "-dTextFormat=0", "-sOutputFile=-", converted.file])
        : undefined
      const outside = traced?.ok ? spilling(traced.stdout, found) : found.map((page) => page.outside)
      const rendered = yield* VerifierOffice.exec("pdftoppm", ["-r", "20", "-gray", "-l", String(MAX_PAGES), converted.file, path.join(directory, "page")])
      const flat = yield* Effect.promise(async () =>
        Promise.all(
          (await fs.readdir(directory))
            .filter((name) => /^page-\d+\.pgm$/.test(name))
            .toSorted()
            .map(async (name) => blank(await Bun.file(path.join(directory, name)).bytes())),
        ),
      )
      if (!rendered.ok || flat.length === 0) return { failed: [`${label} does not render: ${rendered.error || "no pages"}`], notes: [] }
      const empty = flat.flatMap((item, index) => (item ? [index + 1] : []))
      const spill = outside.flatMap((text, index) => (text ? [`page ${index + 1} ("${text.slice(0, 80)}")`] : []))
      const leftover = found.flatMap((page, index) => {
        const match = LEFTOVER.exec(page.text)
        return match ? [`page ${index + 1} ("${match[0]}")`] : []
      })
      const failed = [
        ...(empty.length === flat.length ? [`${label} is blank on every page`] : []),
        ...(spill.length > 0 ? [`${label}: text runs off the edge of ${spill.slice(0, MAX_LISTED).join(", ")}`] : []),
        ...(leftover.length > 0 ? [`${label}: template text was left on ${leftover.slice(0, MAX_LISTED).join(", ")}`] : []),
      ]
      return {
        failed,
        notes: [
          ...(empty.length > 0 && empty.length < flat.length ? [`${label}: page ${empty.join(", ")} is blank`] : []),
          // poppler drops what lies past the page's edge, so without Ghostscript text off the page is mostly not seen.
          ...(traced?.ok
            ? []
            : [`${label}: text off the page was not checked (${ghostscript ? `Ghostscript failed: ${traced?.error}` : "Ghostscript, gs, is not installed"}); check the edges by hand`]),
          ...(failed.length === 0 ? [`harness rendered ${label}: ${flat.length} page(s)${traced?.ok ? ", no text off the page" : ""}`] : []),
        ],
      }
    }),
  )
