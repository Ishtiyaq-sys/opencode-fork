import { noTimeoutFetch } from "@opencode/util/no-timeout-fetch"
import { createSignal } from "solid-js"

// Reads the server failed to answer (5xx), by route. Pages fall back to an empty list, which alone would say that nothing exists.
const [failedReads, setFailedReads] = createSignal<ReadonlySet<string>>(new Set())
export { failedReads }

export function keepFailedReads(kept: ReadonlySet<string>) {
  setFailedReads((current) => new Set([...current].filter((route) => kept.has(route))))
}

export const watchedFetch = (async (request: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const response = await noTimeoutFetch(request, init)
  if ((init?.method ?? (request instanceof Request ? request.method : "GET")) !== "GET") return response
  const { pathname, searchParams } = new URL(request instanceof Request ? request.url : request)
  // Per folder, so one project's answer does not clear another's failure; other parameters (a cursor) vary between retries.
  const folder = [...searchParams].filter(([name]) => name.includes("directory")).map(([, value]) => value).join(" ")
  const route = `${pathname.replace(/^\/api\/(experimental\/)?/, "")}${folder && ` for ${folder}`}`
  // A feature that is switched off answers 503 and names its flag: nothing failed, so there is nothing to warn about.
  const off = response.status === 503 && /enable the \w+ flag/.test(await response.clone().text())
  const failed = response.status >= 500 && !off
  if (failed) setFailedReads((current) => new Set(current).add(route))
  if (!failed && failedReads().has(route)) setFailedReads((current) => new Set([...current].filter((item) => item !== route)))
  return response
}) as typeof fetch
