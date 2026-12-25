import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopCdp } from "@opencode/core/orchestration/laptop/cdp"
import { LaptopDemo } from "@opencode/core/orchestration/laptop/demo"
import { LaptopMacro } from "@opencode/core/orchestration/laptop/macro"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { FSUtil } from "@opencode/util/fs-util"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Effect, Layer, Ref, Schedule, Duration } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

const it = testEffect(Layer.empty)
const withFs = testEffect(AppNodeBuilder.build(LayerNode.group([FSUtil.node])))
const chrome = LaptopCdp.executable()

const ev = (kind: LaptopDemo.Event["kind"], role: string, name: string, rest: Partial<LaptopDemo.Event> = {}): LaptopDemo.Event => ({
  source: "browser",
  kind,
  role,
  name,
  ...rest,
})

describe("Phase 7.8: turning a demonstration into a skill (#18)", () => {
  it.live("only the final value of an edited field is kept, and a click before typing is one action", () =>
    Effect.sync(() => {
      const events = [
        ev("click", "textbox", "Invoice number"),
        ev("fill", "textbox", "Invoice number", { value: "IN" }),
        ev("fill", "textbox", "Invoice number", { value: "INV-1" }),
        ev("click", "button", "Save"),
        ev("click", "button", "Save"),
      ]
      expect(LaptopDemo.coalesce(events)).toEqual([
        ev("fill", "textbox", "Invoice number", { value: "INV-1" }),
        ev("click", "button", "Save"),
      ])
    }),
  )

  it.live("typed values become parameters with their demonstrated defaults; passwords become secrets with none", () =>
    Effect.sync(() => {
      const skill = LaptopDemo.toSkill("weekly-report", [
        ev("fill", "textbox", "Email", { value: "ada@example.com" }),
        ev("fill", "textbox", "Password", { value: "", secret: true }),
        ev("click", "button", "Sign in"),
        ev("fill", "textbox", "Search", { value: "invoices" }),
        ev("fill", "textbox", "Search", { value: "receipts" }),
        ev("press", "", "", { key: "Enter" }),
        { source: "desktop", kind: "text", role: "text", name: "Notes", app: "Kate", value: "draft" },
        { source: "desktop", kind: "toggle", role: "check box", name: "Dark mode", app: "Settings" },
      ])
      expect(skill.parameters).toEqual({ email: "ada@example.com", search: "receipts", notes: "draft" })
      expect(skill.secrets).toEqual(["password"])
      expect(skill.macro.steps.map((step) => step.tool)).toEqual([
        "laptop_browser",
        "laptop_browser",
        "laptop_browser",
        "laptop_browser",
        "laptop_browser",
        "laptop_desktop",
        "laptop_desktop",
      ])
      expect(skill.macro.steps[0]?.input).toEqual({ action: "fill", role: "textbox", name: "Email", text: "{{email}}" })
      expect(skill.macro.steps[1]?.input).toEqual({ action: "fill", role: "textbox", name: "Password", text: "{{password}}" })
      expect(skill.macro.steps[4]?.input).toEqual({ action: "press", text: "Enter" })
      expect(skill.macro.steps[5]?.input).toEqual({ action: "text", role: "text", name: "Notes", app: "Kate", text: "{{notes}}" })
      expect(skill.macro.steps[6]?.input).toEqual({ action: "act", role: "check box", name: "Dark mode", app: "Settings" })
      expect(JSON.stringify(skill.macro)).not.toContain("hunter2")
    }),
  )

  it.live("two fields with the same name get distinct parameters", () =>
    Effect.sync(() => {
      const skill = LaptopDemo.toSkill("two", [ev("fill", "textbox", "Amount", { value: "10" }), ev("click", "button", "Add"), ev("fill", "textbox", "Amount", { value: "20" })])
      expect(Object.keys(skill.parameters)).toEqual(["amount", "amount_2"])
    }),
  )

  it.live("placeholders are filled from defaults and overrides, and a missing one stops the replay before any step", () =>
    Effect.gen(function* () {
      const macro: LaptopMacro.Macro = {
        name: "m",
        steps: [{ tool: "t", input: { text: "{{who}} owes {{amount}}", nested: ["{{who}}"] } }],
        params: { who: "Ada" },
        secrets: ["amount"],
      }
      expect(LaptopMacro.missing(macro)).toEqual(["amount"])
      expect(LaptopMacro.missing(macro, { amount: "5" })).toEqual([])
      const seen: unknown[] = []
      const executors = { t: (input: unknown) => Effect.sync(() => seen.push(input)) }
      const refused = yield* LaptopMacro.replay(macro, executors).pipe(Effect.flip)
      expect(refused.message).toContain("Missing value for {{amount}}")
      expect(seen).toEqual([])
      yield* LaptopMacro.replay(macro, executors, { who: "Dev", amount: "5" })
      expect(seen).toEqual([{ text: "Dev owes 5", nested: ["Dev"] }])
    }),
  )

  it.live("the desktop stream parses events line by line and drops garbage", () =>
    Effect.sync(() => {
      expect(LaptopDemo.parseLine('{"source":"desktop","kind":"toggle","role":"check box","name":"Dark mode","app":"Settings"}')?.name).toBe("Dark mode")
      expect(LaptopDemo.parseLine("Traceback (most recent call last):")).toBeUndefined()
      expect(LaptopDemo.parseLine('{"source":"desktop","kind":"explode","role":"","name":""}')).toBeUndefined()
    }),
  )

  it.live("the desktop recorder forwards what the accessibility bus reports", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = path.join(dir.path, "bin")
      yield* Effect.promise(async () => {
        await fs.mkdir(bin)
        await fs.writeFile(
          path.join(bin, "python3"),
          `#!/bin/sh\nprintf '%s\\n' '{"source":"desktop","kind":"text","role":"text","name":"Notes","app":"Kate","value":"hi"}' 'noise' '{"source":"desktop","kind":"click","role":"push button","name":"Save","app":"Kate"}'\nexec /usr/bin/sleep 30\n`,
          { mode: 0o755 },
        )
      })
      const seen = yield* Ref.make<ReadonlyArray<LaptopDemo.Event>>([])
      yield* withEnv({ PATH: bin }, () =>
        Effect.gen(function* () {
          yield* LaptopDemo.watchDesktop((event) => Effect.runSync(Ref.update(seen, (list) => [...list, event])))
          yield* Ref.get(seen).pipe(
            Effect.flatMap((list) => (list.length === 2 ? Effect.void : Effect.fail("not yet"))),
            Effect.retry({ schedule: Schedule.spaced(Duration.millis(20)), times: 100 }),
            Effect.orDie,
          )
          expect((yield* Ref.get(seen)).map((event) => event.name)).toEqual(["Notes", "Save"])
        }),
      )
    }).pipe(Effect.scoped),
  )
})

const SOURCE_PAGE = `data:text/html,${encodeURIComponent(`<!doctype html><title>start</title>
<label for="inv">Invoice number</label><input id="inv" type="text">
<label for="amt">Amount</label><input id="amt" type="text">
<label><input type="checkbox" id="paid"> Mark as paid</label>
<button id="go" type="button" onclick="document.title = 'saved:' + document.getElementById('inv').value + ':' + document.getElementById('amt').value + ':' + document.getElementById('paid').checked">Save invoice</button>`)}`

describe.skipIf(chrome === undefined)("Phase 7.8: watch me once in a real browser (#18)", () => {
  it.live("a demonstration is recorded from real page events and replays with new values and no model", () =>
    Effect.gen(function* () {
      const browser = yield* LaptopCdp.launch()
      yield* browser.navigate(SOURCE_PAGE)
      yield* LaptopDemo.pollBrowser((expression) => browser.evaluate(expression))
      // The person works the form. Driving the page through the same DOM events a hand would raise.
      const elements = yield* browser.snapshot()
      yield* browser.fill(LaptopCdp.find(elements, "textbox", "Invoice number")!.ref, "INV-100")
      yield* browser.fill(LaptopCdp.find(elements, "textbox", "Amount")!.ref, "250")
      yield* browser.click(LaptopCdp.find(elements, "button", "Save invoice")!.ref)
      const recorded = yield* LaptopDemo.pollBrowser((expression) => browser.evaluate(expression))
      expect(recorded.map((event) => `${event.kind}:${event.role}:${event.name}`)).toEqual([
        "fill:textbox:Invoice number",
        "fill:textbox:Amount",
        "click:button:Save invoice",
      ])
      expect(yield* browser.evaluate("document.title")).toBe("saved:INV-100:250:false")

      // The skill, replayed on a fresh page with different values.
      const skill = LaptopDemo.toSkill("add-invoice", recorded)
      expect(skill.parameters).toEqual({ invoice_number: "INV-100", amount: "250" })
      yield* browser.navigate(SOURCE_PAGE)
      const executors = {
        laptop_browser: (input: unknown) =>
          Effect.gen(function* () {
            const step = input as { action: string; role: string; name: string; text?: string }
            const target = LaptopCdp.find(yield* browser.snapshot(), step.role, step.name)
            if (!target) return yield* Effect.fail({ message: `no ${step.role} ${step.name}` })
            return step.action === "fill" ? yield* browser.fill(target.ref, step.text ?? "") : yield* browser.click(target.ref)
          }),
      }
      yield* LaptopMacro.replay(skill.macro, executors, { invoice_number: "INV-777", amount: "9.50" })
      expect(yield* browser.evaluate("document.title")).toBe("saved:INV-777:9.50:false")
    }),
  )

  it.live("a password typed in a demonstration is never read", () =>
    Effect.gen(function* () {
      const browser = yield* LaptopCdp.launch()
      yield* browser.navigate(`data:text/html,${encodeURIComponent(`<label for="p">Password</label><input id="p" type="password">`)}`)
      yield* LaptopDemo.pollBrowser((expression) => browser.evaluate(expression))
      const field = LaptopCdp.find(yield* browser.snapshot(), "textbox", "Password")
      expect(field).toBeDefined()
      yield* browser.fill(field!.ref, "hunter2-correct-horse")
      const recorded = yield* LaptopDemo.pollBrowser((expression) => browser.evaluate(expression))
      expect(recorded).toHaveLength(1)
      expect(recorded[0]).toMatchObject({ kind: "fill", secret: true, value: "" })
      expect(JSON.stringify(recorded)).not.toContain("hunter2")
    }),
  )
})

describe("Phase 7.8: the demo tool", () => {
  withFs.live("records the desktop, refuses to save while recording, and saves a skill the macro tool can list", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      const bin = path.join(home.path, "bin")
      yield* Effect.promise(async () => {
        await fs.mkdir(bin)
        await fs.writeFile(
          path.join(bin, "python3"),
          `#!/bin/sh\nprintf '%s\\n' '{"source":"desktop","kind":"text","role":"text","name":"Notes","app":"Kate","value":"weekly plan"}'\nexec /usr/bin/sleep 30\n`,
          { mode: 0o755 },
        )
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? h.permissions.reply({ requestID: (event.data as { id: never }).id, reply: "once" }).pipe(Effect.ignore)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      const call = (id: string, name: string, input: unknown) =>
        withEnv({ PATH: bin, OPENCODE_HARNESS_HOME: home.path }, () =>
          executeTool(h.tools, {
            sessionID: h.caller.id,
            agent: LaptopPlugin.AGENT,
            messageID: SessionMessage.ID.make(`msg_${id}`),
            call: { type: "tool-call", id, name, input },
          }),
        )
      expect(JSON.stringify(yield* call("start", "laptop_demo", { action: "start" }))).toContain("recording (desktop and browser)")
      yield* Effect.gen(function* () {
        const status = JSON.stringify(yield* call("status", "laptop_demo", { action: "status" }))
        return status.includes("weekly plan") ? undefined : yield* Effect.fail("not yet")
      }).pipe(Effect.retry({ schedule: Schedule.spaced(Duration.millis(30)), times: 100 }), Effect.orDie)
      expect((yield* call("early", "laptop_demo", { action: "save", name: "plan" })).status).toBe("error")
      expect(JSON.stringify(yield* call("stop", "laptop_demo", { action: "stop" }))).toContain("text text")
      const saved = yield* call("save", "laptop_demo", { action: "save", name: "plan" })
      expect(JSON.stringify(saved)).toContain('notes\\":\\"weekly plan')
      const listed = yield* call("list", "laptop_macro", { action: "list" })
      expect(JSON.stringify(listed)).toContain("plan")
      const file = yield* Effect.promise(() => fs.readFile(path.join(home.path, "macros", "plan.json"), "utf8"))
      expect(file).toContain("{{notes}}")
    }),
  )
})
