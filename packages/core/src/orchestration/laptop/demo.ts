export * as LaptopDemo from "./demo.js"

import { spawn } from "child_process"
import { Effect, Option, Schema } from "effect"
import { LaptopMacro } from "./macro.js"
import { LaptopVision } from "./vision.js"

/**
 * "Watch me once" (`H4`, feature #18). The person records a task by doing it: clicks, typed text and Enter in the browser,
 * and focus, toggle and text changes in desktop apps (read from the accessibility bus). The recording becomes a skill: the
 * same actions by role and name, with every typed value turned into a `{{parameter}}` so the skill generalises to new inputs.
 * Passwords are never captured; their parameter must be supplied at replay.
 */

export const Event = Schema.Struct({
  source: Schema.Literals(["browser", "desktop"]),
  kind: Schema.Literals(["click", "fill", "press", "text", "toggle"]),
  role: Schema.String,
  name: Schema.String,
  app: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.String),
  key: Schema.optionalKey(Schema.String),
  /** The field held a password; its value was never read. */
  secret: Schema.optionalKey(Schema.Boolean),
})
export type Event = typeof Event.Type

const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(Event))
const decodeEvents = Schema.decodeUnknownOption(Schema.Array(Event))

// ---- browser ---------------------------------------------------------------------------------------------------------

/** Idempotent: installs listeners once per document and returns (and clears) what was recorded since the last call. */
export const BROWSER_RECORDER = `(() => {
  if (!window.__opencodeDemo) {
    const log = (window.__opencodeDemo = [])
    const role = (el) => el.getAttribute("role") || ({ A: "link", BUTTON: "button", SELECT: "combobox", TEXTAREA: "textbox" })[el.tagName] ||
      (el.tagName === "INPUT" ? ({ checkbox: "checkbox", radio: "radio", submit: "button", button: "button" })[el.type] || "textbox" : "generic")
    const name = (el) => el.getAttribute("aria-label") || (el.labels && el.labels[0] && el.labels[0].innerText.trim()) ||
      el.getAttribute("placeholder") || el.getAttribute("title") ||
      (el.tagName === "INPUT" && ["submit", "button"].includes(el.type) ? el.value : "") ||
      (el.innerText || "").trim().slice(0, 80) || el.getAttribute("name") || ""
    const typing = (el) => el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !["checkbox", "radio", "submit", "button"].includes(el.type))
    document.addEventListener("click", (e) => {
      const el = e.target.closest("a,button,input,select,textarea,[role]") || e.target
      if (typing(el)) return
      log.push({ source: "browser", kind: "click", role: role(el), name: name(el) })
    }, true)
    document.addEventListener("change", (e) => {
      const el = e.target
      if (el.tagName === "INPUT" && ["checkbox", "radio"].includes(el.type)) return
      const secret = el.type === "password"
      log.push({ source: "browser", kind: "fill", role: role(el), name: name(el), value: secret ? "" : String(el.value), secret })
    }, true)
    document.addEventListener("keydown", (e) => {
      if (["Enter", "Tab", "Escape"].includes(e.key)) log.push({ source: "browser", kind: "press", role: "", name: "", key: e.key })
    }, true)
  }
  return window.__opencodeDemo.splice(0)
})()`

/** Reads what the person did in the page since the last poll. Navigation clears the page's listeners; polling reinstalls them. */
export const pollBrowser = (evaluate: (expression: string) => Effect.Effect<unknown, { readonly message: string }>) =>
  evaluate(BROWSER_RECORDER).pipe(
    Effect.map((value) => Option.getOrElse(decodeEvents(value), () => [] as ReadonlyArray<Event>)),
    Effect.orElseSucceed(() => [] as ReadonlyArray<Event>),
  )

// ---- desktop ---------------------------------------------------------------------------------------------------------

/** Streams semantic changes from the accessibility bus as JSON lines: toggles, presses and the final text of edited fields. */
export const DESKTOP_RECORDER = `
import sys, json, gi
gi.require_version("Atspi", "2.0")
from gi.repository import Atspi
def emit(kind, source, **extra):
    try:
        app = source.get_application().get_name() or ""
        item = {"source": "desktop", "kind": kind, "role": source.get_role_name() or "", "name": source.get_name() or "", "app": app}
        item.update(extra)
        print(json.dumps(item), flush=True)
    except Exception:
        pass
def on_event(event):
    kind = event.type
    source = event.source
    if kind.startswith("object:state-changed:checked") or kind.startswith("object:state-changed:pressed"):
        if event.detail1 == 1:
            emit("toggle" if "checked" in kind else "click", source)
    elif kind.startswith("object:text-changed"):
        role = source.get_role_name() or ""
        secret = "password" in role
        try:
            text = "" if secret else (Atspi.Text.get_text(source, 0, -1) or "")
        except Exception:
            return
        emit("text", source, value=text, secret=secret)
listener = Atspi.EventListener.new(on_event)
for name in ("object:state-changed:checked", "object:state-changed:pressed", "object:text-changed:insert", "object:text-changed:delete"):
    listener.register(name)
Atspi.event_main()
`

/** Parses one line of the desktop recorder; anything that is not a valid event is dropped. */
export const parseLine = (line: string) => Option.getOrUndefined(decodeEvent(line.trim()))

/** Starts the desktop recorder; `onEvent` receives each event; the process dies with the scope. */
export const watchDesktop = (onEvent: (event: Event) => void) =>
  Effect.gen(function* () {
    if (!LaptopVision.which("python3")) return yield* new LaptopVision.VisionError({ message: "python3 is not installed" })
    return yield* Effect.acquireRelease(
      Effect.sync(() => {
        const child = spawn("python3", ["-c", DESKTOP_RECORDER], { stdio: ["ignore", "pipe", "ignore"], env: LaptopVision.mergedEnv({}) })
        const buffer = { text: "" }
        child.stdout?.on("data", (chunk: Buffer) => {
          buffer.text += chunk.toString("utf8")
          const lines = buffer.text.split("\n")
          buffer.text = lines.pop() ?? ""
          lines.map(parseLine).forEach((event) => event && onEvent(event))
        })
        child.on("error", () => {})
        return child
      }),
      (child) => Effect.sync(() => child.kill("SIGTERM")),
    )
  })

// ---- from events to a skill ------------------------------------------------------------------------------------------

/** Folds raw events into the actions a person meant: only the last value of an edited field, no duplicate clicks. */
export const coalesce = (events: ReadonlyArray<Event>): ReadonlyArray<Event> =>
  events.reduce<ReadonlyArray<Event>>((kept, event) => {
    const last = kept.at(-1)
    const editing = event.kind === "fill" || event.kind === "text"
    if (last && editing && last.kind === event.kind && last.role === event.role && last.name === event.name && last.app === event.app)
      return [...kept.slice(0, -1), event]
    if (last && last.kind === "click" && event.kind === "click" && last.role === event.role && last.name === event.name && last.app === event.app)
      return kept
    // Typing into a field and clicking it first is one action.
    if (last && last.kind === "click" && editing && last.role === event.role && last.name === event.name) return [...kept.slice(0, -1), event]
    return [...kept, event]
  }, [])

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 32) || "field"

export interface Skill {
  readonly macro: LaptopMacro.Macro
  /** Typed values that became parameters, with the default each had in the demonstration (empty for secrets). */
  readonly parameters: Readonly<Record<string, string>>
  readonly secrets: ReadonlyArray<string>
}

/** Turns a demonstration into a macro whose typed values are `{{parameters}}`. A repeated field name gets a numeric suffix. */
export const toSkill = (name: string, events: ReadonlyArray<Event>): Skill => {
  const steps = coalesce(events)
  const used = new Map<string, number>()
  const parameters: Record<string, string> = {}
  const secrets: string[] = []
  const macroSteps = steps.flatMap((event): ReadonlyArray<LaptopMacro.Step> => {
    const tool = event.source === "browser" ? "laptop_browser" : "laptop_desktop"
    const target = { role: event.role, name: event.name, ...(event.app ? { app: event.app } : {}) }
    if (event.kind === "fill" || event.kind === "text") {
      const base = slug(event.name || event.role)
      const count = (used.get(base) ?? 0) + 1
      used.set(base, count)
      const param = count === 1 ? base : `${base}_${count}`
      if (event.secret) secrets.push(param)
      else parameters[param] = event.value ?? ""
      return [{ tool, input: { action: event.source === "browser" ? "fill" : "text", ...target, text: `{{${param}}}` } }]
    }
    if (event.kind === "press") return [{ tool, input: { action: "press", text: event.key ?? "Enter" } }]
    return [{ tool, input: { action: event.source === "browser" ? "click" : "act", ...target } }]
  })
  return {
    macro: { name, steps: macroSteps, params: parameters, ...(secrets.length > 0 ? { secrets } : {}) },
    parameters,
    secrets,
  }
}
