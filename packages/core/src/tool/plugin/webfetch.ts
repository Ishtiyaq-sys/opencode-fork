export * as WebFetchTool from "./webfetch.js"

import { lookup } from "dns/promises"
import type { Context } from "@opencode/plugin/effect/plugin"
import { ToolFailure } from "@opencode/ai/effect"
import { Duration, Effect, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http"
import { Parser } from "htmlparser2"
import { Mime } from "../../mime.js"
import { Permission } from "../../permission.js"
import { ToolOutput } from "../../tool-output.js"
import { convertHTMLToMarkdown, MAX_MARKDOWN_BYTES } from "../html-markdown.js"
import { collectBoundedResponseBody } from "../http-body.js"
import { ControlConnectivity } from "../../control/connectivity.js"

export const name = "webfetch"
export const MAX_RESPONSE_BYTES = MAX_MARKDOWN_BYTES
/** A larger response is saved whole to the tool-output store instead of being read inline; past this it is refused. */
export const MAX_SAVED_BYTES = 50 * 1024 * 1024
export const DEFAULT_TIMEOUT_SECONDS = 30
export const MAX_TIMEOUT_SECONDS = 120

export const description = `Fetch content from an HTTP or HTTPS URL and return it as text, markdown, or HTML. Markdown is the default.

Use a more targeted tool when one is available. This tool is read-only. Large text results may be replaced with a preview while the complete output is retained in managed storage.`

const Timeout = Schema.Finite.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(MAX_TIMEOUT_SECONDS))

export const Input = Schema.Struct({
  url: Schema.String.annotate({ description: "The HTTP or HTTPS URL to fetch content from" }),
  format: Schema.Literals(["text", "markdown", "html"])
    .annotate({ description: "The format to return the content in. Defaults to markdown." })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed("markdown" as const))),
  timeout: Schema.optionalKey(Timeout).annotate({
    description: `Optional timeout in seconds (maximum: ${MAX_TIMEOUT_SECONDS})`,
  }),
})

const Output = Schema.Struct({
  contentType: Schema.String,
  output: Schema.String,
})
type Format = (typeof Input.Type)["format"]

const acceptHeader = (format: Format) => {
  switch (format) {
    case "markdown":
      return "text/markdown;q=1.0, text/x-markdown;q=0.9, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1"
    case "text":
      return "text/plain;q=1.0, text/markdown;q=0.9, text/html;q=0.8, */*;q=0.1"
    case "html":
      return "text/html;q=1.0, application/xhtml+xml;q=0.9, text/plain;q=0.8, text/markdown;q=0.7, */*;q=0.1"
  }
}

const headers = (format: Format, userAgent: string) => ({
  "User-Agent": userAgent,
  Accept: acceptHeader(format),
  "Accept-Language": "en-US,en;q=0.9",
})

const openCodeUserAgent =
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OpenCode-User/1.0; +https://opencode.ai"

const isCloudflareChallenge = (error: unknown) => {
  if (!HttpClientError.isHttpClientError(error) || error.reason._tag !== "StatusCodeError") return false
  const response = error.reason.response
  return response.status === 403 && response.headers["cf-mitigated"] === "challenge"
}

const request = (url: string, format: Format, userAgent = openCodeUserAgent) =>
  HttpClientRequest.get(url).pipe(HttpClientRequest.setHeaders(headers(format, userAgent)))

const assertHttpUrl = (url: URL) => {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("URL must use http:// or https://")
  // Rules match the URL, so `https://user@evil.com` would slip past a rule for `https://evil.com/*`.
  if (url.username || url.password) throw new Error("URL must not include credentials")
  // Cloud metadata and other link-local services hold credentials and are never a page to read.
  if (isLinkLocal(url.hostname)) throw new Error("URL must not point at a link-local address")
}

/**
 * Literal loopback, private and link-local hosts. Names are not resolved, so a public name that points at a private
 * address still passes; this stops injected pages that name the address, as a link or as a redirect target.
 */
export const isPrivateHost = (hostname: string) => {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (host === "localhost" || host.endsWith(".localhost")) return true
  const v4 = (host.startsWith("::ffff:") ? host.slice(7) : host).split(".").map(Number)
  if (v4.length === 4 && v4.every((n) => Number.isInteger(n) && n >= 0 && n <= 255))
    return v4[0] === 0 || v4[0] === 10 || v4[0] === 127 || (v4[0] === 169 && v4[1] === 254) ||
      (v4[0] === 172 && v4[1] >= 16 && v4[1] <= 31) || (v4[0] === 192 && v4[1] === 168)
  return host === "::" || host === "::1" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host)
}

const isLinkLocal = (hostname: string) => /^(\[?fe[89ab]|169\.254\.)/i.test(hostname.replace(/^\[|\]$/g, ""))

/**
 * What a name's resolved addresses forbid (`B-50`). A name that points at a link-local address (cloud metadata) is refused
 * for any URL; one that points at a private address is refused only as the target of a redirect from a public host, so a
 * person's own fetch of an internal name still works. Literal addresses are checked by `assertHttpUrl` and `isPrivateHost`.
 */
export const resolvedProblem = (addresses: ReadonlyArray<string>, redirectFromPublic: boolean) => {
  if (addresses.some((address) => isLinkLocal(address) || /^::ffff:169\.254\./i.test(address)))
    return "The host name resolves to a link-local address"
  if (redirectFromPublic && addresses.some(isPrivateHost)) return "Refusing a redirect to a name that resolves to a private address"
  return undefined
}

const isName = (hostname: string) => !/^[\d.]+$/.test(hostname) && !hostname.includes(":") && !isPrivateHost(hostname)

const checkResolved = (url: string, redirectFromPublic: boolean) =>
  Effect.promise(async () => {
    const hostname = new URL(url).hostname
    if (!isName(hostname)) return undefined
    // A lookup that fails is the fetch's own error to report; this check only acts on addresses it can see.
    const found = await lookup(hostname, { all: true }).catch(() => [])
    return resolvedProblem(found.map((entry) => entry.address), redirectFromPublic)
  }).pipe(Effect.flatMap((problem) => (problem === undefined ? Effect.void : Effect.fail(new Error(problem)))))

export const MAX_REDIRECTS = 10
const redirectStatuses = new Set([301, 302, 303, 307, 308])

// Follows redirects here instead of in fetch so each new URL is checked against the permission rules first.
const execute = (
  http: HttpClient.HttpClient,
  check: (url: string) => Effect.Effect<void, Error>,
  url: string,
  format: Format,
  userAgent = openCodeUserAgent,
  redirects = 0,
  origin?: string,
): Effect.Effect<HttpClientResponse.HttpClientResponse, Error> =>
  checkResolved(url, redirects > 0 && !isPrivateHost(new URL(origin ?? url).hostname)).pipe(Effect.andThen(() => http.execute(request(url, format, userAgent)))).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.flatMap((response) => {
      const location = response.headers.location
      if (!redirectStatuses.has(response.status) || !location) return HttpClientResponse.filterStatusOk(response)
      if (redirects >= MAX_REDIRECTS) return Effect.fail(new Error(`Too many redirects (more than ${MAX_REDIRECTS})`))
      return Effect.gen(function* () {
        const next = yield* Effect.try({
          try: () => {
            const target = new URL(location, url)
            assertHttpUrl(target)
            // A public page must not send the agent to a service on this machine or its network.
            if (isPrivateHost(target.hostname) && !isPrivateHost(new URL(url).hostname))
              throw new Error("Refusing a redirect from a public host to a private address")
            target.hash = ""
            return target.href
          },
          catch: (error) => (error instanceof Error ? error : new Error(String(error))),
        })
        yield* check(next)
        return yield* execute(http, check, next, format, userAgent, redirects + 1, origin ?? url)
      })
    }),
  )

const collectBody = (response: HttpClientResponse.HttpClientResponse) =>
  collectBoundedResponseBody(
    response,
    MAX_SAVED_BYTES,
    () => new Error(`Response too large (exceeds ${MAX_SAVED_BYTES} byte limit)`),
  )

// Models take a PDF as media only when they accept it; the text lets any model read and quote it.
export const pdfText = (bytes: Uint8Array) =>
  Effect.tryPromise({
    try: async () => {
      const binary = Bun.which("pdftotext")
      if (!binary) throw new Error("Reading a PDF needs pdftotext (poppler), which is not installed")
      const proc = Bun.spawn([binary, "-layout", "-", "-"], { env: process.env, stdin: new Blob([bytes]), stdout: "pipe", stderr: "pipe" })
      const [text, error, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
      if (code !== 0) throw new Error(`pdftotext failed: ${error.trim().split("\n")[0] ?? code}`)
      return text
    },
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  })

const isImageAttachment = (mime: string) =>
  mime.startsWith("image/") && mime !== "image/svg+xml" && mime !== "image/vnd.fastbidsheet"
const convert = (content: string, contentType: string, format: Format) => {
  if (!contentType.includes("text/html")) return content
  if (format === "markdown") return convertHTMLToMarkdown(content)
  if (format === "text") return extractTextFromHTML(content)
  return content
}

/** A page as plain text for tools that read many pages (research), under webfetch's redirect, address and size checks. */
export const fetchText = (http: HttpClient.HttpClient, check: (url: string) => Effect.Effect<void, Error>, url: string) =>
  Effect.gen(function* () {
    yield* Effect.try({ try: () => assertHttpUrl(new URL(url)), catch: (e) => (e instanceof Error ? e : new Error(String(e))) })
    const response = yield* execute(http, check, url, "text")
    const contentType = response.headers["content-type"] || ""
    const mime = Mime.essence(contentType)
    if (mime === "application/pdf") return yield* pdfText(yield* collectBody(response))
    if (!Mime.isTextual(mime)) return yield* Effect.fail(new Error(`Unsupported content type: ${mime}`))
    return convert(new TextDecoder().decode(yield* collectBody(response)), contentType, "text")
  })

export const Plugin = {
  id: "opencode.tool.webfetch",
  effect: Effect.fn("WebFetchTool.Plugin")(function* (ctx: Context) {
    const http = yield* HttpClient.HttpClient
    const permission = yield* Permission.Service
    const toolOutput = yield* ToolOutput.Service

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              // Rules match the URL as written. The fragment is never sent, and would keep a rule for the exact
              // URL from matching.
              const url = input.url.split("#")[0]
              yield* Effect.try({
                try: () => assertHttpUrl(new URL(url)),
                catch: (error) => error,
              })
              // Offline mode: the fetch is kept for later, never sent, and never replayed without the person.
              if (ControlConnectivity.offlineMode()) {
                const deferred = ControlConnectivity.deferNow({ kind: "web_fetch", label: url })
                return yield* Effect.fail(new Error(`Offline mode is on, so ${url} was not fetched. It is kept as deferred work (${deferred.id}) to confirm once back online.`))
              }

              yield* permission.assert({
                action: name,
                resources: [url],
                save: Permission.site(url),
                metadata: input,
                ...Permission.invocation(context),
              })

              const { body, contentType } = yield* Effect.gen(function* () {
                const check = (next: string) =>
                  permission.assertNotDenied({
                    action: name,
                    resources: [next],
                    metadata: { ...input, url: next },
                    ...Permission.invocation(context),
                  })
                const response = yield* execute(http, check, url, input.format).pipe(
                  Effect.catchIf(isCloudflareChallenge, () => execute(http, check, url, input.format, "opencode")),
                )
                const contentType = response.headers["content-type"] || ""
                const mime = Mime.essence(contentType)
                if (isImageAttachment(mime))
                  return yield* Effect.fail(new Error(`Unsupported fetched image content type: ${mime}`))
                if (mime === "application/pdf")
                  return { body: new TextEncoder().encode(yield* pdfText(yield* collectBody(response))), contentType: "text/plain" }
                if (!Mime.isTextual(mime))
                  return yield* Effect.fail(new Error(`Unsupported fetched file content type: ${mime}`))
                return { body: yield* collectBody(response), contentType }
              }).pipe(
                Effect.timeoutOrElse({
                  duration: Duration.seconds(input.timeout ?? DEFAULT_TIMEOUT_SECONDS),
                  orElse: () => Effect.fail(new Error("Request timed out")),
                }),
              )
              if (body.byteLength > MAX_RESPONSE_BYTES) {
                const file = yield* toolOutput.save(body, contentType.includes("html") ? ".html" : ".txt")
                const message = `[This page is ${(body.byteLength / 1024 / 1024).toFixed(1)} MiB, over the ${MAX_RESPONSE_BYTES / 1024 / 1024} MiB read limit. The raw response was saved to ${file}; search it with grep or read line ranges with the read tool.]`
                return { output: { contentType, output: message }, content: message, metadata: { contentType, outputPath: file } }
              }
              const content = new TextDecoder().decode(body)
              const output = yield* Effect.try({
                try: () => convert(content, contentType, input.format),
                catch: (error) => error,
              })
              return { output: { contentType, output }, content: output, metadata: { contentType } }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: `Unable to fetch ${input.url}`, error }))),
        }),
      )
      .pipe(Effect.orDie)
  }),
}

export function extractTextFromHTML(html: string) {
  let text = ""
  let skipDepth = 0
  const parser = new Parser({
    onopentag(name) {
      if (skipDepth > 0 || ["script", "style", "noscript", "iframe", "object", "embed"].includes(name)) skipDepth++
    },
    ontext(input) {
      if (skipDepth === 0) text += input
    },
    onclosetag() {
      if (skipDepth > 0) skipDepth--
    },
  })
  parser.write(html)
  parser.end()
  return text.trim()
}

export { convertHTMLToMarkdown }
