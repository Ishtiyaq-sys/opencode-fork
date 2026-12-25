export * as LaptopCdp from "./cdp.js"

import { spawn } from "child_process"
import { existsSync } from "fs"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { Effect, Fiber, Schema, type Scope } from "effect"
import { LaptopVision } from "./vision.js"

export class CdpError extends Schema.TaggedError<CdpError>()("LaptopCdp.Error", { message: Schema.String }) {}

/** One accessible element of a page: acted on by its reference, found by role and name (`H4.2`). */
export interface Element {
  readonly ref: string
  readonly role: string
  readonly name: string
  readonly value?: string
}

export interface Browser {
  readonly navigate: (url: string) => Effect.Effect<void, CdpError>
  readonly snapshot: () => Effect.Effect<ReadonlyArray<Element>, CdpError>
  readonly click: (ref: string) => Effect.Effect<void, CdpError>
  readonly fill: (ref: string, text: string) => Effect.Effect<void, CdpError>
  readonly press: (key: string) => Effect.Effect<void, CdpError>
  /** Reads a value back from the page; tests and checks use it, actions never do. */
  readonly evaluate: (expression: string) => Effect.Effect<unknown, CdpError>
  /** Runs `source` in every document before its own scripts, from the next navigation on. */
  readonly preload: (source: string) => Effect.Effect<void, CdpError>
}

const CANDIDATES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave", "brave-browser"]
const SKIPPED_ROLES = new Set([
  "none",
  "generic",
  "InlineTextBox",
  "StaticText",
  "LineBreak",
  "RootWebArea",
  "paragraph",
])

/** The Chrome-family executable to drive: `OPENCODE_LAPTOP_CHROME`, else the first one on PATH. */
export const executable = () =>
  process.env.OPENCODE_LAPTOP_CHROME ??
  CANDIDATES.flatMap((name) =>
    (process.env.PATH ?? "")
      .split(path.delimiter)
      .map((dir) => path.join(dir, name))
      .filter((file) => existsSync(file)),
  )[0]

export interface LaunchOptions {
  readonly executable?: string
  /** Extra browser switches, such as software WebGL for a page check. */
  readonly args?: ReadonlyArray<string>
  /** Per-workspace persistent `--user-data-dir`; when provided, the profile survives browser close (`A7`). */
  readonly profileDir?: string
  /** Optional explicit source profile to copy; refused unless `accessProfile === "full"` (`A7`). */
  readonly copyProfileFrom?: string
  readonly accessProfile?: "workspace" | "home-ro" | "full"
  /** Set false to show the browser window inside a nested desktop for login handoff (`A7`/`H3`). Defaults to true. */
  readonly headless?: boolean
  /** Every request goes through this proxy, the ones to this computer too. */
  readonly proxy?: string
  /** Environment overrides (e.g. nested workspace `WAYLAND_DISPLAY`, `DBUS_SESSION_BUS_ADDRESS`). */
  readonly env?: Readonly<Record<string, string | undefined>>
}

const copyScopedProfile = (sourceDir: string, targetDir: string) =>
  Effect.tryPromise({
    try: async () => {
      await fs.mkdir(targetDir, { recursive: true })
      const allow = ["Default/Preferences", "Default/Bookmarks", "Local State"]
      for (const rel of allow) {
        const src = path.join(sourceDir, rel)
        if (!existsSync(src)) continue
        const dst = path.join(targetDir, rel)
        await fs.mkdir(path.dirname(dst), { recursive: true })
        await fs.copyFile(src, dst)
      }
    },
    catch: (error) => new CdpError({ message: `Failed to copy profile from ${sourceDir}: ${String(error)}` }),
  })

/**
 * Starts Chrome with an isolated per-workspace profile (`H4.5.4`, `A7`) and `--force-renderer-accessibility` (`C3`),
 * connecting to its first page on a free debugging port. Throwaway profiles are deleted on close; explicit
 * `profileDir` profiles persist across runs so logins survive.
 */
export const launch = (options?: LaunchOptions): Effect.Effect<Browser, CdpError, Scope.Scope> =>
  Effect.gen(function* () {
    const binary = options?.executable ?? executable()
    if (!binary) return yield* new CdpError({ message: "No Chrome-family browser found; set OPENCODE_LAPTOP_CHROME" })
    if (options?.copyProfileFrom && options.accessProfile !== "full") {
      return yield* new CdpError({
        message: "Copying a real browser profile exposes cookies and tokens; allowed only under accessProfile: \"full\"",
      })
    }
    const persistent = options?.profileDir !== undefined
    const profile = persistent
      ? yield* Effect.promise(async () => {
          await fs.mkdir(options.profileDir!, { recursive: true })
          return options.profileDir!
        })
      : yield* Effect.promise(() => fs.mkdtemp(path.join(os.tmpdir(), "opencode-laptop-")))
    if (options?.copyProfileFrom) yield* copyScopedProfile(options.copyProfileFrom, profile)
    // The agent marker lets the emergency stop (`G11`) end this browser from outside the server.
    // Chrome keeps a socket under TMPDIR, and a socket path has room for 108 bytes: a deep folder (an evolution candidate's) stops it.
    const deep = process.platform !== "win32" && os.tmpdir().length > 50
    const env = LaptopVision.mergedEnv({ ...(deep ? { TMPDIR: "/tmp" } : {}), ...options?.env })
    const child = yield* Effect.acquireRelease(
      Effect.sync(() =>
        spawn(
          binary,
          [
            ...(options?.headless === false ? [] : ["--headless=new"]),
            "--remote-debugging-port=0",
            `--user-data-dir=${profile}`,
            "--force-renderer-accessibility",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-gpu",
            ...(options?.proxy ? [`--proxy-server=${options.proxy}`, "--proxy-bypass-list=<-loopback>", "--disable-background-networking", "--disable-component-update", "--disable-sync"] : []),
            ...(options?.args ?? []),
            "about:blank",
          ],
          { stdio: ["ignore", "ignore", "pipe"], env },
        ),
      ),
      (proc) =>
        Effect.promise(async () => {
          proc.kill("SIGKILL")
          proc.stderr?.destroy()
          if (!persistent) await fs.rm(profile, { recursive: true, force: true }).catch(() => undefined)
        }),
    )
    const browserURL = yield* Effect.tryPromise({
      try: () =>
        new Promise<string>((resolve, reject) => {
          const buffer: string[] = []
          child.stderr?.on("data", (chunk: Buffer) => {
            buffer.push(chunk.toString("utf8"))
            const match = buffer.join("").match(/DevTools listening on (ws:\/\/\S+)/)
            if (match?.[1]) resolve(match[1])
          })
          child.on("exit", (code) => reject(new Error(`browser exited ${code}: ${buffer.join("").slice(-500)}`)))
        }),
      catch: (error) => new CdpError({ message: String(error) }),
    })
    return yield* attach(browserURL)
  })

/** Connects to a running browser's DevTools endpoint (`ws://…/devtools/browser/…`) and drives its first page. */
export const attach = (browserURL: string): Effect.Effect<Browser, CdpError, Scope.Scope> =>
  Effect.gen(function* () {
    const http = browserURL.replace(/^ws/, "http").replace(/\/devtools\/browser\/.*$/, "")
    const targets = yield* Effect.tryPromise({
      try: async () =>
        (await (await fetch(`${http}/json/list`)).json()) as ReadonlyArray<{
          type: string
          webSocketDebuggerUrl: string
        }>,
      catch: (error) => new CdpError({ message: `Cannot list browser targets: ${String(error)}` }),
    })
    const page = targets.find((target) => target.type === "page")
    if (!page) return yield* new CdpError({ message: "The browser has no page to drive" })
    const connection = yield* Effect.acquireRelease(connect(page.webSocketDebuggerUrl), (open) =>
      Effect.sync(() => open.close()),
    )
    yield* connection.send("Page.enable")
    yield* connection.send("DOM.enable")
    yield* connection.send("Accessibility.enable")
    return browser(connection)
  })

interface Connection {
  readonly send: (method: string, params?: Record<string, unknown>) => Effect.Effect<Record<string, unknown>, CdpError>
  readonly once: (event: string) => Effect.Effect<void>
  readonly close: () => void
}

function connect(url: string): Effect.Effect<Connection, CdpError> {
  return Effect.tryPromise({
    try: () =>
      new Promise<Connection>((resolve, reject) => {
        const socket = new WebSocket(url)
        const counter = { next: 1 }
        const pending = new Map<
          number,
          { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }
        >()
        const waiters = new Map<string, Array<() => void>>()
        socket.addEventListener("message", (event) => {
          const message = JSON.parse(String(event.data)) as {
            id?: number
            method?: string
            result?: Record<string, unknown>
            error?: { message: string }
          }
          if (message.id !== undefined) {
            const entry = pending.get(message.id)
            pending.delete(message.id)
            if (message.error) entry?.reject(new Error(message.error.message))
            else entry?.resolve(message.result ?? {})
            return
          }
          if (message.method) {
            const list = waiters.get(message.method) ?? []
            waiters.delete(message.method)
            list.forEach((notify) => notify())
          }
        })
        socket.addEventListener("error", () => reject(new Error(`Cannot connect to ${url}`)))
        socket.addEventListener("open", () =>
          resolve({
            send: (method, params) =>
              Effect.tryPromise({
                try: () =>
                  new Promise<Record<string, unknown>>((done, fail) => {
                    const id = counter.next++
                    pending.set(id, { resolve: done, reject: fail })
                    socket.send(JSON.stringify({ id, method, params: params ?? {} }))
                  }),
                catch: (error) => new CdpError({ message: `${method}: ${String(error)}` }),
              }),
            once: (event) =>
              Effect.promise(
                () =>
                  new Promise<void>((done) => {
                    waiters.set(event, [...(waiters.get(event) ?? []), done])
                  }),
              ),
            close: () => socket.close(),
          }),
        )
      }),
    catch: (error) => new CdpError({ message: String(error) }),
  })
}

function browser(connection: Connection): Browser {
  const resolve = (ref: string) =>
    Effect.gen(function* () {
      const backendNodeId = Number(ref.replace(/^ax-/, ""))
      if (!Number.isInteger(backendNodeId)) return yield* new CdpError({ message: `Unknown element reference ${ref}` })
      const resolved = yield* connection.send("DOM.resolveNode", { backendNodeId })
      const objectId = (resolved.object as { objectId?: string } | undefined)?.objectId
      if (!objectId) return yield* new CdpError({ message: `Element ${ref} is no longer on the page` })
      return objectId
    })
  const call = (ref: string, functionDeclaration: string, args: ReadonlyArray<unknown> = []) =>
    Effect.gen(function* () {
      const objectId = yield* resolve(ref)
      yield* connection.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration,
        arguments: args.map((value) => ({ value })),
        awaitPromise: true,
      })
    })
  return {
    navigate: (url) =>
      Effect.gen(function* () {
        const loaded = yield* Effect.forkChild(connection.once("Page.loadEventFired"), { startImmediately: true })
        yield* connection.send("Page.navigate", { url })
        yield* Fiber.join(loaded)
      }),
    snapshot: () =>
      connection.send("Accessibility.getFullAXTree").pipe(
        Effect.map((result) =>
          (
            (result.nodes ?? []) as ReadonlyArray<{
              ignored?: boolean
              role?: { value?: string }
              name?: { value?: string }
              value?: { value?: unknown }
              backendDOMNodeId?: number
            }>
          ).flatMap((node) => {
            const role = node.role?.value ?? ""
            if (node.ignored || node.backendDOMNodeId === undefined || SKIPPED_ROLES.has(role)) return []
            const value = node.value?.value
            return [
              {
                ref: `ax-${node.backendDOMNodeId}`,
                role,
                name: node.name?.value ?? "",
                ...(value === undefined || value === "" ? {} : { value: String(value) }),
              },
            ]
          }),
        ),
      ),
    click: (ref) => call(ref, "function () { this.scrollIntoView({ block: 'center' }); this.click() }"),
    fill: (ref, text) =>
      call(
        ref,
        "function (value) { this.focus(); this.value = value; this.dispatchEvent(new Event('input', { bubbles: true })); this.dispatchEvent(new Event('change', { bubbles: true })) }",
        [text],
      ),
    press: (key) =>
      Effect.gen(function* () {
        const text = key === "Enter" ? "\r" : key.length === 1 ? key : undefined
        yield* connection.send("Input.dispatchKeyEvent", { type: "keyDown", key, ...(text ? { text } : {}) })
        yield* connection.send("Input.dispatchKeyEvent", { type: "keyUp", key })
      }),
    preload: (source) => connection.send("Page.addScriptToEvaluateOnNewDocument", { source }).pipe(Effect.asVoid),
    evaluate: (expression) =>
      connection
        .send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
        .pipe(Effect.map((result) => (result.result as { value?: unknown } | undefined)?.value)),
  }
}

/** The element with this role whose accessible name matches, so callers act by name and never by position. */
export const find = (elements: ReadonlyArray<Element>, role: string, name: string | RegExp) =>
  elements.find(
    (element) => element.role === role && (typeof name === "string" ? element.name === name : name.test(element.name)),
  )
