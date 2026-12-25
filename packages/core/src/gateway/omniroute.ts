export * as OmniRoute from "./omniroute.js"

import type { Gateway } from "@opencode/schema/gateway"
import { Account } from "@opencode/util/account"
import { Global } from "@opencode/util/global"
import { execFile, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { setTimeout as sleep } from "node:timers/promises"
import { which } from "../util/which.js"
import { GatewayProviders } from "./providers.js"

/** The upstream release this integration was checked against (github.com/cheaper-inference/OmniRoute, MIT). */
export const TESTED = "3.8.55"
export const PROVIDER = "omniroute"
export const DEFAULT_URL = `http://127.0.0.1:${Account.port(20128, Account.owner(undefined, ""))}`

const run = promisify(execFile)
const home = () => path.join(Global.Path.data, "omniroute")
/** The project's own copy, once `bun run omniroute:build` has built it. */
const projectRoot = () => path.join(import.meta.dirname, "..", "..", "..", "..", "vendor", "omniroute")
const managedRoot = () => path.join(home(), "node_modules", "omniroute")
const logFile = () => path.join(Global.Path.log, "omniroute.log")

/** Only what the gateway needs: keys in the server's own environment are not handed to it. */
const childEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      ([name, value]) =>
        value !== undefined &&
        (/^(PATH|HOME|USER|LOGNAME|SHELL|LANG|TMPDIR|TEMP|TMP|DATA_DIR|APPDATA|LOCALAPPDATA|USERPROFILE|SYSTEMROOT|COMSPEC|PATHEXT|DISPLAY|WAYLAND_DISPLAY|NODE_EXTRA_CA_CERTS)$/i.test(name) ||
          /^(LC_|XDG_|OMNIROUTE_|NVM_|npm_config_|HTTPS?_PROXY$|NO_PROXY$|ALL_PROXY$)/i.test(name)) &&
        !/^OMNIROUTE_.*KEY$/i.test(name),
    ),
  ) as Record<string, string>

export const isLoopback = (url: string) => {
  if (!URL.canParse(url)) return false
  return /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i.test(new URL(url).hostname)
}

/** The address without `/v1`, or the reason it cannot be used. A key never travels unencrypted beyond this computer. */
export function address(input: string): { readonly url: string } | { readonly problem: string } {
  const text = input.trim()
  const full = /^https?:\/\//i.test(text) ? text : `${/^(localhost|127\.)/.test(text) ? "http" : "https"}://${text}`
  if (!URL.canParse(full)) return { problem: "That is not an address. Example: https://gateway.example.com" }
  const url = new URL(full)
  if (url.username || url.password) return { problem: "Leave the password out of the address" }
  if (url.protocol === "http:" && !isLoopback(full)) return { problem: "Use https for a gateway on another computer, so the key is not sent in the open" }
  return { url: `${url.origin}${url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "")}` }
}

type Install = { readonly root: string; readonly version: string; readonly managed: boolean }

const readInstall = async (root: string, managed: boolean): Promise<Install | undefined> => {
  const info = await fs.readFile(path.join(root, "package.json"), "utf8").then(JSON.parse, () => undefined)
  return info?.name === "omniroute" ? { root, version: String(info.version), managed } : undefined
}

export async function installed(): Promise<Install | undefined> {
  const found = which("omniroute")
  const real = found ? await fs.realpath(found).catch(() => undefined) : undefined
  const built = await fs.access(path.join(projectRoot(), "dist", "server.js")).then(() => true, () => false)
  return (built ? await readInstall(projectRoot(), false) : undefined) || (await readInstall(managedRoot(), true)) || (real ? readInstall(path.dirname(path.dirname(real)), false) : undefined)
}

/** The Node.js that can run OmniRoute, or why this computer has none. */
export const nodeProgram = async () => {
  const bin = which("node")
  const version = bin ? await run(bin, ["--version"]).then((r) => r.stdout.trim(), () => "") : ""
  const [major = 0, minor = 0, patch = 0] = version.replace(/^v/, "").split(".").map(Number)
  const fits = (major === 22 && (minor > 22 || (minor === 22 && patch >= 2))) || (major >= 24 && major < 27)
  if (!bin || !fits) throw new Error(`OmniRoute needs Node.js 22.22.2 or later, or 24 to 26 (${version ? `this computer has ${version}` : "it is not installed"}). Get it from https://nodejs.org, then try again.`)
  return bin
}

const tokens = new Map<string, string>()

/** OmniRoute's own local command-line token (its docs/security/CLI_TOKEN.md). It only works from this computer. */
async function localToken(install: Install) {
  const known = tokens.get(install.root)
  if (known) return known
  const script = "const m=await import(process.argv[1]);process.stdout.write(await m.getCliToken())"
  const file = pathToFileURL(path.join(install.root, "bin/cli/utils/cliToken.mjs")).href
  const result = await run(await nodeProgram(), ["--input-type=module", "-e", script, file], { env: childEnv(), timeout: 15_000 })
  const token = result.stdout.trim()
  if (token) tokens.set(install.root, token)
  return token
}

/** Keeps anything shaped like a credential out of messages. */
export const redact = (text: string) =>
  text
    .replace(/\b(sk|ghp|gho|ghu|xai|gsk|AIza|ya29)[-_.A-Za-z0-9]{8,}/g, "[hidden]")
    .replace(/\beyJ[\w-]+\.[\w-]+(\.[\w-]+)?/g, "[hidden]")
    .replace(/((?:access|refresh|id)?_?(?:token|key|secret|password|code)["']?\s*[:=]\s*["']?)[^\s"',&}]{6,}/gi, "$1[hidden]")
    .slice(0, 400)

type Json = Record<string, any>

async function call(base: string, route: string, init: { method?: string; body?: unknown; timeout?: number } = {}): Promise<Json> {
  if (!isLoopback(base)) throw new Error(`This gateway runs on another computer; manage its accounts at ${base}`)
  const install = await installed()
  if (!install) throw new Error("OmniRoute is not installed on this computer")
  const response = await fetch(`${base}${route}`, {
    method: init.method ?? "GET",
    headers: { accept: "application/json", "content-type": "application/json", "x-omniroute-cli-token": await localToken(install) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    redirect: "error",
    signal: AbortSignal.timeout(init.timeout ?? 20_000),
  })
  const body = (await response.json().catch(() => ({}))) as Json
  if (response.ok) return body
  const reason = typeof body.error === "string" ? body.error : (body.error?.message ?? body.message)
  if (response.status === 401) tokens.clear()
  throw Object.assign(new Error(redact(String(reason ?? `OmniRoute answered ${response.status}`))), { body, status: response.status })
}

/** `other`: something answers on the port, but it is not OmniRoute. */
export async function probe(base: string): Promise<{ readonly state: "up"; readonly version?: string } | { readonly state: "down" | "other" }> {
  const get = (route: string) => fetch(`${base}${route}`, { signal: AbortSignal.timeout(4_000), redirect: "manual" })
  const health = await get("/api/health").catch(() => undefined)
  if (!health) return { state: "down" }
  const answer = (await health.json().catch(() => undefined)) as Json | undefined
  if (!health.ok || answer?.status !== "ok") return { state: "other" }
  const models = await get("/v1/models").catch(() => undefined)
  if (!models || (models.status !== 200 && models.status !== 401)) return { state: "other" }
  return { state: "up" }
}

const boundToAll = async (base: string) => {
  if (process.platform !== "linux") return false
  const port = Number(new URL(base).port || 80).toString(16).toUpperCase().padStart(4, "0")
  const table = await Promise.all(["/proc/net/tcp", "/proc/net/tcp6"].map((file) => fs.readFile(file, "utf8").catch(() => "")))
  return table.join("\n").split("\n").some((line) => {
    const [, local, , state] = line.trim().split(/\s+/)
    return state === "0A" && local !== undefined && /^0+:/.test(local) && local.endsWith(`:${port}`)
  })
}

const account = (raw: Json): Gateway.Account => ({
  id: String(raw.id),
  provider: String(raw.provider),
  name: String(raw.displayName || raw.email || raw.name || raw.provider),
  method: raw.authType === "apikey" ? "API key" : "sign-in",
  active: raw.isActive !== false,
  status: String(raw.testStatus ?? "unknown"),
  ...(raw.lastError ? { problem: redact(String(raw.lastError)) } : {}),
  ...(raw.providerSpecificData?.subscriptionTier || raw.providerSpecificData?.organizationType
    ? { plan: String(raw.providerSpecificData.subscriptionTier ?? raw.providerSpecificData.organizationType).replaceAll("_", " ") }
    : {}),
  ...(raw.lastTested ? { checkedAt: String(raw.lastTested) } : {}),
})

export const accounts = async (base: string) => ((await call(base, "/api/providers")).connections ?? []).map(account) as Gateway.Account[]

/** The providers that have a working account, or undefined when the gateway cannot be asked (a remote one). */
export async function connectedProviders(base: string): Promise<ReadonlySet<string> | undefined> {
  if (!isLoopback(base)) return undefined
  return accounts(base).then(
    (list) => new Set(list.filter(working).map((item) => item.provider)),
    () => undefined,
  )
}

const working = (item: Gateway.Account) => item.active && !/error|expired|invalid|banned|deactivated/i.test(item.status)

const serviceFile = () => path.join(home(), "service.json")
/** Whether OpenCode keeps the gateway running: on after a set-up or a start, off after a stop, undefined before either. */
export const kept = () =>
  fs.readFile(serviceFile(), "utf8").then(
    (text) => JSON.parse(text).keep === true,
    () => undefined,
  )
const keep = async (value: boolean) => {
  await fs.mkdir(home(), { recursive: true, mode: 0o700 })
  await fs.writeFile(serviceFile(), JSON.stringify({ keep: value }))
}

/**
 * One look of the background service: starts a gateway that should run and does not. After three failed starts in a row
 * it leaves the problem on the page instead of trying for ever; a set-up or a start clears that.
 */
export async function tend(base = DEFAULT_URL) {
  if (work.task?.running || (await kept()) !== true || !(await installed())) return
  if ((await probe(base)).state !== "down") return void (work.failures = 0)
  if (work.failures >= 3) return
  await track(async (step) => {
    step("Starting OmniRoute")
    await start(base)
  }).then(
    () => void (work.failures = 0),
    () => void work.failures++,
  )
}

const codexLogin = () => path.join(process.env.CODEX_HOME || path.join(Global.Path.home, ".codex"), "auth.json")

const listFile = () => path.join(home(), "models.json")

export const remember = (base: string, items: readonly unknown[]) =>
  isLoopback(base) && base === DEFAULT_URL
    ? fs
        .mkdir(home(), { recursive: true, mode: 0o700 })
        .then(() => fs.writeFile(listFile(), JSON.stringify(items)))
        .catch(() => undefined)
    : Promise.resolve()

/** The last model list, only while the gateway is meant to be up and does not answer yet; never after it refused a key. */
export async function remembered(base: string): Promise<readonly unknown[] | undefined> {
  if (base !== DEFAULT_URL || (await kept()) !== true || (await probe(base)).state !== "down") return undefined
  return fs.readFile(listFile(), "utf8").then(JSON.parse, () => undefined)
}

const work: { task?: Gateway.Task; failures: number } = { failures: 0 }

export async function status(input: { readonly base: string; readonly keySaved: boolean; readonly models: number }): Promise<Gateway.Status> {
  const local = isLoopback(input.base)
  const [install, seen, login] = await Promise.all([
    local ? installed() : undefined,
    probe(input.base),
    fs.access(codexLogin()).then(() => true, () => false),
  ])
  const up = seen.state === "up"
  // One that OpenCode already uses is kept running from now on, as if it had been set up here.
  if (up && local && input.keySaved && (await kept()) === undefined) await keep(true)
  const offered = install ? await GatewayProviders.all(install.root) : []
  const list = up && local ? await accounts(input.base).then((value) => ({ value }), (error: Error) => ({ problem: error.message })) : undefined
  const problem =
    seen.state === "other"
      ? `Another program answers at ${input.base}. Close it, or start OmniRoute on another port and enter that address.`
      : !local && !up
        ? `${input.base} does not answer`
        : list && "problem" in list
          ? list.problem
          : undefined
  return {
    state: !local ? "remote" : up ? "running" : seen.state === "other" ? "conflict" : install ? "stopped" : "missing",
    url: input.base,
    ...(install ? { version: install.version } : {}),
    tested: TESTED,
    managed: install?.managed ?? false,
    exposed: up && local && (await boundToAll(input.base)),
    keySaved: input.keySaved,
    manageable: list !== undefined && "value" in list,
    ...(problem ? { problem } : {}),
    ...(work.task ? { task: work.task } : {}),
    accounts: list && "value" in list ? list.value : [],
    connectable: offered.map((item) => ({ ...item, importable: item.id === "codex" && login })),
    kept: (await kept()) === true,
    models: input.models,
  }
}

async function install(version = TESTED) {
  await nodeProgram()
  const npm = which("npm")
  if (!npm) throw new Error("npm was not found; it comes with Node.js (https://nodejs.org)")
  await fs.mkdir(home(), { recursive: true, mode: 0o700 })
  await run(npm, ["install", "--prefix", home(), "--no-audit", "--no-fund", "--loglevel=error", `omniroute@${version}`], {
    env: childEnv(),
    timeout: 15 * 60_000,
    maxBuffer: 16 * 1024 * 1024,
  }).catch((error: { stderr?: string; message: string }) => {
    throw new Error(`OmniRoute could not be installed: ${redact(error.stderr?.trim().split("\n").slice(-3).join(" ") || error.message)}`)
  })
}

const command = async (args: readonly string[]) => {
  const found = await installed()
  if (!found) throw new Error("OmniRoute is not installed")
  return { bin: await nodeProgram(), args: [path.join(found.root, "bin", "omniroute.mjs"), ...args], cwd: found.root }
}

const portOf = (base: string) => new URL(base).port || "20128"

export async function start(base: string) {
  const before = await probe(base)
  if (before.state === "up") return
  if (before.state === "other") throw new Error(`Another program already uses ${base}`)
  const serve = await command(["serve", "--no-open", "--no-tray", "--port", portOf(base)])
  await fs.mkdir(path.dirname(logFile()), { recursive: true })
  const log = await fs.open(logFile(), "w", 0o600)
  const child = spawn(serve.bin, serve.args, {
    cwd: serve.cwd,
    detached: true,
    stdio: ["ignore", log.fd, log.fd],
    env: { ...childEnv(), OMNIROUTE_SERVER_HOST: "127.0.0.1" },
  })
  const exit = { code: undefined as number | null | undefined }
  child.on("exit", (code) => (exit.code = code))
  child.on("error", () => (exit.code = -1))
  child.unref()
  await log.close()
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    if ((await probe(base)).state === "up") return
    if (exit.code !== undefined) break
    await sleep(700)
  }
  const tail = (await fs.readFile(logFile(), "utf8").catch(() => "")).trim().split("\n").slice(-3).join(" ")
  throw new Error(`OmniRoute did not start. ${redact(tail)} (log: ${logFile()})`)
}

export async function stop(base: string) {
  if ((await probe(base)).state !== "up") return
  const halt = await command(["stop", "--port", portOf(base)])
  await run(halt.bin, halt.args, { cwd: halt.cwd, env: childEnv(), timeout: 40_000 })
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    if ((await probe(base)).state === "down") return
    await sleep(400)
  }
  throw new Error("OmniRoute is still running; stop it where it was started")
}

async function upgrade(base: string) {
  const current = await installed()
  if (!current?.managed) throw new Error("This OmniRoute was installed outside OpenCode; update it with: npm install -g omniroute")
  if (current.version === TESTED) return
  const backup = await command(["backup"])
  await run(backup.bin, backup.args, { cwd: backup.cwd, env: childEnv(), timeout: 120_000 }).catch(() => {
    throw new Error("The backup before the update failed, so nothing was changed")
  })
  await stop(base)
  await install()
  await start(base).catch(async (error: Error) => {
    await install(current.version)
    await start(base)
    throw new Error(`The new version did not start, so ${current.version} is back: ${error.message}`)
  })
}

const makeKey = async (base: string) => {
  const created = await call(base, "/api/keys", { method: "POST", body: { name: "OpenCode" } })
  if (typeof created.key !== "string") throw new Error("OmniRoute did not return a key")
  return created.key
}

const track = async (steps: (step: (text: string) => void) => Promise<void>) => {
  if (work.task?.running) throw new Error(`Still working: ${work.task.step}`)
  const step = (text: string) => void (work.task = { running: true, step: text })
  step("Checking")
  await steps(step).then(
    () => void (work.task = undefined),
    (error: Error) => {
      work.task = { running: false, step: work.task?.step ?? "", error: redact(error.message) }
      throw error
    },
  )
}

/** Installs, starts and connects whatever is missing. `saveKey` keeps the new key in the credential store. */
export const setup = (input: { readonly base: string; readonly keyWorks: () => Promise<boolean>; readonly saveKey: (key: string) => Promise<void> }) =>
  track(async (step) => {
    if ((await probe(input.base)).state !== "up") {
      if (!(await installed())) {
        step(`Installing OmniRoute ${TESTED} (a few minutes the first time)`)
        await install()
      }
      step("Starting OmniRoute")
      await start(input.base)
    }
    work.failures = 0
    await keep(true)
    step("Connecting OpenCode to it")
    if (!(await input.keyWorks())) await input.saveKey(await makeKey(input.base))
  })

export const service = (base: string, action: "start" | "stop" | "restart" | "upgrade") =>
  track(async (step) => {
    if (!isLoopback(base)) throw new Error("This gateway runs on another computer; control it there")
    if (action === "upgrade") {
      step(`Updating OmniRoute to ${TESTED}`)
      return upgrade(base)
    }
    work.failures = 0
    await keep(action !== "stop")
    if (action !== "start") {
      step("Stopping OmniRoute")
      await stop(base)
    }
    if (action !== "stop") {
      step("Starting OmniRoute")
      await start(base)
    }
  })

/** A gateway that asks for no key takes any, so having none saved counts as not connected. */
export const keyWorks = async (base: string, key: string | undefined) =>
  key !== undefined &&
  fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000), redirect: "error" }).then(
    async (response) => (await response.body?.cancel(), response.ok),
    () => false,
  )

type Attempt = {
  readonly provider: string
  readonly base: string
  readonly expires: number
  readonly finish: (code?: string) => Promise<Gateway.SignInState>
  readonly close?: () => void
}
const attempts = new Map<string, Attempt>()
const ATTEMPT_MS = 5 * 60_000

const pending: Gateway.SignInState = { status: "pending", message: "Waiting for you to finish in the browser" }
const signedIn = (body: Json): Gateway.SignInState => ({
  status: "complete",
  message: `Connected ${body.connection?.email ?? body.connection?.displayName ?? "the account"}`,
})

const poll = (base: string, route: string, body: unknown) => async (): Promise<Gateway.SignInState> => {
  const answer: Json = await call(base, route, { method: "POST", body }).catch((error: Error & { body?: Json }) => error.body ?? { error: error.message })
  if (answer.success) return signedIn(answer)
  if (answer.pending || answer.error === "authorization_pending" || answer.error === "slow_down") return pending
  const reason = answer.errorDescription ?? (typeof answer.error === "string" ? answer.error : answer.error?.message)
  return reason ? { status: "failed", message: redact(String(reason)) } : pending
}

/** A provider's confirmation page shows `code#state`, or the browser's address bar holds the whole callback URL. */
export function parseCode(text: string) {
  const input = text.trim()
  if (URL.canParse(input) && /^https?:/i.test(input)) {
    const url = new URL(input)
    return { code: url.searchParams.get("code") ?? undefined, state: url.searchParams.get("state") ?? (url.hash.slice(1) || undefined) }
  }
  const [code, state] = input.split("#", 2)
  return { code: code || undefined, state: state || undefined }
}

const exchange = (base: string, provider: string, started: Json, redirectUri: string | undefined) => async (code: string, state?: string) => {
  // The state proves this callback answers the sign-in started here.
  if (state && started.state && /[?&]state=/.test(String(started.authUrl)) && state !== started.state) return { status: "failed", message: "That code belongs to another sign-in; start again" } as const
  return call(base, `/api/oauth/${provider}/exchange`, {
    method: "POST",
    timeout: 60_000,
    body: { code, redirectUri, codeVerifier: started.codeVerifier, ...(started.state ? { state: started.state } : {}) },
  }).then(signedIn, (error: Error): Gateway.SignInState => ({ status: "failed", message: error.message }))
}

async function loopback(base: string, provider: string) {
  const result: { state: Gateway.SignInState } = { state: pending }
  const handler: { accept?: (code: string, state?: string) => Promise<Gateway.SignInState> } = {}
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1")
    if (url.pathname !== "/callback") return void response.writeHead(404).end()
    const done = (state: Gateway.SignInState) => {
      result.state = state
      response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(`${state.message}. You can close this page and go back to OpenCode.`)
      server.close()
    }
    const code = url.searchParams.get("code")
    if (!code || !handler.accept) return done({ status: "failed", message: "The sign-in was refused" })
    void handler.accept(code, url.searchParams.get("state") ?? "missing").then(done)
  })
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve))
  server.unref()
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`
  const started = await call(base, `/api/oauth/${provider}/authorize?redirect_uri=${encodeURIComponent(redirectUri)}`).catch((error) => {
    server.close()
    throw error
  })
  handler.accept = exchange(base, provider, started, started.redirectUri ?? redirectUri)
  return { url: String(started.authUrl), redirectUri, accept: handler.accept, finish: async () => result.state, close: () => void server.close() }
}

type Begun = { url: string; code?: string; mode: "wait" | "paste"; finish: Attempt["finish"]; close?: () => void }

const callback = async (base: string, provider: string): Promise<Begun> => {
  const started = await call(base, `/api/oauth/${provider}/start-callback-server`)
  return { url: String(started.authUrl), mode: "wait", finish: poll(base, `/api/oauth/${provider}/poll-callback`, {}) }
}

const device = async (base: string, provider: string): Promise<Begun> => {
  const started = await call(base, `/api/oauth/${provider}/device-code`)
  const code = started.user_code ?? started.userCode
  return {
    url: String(started.verification_uri_complete ?? started.verificationUriComplete ?? started.verification_uri ?? started.verificationUri),
    ...(code ? { code: String(code) } : {}),
    mode: "wait",
    finish: poll(base, `/api/oauth/${provider}/poll`, {
      deviceCode: started.device_code ?? started.deviceCode,
      ...(started.codeVerifier ? { codeVerifier: started.codeVerifier } : {}),
    }),
  }
}

/** Waits for the browser here when the provider sends it back to this computer; otherwise the page shows a code to paste. */
const browser = async (base: string, provider: string): Promise<Begun> => {
  const waiting = await loopback(base, provider)
  if (decodeURIComponent(waiting.url).includes(waiting.redirectUri)) return { ...waiting, mode: "wait" }
  waiting.close()
  return {
    url: waiting.url,
    mode: "paste",
    finish: async (text) => {
      const parsed = parseCode(text ?? "")
      return parsed.code ? waiting.accept(parsed.code, parsed.state) : { status: "failed", message: "No code was entered" }
    },
  }
}

/** OmniRoute does not say which way a provider signs in, so each is asked for in turn; it refuses the ones that do not fit. */
async function begin(base: string, provider: string): Promise<Begun> {
  const problems: string[] = []
  for (const way of [callback, device, browser]) {
    const begun = await way(base, provider).catch((error: Error) => void problems.push(error.message))
    if (!begun) continue
    if (/^https:\/\//.test(begun.url)) return begun
    begun.close?.()
  }
  throw new Error(problems.find((text) => !/not support/i.test(text)) ?? "This account has no browser sign-in in OmniRoute; add it with a token or key")
}

export async function signIn(base: string, provider: string): Promise<Gateway.SignIn> {
  for (const [id, attempt] of attempts) {
    if (attempt.provider !== provider && attempt.expires > Date.now()) continue
    attempt.close?.()
    attempts.delete(id)
  }
  const name = await nameOf(provider)
  const started = await begin(base, provider)
  const attempt = randomUUID()
  attempts.set(attempt, { provider, base, expires: Date.now() + ATTEMPT_MS, finish: started.finish, close: started.close })
  return { ok: true, message: `Sign in to ${name} in the browser`, attempt, url: started.url, mode: started.mode, ...(started.code ? { code: started.code } : {}) }
}

const nameOf = async (provider: string) => {
  const install = await installed()
  return (install ? await GatewayProviders.all(install.root) : []).find((item) => item.id === provider)?.name ?? provider
}

export async function finish(id: string, code?: string): Promise<Gateway.SignInState & { readonly provider?: string }> {
  const attempt = attempts.get(id)
  if (!attempt) return { status: "failed", message: "This sign-in is over; start again" }
  const state: Gateway.SignInState =
    attempt.expires < Date.now() ? { status: "failed", message: "The sign-in took longer than five minutes; start again" } : await attempt.finish(code)
  if (state.status === "pending") return state
  attempt.close?.()
  attempts.delete(id)
  return { ...state, provider: attempt.provider }
}

/** Adds an account by its key, session cookie or token, or a server by its address. */
export async function addKey(base: string, input: { readonly provider: string; readonly key?: string; readonly name?: string; readonly url?: string }): Promise<Gateway.Result> {
  const name = input.name || (await nameOf(input.provider))
  const token = await call(base, `/api/oauth/${encodeURIComponent(input.provider)}/import-token`, { method: "POST", body: { token: input.key ?? "" } }).catch(() => undefined)
  if (token?.success || token?.connection) return { ok: true, message: `Connected ${name}` }
  const created = await call(base, "/api/providers", {
    method: "POST",
    body: {
      provider: input.provider,
      name,
      ...(input.key ? { apiKey: input.key } : { allowNoCredential: true }),
      ...(input.url ? { providerSpecificData: { baseUrl: input.url } } : {}),
    },
  })
  const id = created.connection?.id
  if (!id) return { ok: false, message: "OmniRoute did not save the account" }
  const tested = await act(base, String(id), "test")
  if (tested.ok) return { ok: true, message: `Connected ${name}` }
  await act(base, String(id), "remove")
  return { ok: false, message: `${name} did not accept that (${tested.message}); nothing was saved` }
}

/** Codex keeps its sign-in in this file and documents copying it to another machine. No other app's login is read. */
export async function importCodex(base: string): Promise<Gateway.Result> {
  const text = await fs.readFile(codexLogin(), "utf8").catch(() => undefined)
  if (!text) return { ok: false, message: "No Codex login was found on this computer" }
  const result = await call(base, "/api/providers/codex-auth/import", { method: "POST", body: { source: { kind: "text", text } } })
  return { ok: true, message: `${result.created === false ? "Updated" : "Imported"} the Codex login${result.connection?.email ? ` of ${result.connection.email}` : ""}` }
}

export async function act(base: string, id: string, action: "test" | "enable" | "disable" | "remove"): Promise<Gateway.Result> {
  const route = `/api/providers/${encodeURIComponent(id)}`
  if (action === "test") {
    const result = await call(base, `${route}/test`, { method: "POST", body: {}, timeout: 60_000 })
    return result.valid || result.success ? { ok: true, message: "The account works" } : { ok: false, message: redact(String(result.error?.message ?? result.error ?? "The account did not answer")) }
  }
  if (action === "remove") {
    await call(base, route, { method: "DELETE" })
    return { ok: true, message: "Removed the account and its stored sign-in from OmniRoute" }
  }
  await call(base, route, { method: "PUT", body: { isActive: action === "enable" } })
  return { ok: true, message: action === "enable" ? "The account is in use again" : "The account is paused" }
}

const number = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0)
const row = (raw: Json, name: unknown): Gateway.UsageRow => ({
  name: String(name ?? "unknown"),
  requests: number(raw.requests ?? raw.totalRequests),
  tokens: number(raw.totalTokens),
  cost: number(raw.cost ?? raw.totalCost),
  ...(raw.avgLatencyMs === undefined ? {} : { latencyMs: number(raw.avgLatencyMs) }),
  ...(raw.successRatePct === undefined ? {} : { successPct: number(raw.successRatePct) }),
})

export async function usage(base: string, days: 1 | 7 | 30): Promise<Gateway.Usage> {
  const [data, list] = await Promise.all([call(base, `/api/usage/analytics?range=${days}d`, { timeout: 40_000 }), accounts(base)])
  const quotas = await Promise.all(
    list
      .filter((item) => item.active && item.method === "sign-in")
      .map((item) => call(base, `/api/usage/${encodeURIComponent(item.id)}`, { timeout: 12_000 }).then((body) => quotaRows(item, body), () => [])),
  )
  return {
    days,
    total: row(data.summary ?? {}, "Total"),
    fallbacks: number(data.summary?.fallbackCount),
    providers: (data.byProvider ?? []).map((item: Json) => row(item, item.provider)),
    accounts: (data.byAccount ?? []).map((item: Json) => row(item, item.account)),
    models: (data.byModel ?? []).slice(0, 20).map((item: Json) => row(item, item.model)),
    quotas: quotas.flat(),
  }
}

export function quotaRows(owner: Pick<Gateway.Account, "name" | "provider">, body: Json): Gateway.Quota[] {
  const windows: ReadonlyArray<readonly [string, Json]> = Array.isArray(body.quotaGroups)
    ? body.quotaGroups.flatMap((group: Json) => Object.entries<Json>(group.windows ?? {}).map(([name, value]) => [`${group.displayName ?? group.id} ${name}`, value] as const))
    : Object.entries<Json>(body.quotas ?? {})
  return windows.flatMap(([window, value]) => {
    const left = value?.remainingPercentage ?? (number(value?.total) > 0 && value?.used !== undefined ? 100 - (number(value.used) / number(value.total)) * 100 : undefined)
    if (left === undefined || left === null || value.unlimited) return []
    return [{ account: `${owner.name} (${owner.provider})`, window, remainingPct: Math.round(number(left)), ...(value.resetAt ? { resetAt: String(value.resetAt) } : {}) }]
  })
}
