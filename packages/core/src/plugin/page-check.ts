export * as PageCheckPlugin from "./page-check.js"

import path from "path"
import { pathToFileURL } from "url"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Duration, Effect, Option, Schema } from "effect"
import { Flag } from "../flag.js"
import { Breaker } from "../flag/breaker.js"
import { LaptopCdp } from "../orchestration/laptop/cdp.js"

/**
 * Page check. When an agent writes or edits an HTML file, the harness itself loads it in a headless browser and adds what
 * went wrong (script errors, files that failed to load, rejected promises, console errors) to the tool result, so the
 * model sees a broken page in the same reply that wrote it, whatever model it is and whatever the prompt said.
 */

/** Recorded in the page before its own scripts run; failed `<script>`/`<img>` loads surface as capture-phase errors. */
export const RECORDER = `(() => {
  const problems = []
  window.__opencodePageCheck = problems
  window.addEventListener("error", (event) => {
    const target = event.target
    if (target && target !== window && (target.src || target.href)) problems.push("failed to load " + (target.src || target.href))
    else problems.push((event.message || "error") + (event.lineno ? " (line " + event.lineno + ")" : ""))
  }, true)
  window.addEventListener("unhandledrejection", (event) => problems.push("unhandled rejection: " + String(event.reason && event.reason.message || event.reason)))
  const original = console.error
  console.error = (...args) => { problems.push("console.error: " + args.map(String).join(" ")); original.apply(console, args) }
})()`

/** How long the page runs after its load event before it is read; long enough for a first animation frame to fail. */
const SETTLE = Duration.millis(2500)
const LIMIT = Duration.seconds(30)
/** Software WebGL, so a 3D page is judged on its code, not on the headless browser having no GPU. */
const ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--allow-file-access-from-files"]

/** Most pages one tool call is loaded for; each load takes seconds, so a program that writes many pages is checked on the first few. */
const MAX_PAGES = 3

const Target = Schema.Struct({ path: Schema.String })
const decodeTarget = Schema.decodeUnknownOption(Target)
// What a Code Mode `execute` call reports in its metadata for the files its program changed.
const Changed = Schema.Struct({ files: Schema.Array(Schema.Struct({ file: Schema.String, status: Schema.String })) })
const decodeChanged = Schema.decodeUnknownOption(Changed)

const isHtml = (file: string) => /\.html?$/i.test(file)

/** The HTML files a finished tool call wrote: `write` and `edit` name one; `execute` lists every file its program changed. */
export const pagesWritten = (tool: string, input: unknown, metadata: unknown): ReadonlyArray<string> => {
  if (tool === "write" || tool === "edit") {
    const target = decodeTarget(input)
    return Option.isSome(target) && isHtml(target.value.path) ? [target.value.path] : []
  }
  if (tool !== "execute") return []
  const changed = decodeChanged(metadata)
  return Option.isNone(changed)
    ? []
    : [...new Set(changed.value.files.filter((item) => item.status !== "deleted" && isHtml(item.file)).map((item) => item.file))].slice(0, MAX_PAGES)
}

export const Plugin = {
  id: "opencode.page-check",
  effect: Effect.fn("PageCheckPlugin.Plugin")(function* (ctx: Context) {
    const flags = yield* Flag.Service
    yield* ctx.tool.hook("execute.after", (event) =>
      Effect.gen(function* () {
        if (event.status !== "completed") return
        const pages = pagesWritten(event.tool, event.input, event.result.metadata)
        if (pages.length === 0 || !(yield* flags.enabled("page_check"))) return
        // The third browser fault trips the flag, so a broken Chrome stops costing a launch attempt on every write.
        const reports = yield* Effect.forEach(pages, (page) =>
          Breaker.guard("page_check", run(path.resolve(ctx.location.directory, page)), Effect.succeed(`Page check (harness) could not run for ${path.basename(page)}.`)).pipe(
            Effect.catch((error) => Effect.succeed(couldNotRun(error))),
          ),
        )
        const report = reports.filter((item) => item !== undefined).join("\n\n")
        if (report === "") return
        const content = event.result.content
        event.result = {
          ...event.result,
          content:
            content === undefined
              ? `${event.result.output === undefined ? "" : JSON.stringify(event.result.output)}\n\n${report}`
              : typeof content === "string"
                ? `${content}\n\n${report}`
                : [...content, { type: "text" as const, text: report }],
        }
      }),
    )
  }),
}

/**
 * The report for one page, or undefined when no browser is available (the check is skipped, not failed). A failure of the
 * browser itself raises: `check` turns it into a note, and the hook counts it against the `page_check` breaker (`CH-57`).
 */
export const run = (file: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      if (!LaptopCdp.executable()) return undefined
      const browser = yield* LaptopCdp.launch({ args: ARGS })
      yield* browser.preload(RECORDER)
      yield* browser.navigate(pathToFileURL(file).href)
      yield* Effect.sleep(SETTLE)
      const problems = yield* browser.evaluate("JSON.stringify(window.__opencodePageCheck || [])")
      return format(file, typeof problems === "string" ? (JSON.parse(problems) as ReadonlyArray<string>) : [])
    }),
  ).pipe(
    Effect.timeoutOption(LIMIT),
    Effect.map((result) =>
      Option.match(result, {
        onNone: () => `Page check (harness): ${path.basename(file)} did not finish loading within ${Duration.format(LIMIT)}.`,
        onSome: (report) => report,
      }),
    ),
  )

const couldNotRun = (error: { readonly message: string }) => `Page check (harness) could not run: ${error.message}`

export const check = (file: string) => run(file).pipe(Effect.catch((error) => Effect.succeed(couldNotRun(error))))

export const format = (file: string, problems: ReadonlyArray<string>) => {
  const unique = [...new Set(problems)]
  if (unique.length === 0)
    return `Page check (harness): opened ${path.basename(file)} in a headless browser; no script errors and no failed loads.`
  return [
    `Page check (harness): opened ${path.basename(file)} in a headless browser and found ${unique.length} problem(s). Fix them before saying the page works:`,
    ...unique.map((problem) => `- ${problem}`),
  ].join("\n")
}
