export * as CodeModeAuthority from "./codemode-authority"

/**
 * What a Code Mode script may change through `opencode://`. The script holds the server's own credential, so without this
 * it could answer its own permission requests, change config and credentials, or start a terminal, which runs outside the
 * sandbox a task's shell is kept in. Only ordinary work is listed: a new route is refused until it is added here.
 */
const WORK: ReadonlyArray<RegExp> = [
  /^\/api\/session(\/|$)/,
  /^\/api\/experimental\/session(\/|$)/,
  /^\/api\/(shell|worktree|vcs|websearch)(\/|$)/,
  /^\/api\/location\/reload$/,
  /^\/api\/experimental\/(generate|artifacts|automation|blob|job|fs|chain)(\/|$)/,
  // These handlers check the caller themselves and say what a script may not do.
  /^\/api\/experimental\/(control|evolve|learning|knowledge|context|orchestration|runtime)(\/|$)/,
]

/** Routes inside the groups above that are the person's: answers, a session's agent and environment, and terminals. */
const PERSONAL: ReadonlyArray<RegExp> = [
  /^\/api\/session\/[^/]+\/(permission|form)\/[^/]+\/reply$/,
  /^\/api\/session\/[^/]+\/(agent|environment)$/,
  /^\/api\/experimental\/session\/[^/]+\/terminal(\/|$)/,
  // An imported session brings its own permission rules.
  /^\/api\/experimental\/session\/import$/,
]

/** Reads that show the person's terminals or open a channel into one. */
const PRIVATE_READS = /^\/api\/(pty|experimental\/persistent-pty|experimental\/session\/[^/]+\/terminal)(\/|$)/

const message = (method: string, path: string) =>
  `Harness protection: a script cannot call ${method} ${path}. Permissions, answers to questions, config, credentials, extensions and terminals are the person's. Ask them to do it, or use the tool made for the task.`

/** Why a script may not make this request, or undefined. */
export const refusal = async (request: Request) => {
  const path = pathOf(request.url)
  const method = request.method.toUpperCase()
  if (path === undefined) return message(method, "this URL")
  if (method === "GET" || method === "HEAD") return PRIVATE_READS.test(path) ? message(method, path) : undefined
  if (!WORK.some((route) => route.test(path)) || PERSONAL.some((route) => route.test(path))) return message(method, path)
  // A session may be created or changed, but not with permission rules of the script's own choosing.
  if (/^\/api\/session(\/[^/]+)?$/.test(path) && method !== "DELETE") {
    const body: unknown = await request.clone().json().catch(() => undefined)
    if (typeof body === "object" && body !== null && "permissions" in body) return `${message(method, path)} Leave out "permissions": a child session has its parent's.`
  }
  return undefined
}

/**
 * The path as the router reads it, or undefined when it does not decode. The router ignores case and drops everything from a
 * `;` on, so `/reply;x` and `/REPLY` both reach `/reply`.
 */
const pathOf = (url: string) => {
  try {
    return decodeURIComponent(new URL(url).pathname.split(";")[0]!).toLowerCase().replace(/\/+/g, "/").replace(/(.)\/$/, "$1")
  } catch {
    return undefined
  }
}
