import { describe, expect } from "bun:test"
import path from "path"
import { LaptopAtspi } from "@opencode/core/orchestration/laptop/atspi"
import { LaptopDaemon } from "@opencode/core/orchestration/laptop/daemon"
import { LaptopLadder } from "@opencode/core/orchestration/laptop/ladder"
import { LaptopMacro } from "@opencode/core/orchestration/laptop/macro"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"
import { ConfigFlag } from "@opencode/schema/config/flag"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { FSUtil } from "@opencode/util/fs-util"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Duration, Effect, Layer, Ref } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool, toolDefinitions } from "../lib/tool"

// Child processes, files and a real permission flow drive these tests, so they run on the live clock.
const it = testEffect(Layer.empty)
const withFs = testEffect(AppNodeBuilder.build(LayerNode.group([FSUtil.node])))

const fail = (message: string) => Effect.fail({ message })

describe("Phase 6: the control ladder (H4)", () => {
  it.live("vision runs only after the shell and the tree both fail", () =>
    Effect.gen(function* () {
      const ran = yield* Ref.make<ReadonlyArray<string>>([])
      const mark = (layer: string) => Ref.update(ran, (list) => [...list, layer])
      const outcome = yield* LaptopLadder.climb([
        { layer: "L1", run: mark("L1").pipe(Effect.andThen(fail("no CLI for this app"))) },
        { layer: "L2", run: mark("L2").pipe(Effect.andThen(fail("canvas has no accessibility tree"))) },
        { layer: "L3", run: mark("L3").pipe(Effect.as("clicked by vision")) },
      ])
      expect(outcome.layer).toBe("L3")
      expect(outcome.fallbacks.map((item) => item.layer)).toEqual(["L1", "L2"])
      expect(yield* Ref.get(ran)).toEqual(["L1", "L2", "L3"])
    }),
  )

  it.live("a task L1 can do never reaches L2 or L3 (zero vision tokens)", () =>
    Effect.gen(function* () {
      const ran = yield* Ref.make<ReadonlyArray<string>>([])
      const mark = (layer: string) => Ref.update(ran, (list) => [...list, layer])
      const outcome = yield* LaptopLadder.climb([
        { layer: "L1", run: mark("L1").pipe(Effect.as("done by shell")) },
        { layer: "L2", run: mark("L2").pipe(Effect.as("tree")) },
        { layer: "L3", run: mark("L3").pipe(Effect.as("vision")) },
      ])
      expect(outcome.layer).toBe("L1")
      expect(yield* Ref.get(ran)).toEqual(["L1"])
    }),
  )
})

describe("Phase 6: L3 vision and input", () => {
  it.live("OCR grounding finds a fixture label's box", () =>
    Effect.gen(function* () {
      if (!LaptopVision.which("tesseract") || !LaptopVision.which("convert")) return
      const dir = yield* tmpdirScoped()
      const image = path.join(dir.path, "screen.png")
      yield* LaptopVision.exec("convert", [
        "-size",
        "640x200",
        "xc:white",
        "-fill",
        "black",
        "-pointsize",
        "40",
        "-annotate",
        "+60+120",
        "Submit Order",
        image,
      ])
      const point = LaptopVision.ground(yield* LaptopVision.ocr(image), "Submit Order")
      expect(point).toBeDefined()
      expect(point!.centerX).toBeGreaterThan(60)
      expect(point!.centerX).toBeLessThan(500)
      expect(point!.centerY).toBeGreaterThan(60)
      expect(point!.centerY).toBeLessThan(140)
    }),
  )

  it.live("tesseract output parses into word boxes", () =>
    Effect.sync(() => {
      const tsv = [
        "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext",
        "5\t1\t1\t1\t1\t1\t10\t20\t50\t15\t96.5\tSave",
        "5\t1\t1\t1\t1\t2\t70\t20\t40\t15\t91.0\tAs",
        "4\t1\t1\t1\t1\t0\t10\t20\t100\t15\t-1\t",
      ].join("\n")
      const boxes = LaptopVision.parseTsv(tsv)
      expect(boxes.map((box) => box.text)).toEqual(["Save", "As"])
      expect(LaptopVision.ground(boxes, "save as")).toEqual({
        x: 10,
        y: 20,
        width: 100,
        height: 15,
        centerX: 60,
        centerY: 28,
      })
      expect(LaptopVision.ground(boxes, "Open")).toBeUndefined()
    }),
  )

  it.live("a Wayland session without an injector reports why input is unavailable", () =>
    Effect.sync(() => {
      const driver = LaptopVision.inputDriver({ XDG_SESSION_TYPE: "wayland", PATH: "/nonexistent" })
      expect(driver.kind).toBe("unavailable")
    }),
  )
})

describe("Phase 6: desktop accessibility tree (L2)", () => {
  it.live("nodes are found by role and name, never by position", () =>
    Effect.sync(() => {
      const tree: ReadonlyArray<LaptopAtspi.Node> = [
        {
          path: [3],
          role: "application",
          name: "Settings",
          children: [
            {
              path: [3, 0],
              role: "frame",
              name: "Settings",
              children: [
                { path: [3, 0, 2], role: "toggle button", name: "Dark mode" },
                { path: [3, 0, 5], role: "push button", name: "Apply" },
              ],
            },
          ],
        },
      ]
      expect(LaptopAtspi.find(tree, "push button", "Apply")?.path).toEqual([3, 0, 5])
      expect(LaptopAtspi.find(tree, "push button", "Cancel")).toBeUndefined()
    }),
  )
})

describe("Phase 6: macro compiler and skills (H4.4)", () => {
  withFs.live("a recorded trace compiles to actions only and replays with zero model calls", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      yield* withEnv({ OPENCODE_HARNESS_HOME: dir.path }, () =>
        Effect.gen(function* () {
          const macro = LaptopMacro.compile("daily-report", [
            { tool: "laptop_browser", input: { action: "snapshot" }, ok: true },
            { tool: "shell", input: { command: "mkdir -p reports" }, ok: true },
            { tool: "laptop_browser", input: { action: "click", role: "button", name: "Export" }, ok: true },
            { tool: "shell", input: { command: "false" }, ok: false },
            { tool: "laptop_screen", input: {}, ok: true },
          ])
          expect(macro.steps.map((step) => step.tool)).toEqual(["shell", "laptop_browser"])

          yield* LaptopMacro.save(macro)
          expect(yield* LaptopMacro.list()).toEqual(["daily-report"])
          const loaded = yield* LaptopMacro.load("daily-report")
          const calls = yield* Ref.make<ReadonlyArray<string>>([])
          const results = yield* LaptopMacro.replay(loaded!, {
            shell: (input) => Ref.update(calls, (list) => [...list, `shell ${(input as { command: string }).command}`]),
            laptop_browser: (input) =>
              Ref.update(calls, (list) => [...list, `browser ${(input as { name: string }).name}`]),
          })
          expect(results.length).toBe(2)
          expect(yield* Ref.get(calls)).toEqual(["shell mkdir -p reports", "browser Export"])
        }),
      )
    }),
  )
})

describe("Phase 6: daemon and personal memory (H4.5)", () => {
  it.live("a quiet check never wakes the model and a check with output does", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR)
      const daemon = yield* LaptopDaemon.make(h.sessions)
      yield* daemon.start(h.caller.id, [
        { id: "inbox", every: Duration.hours(1), check: "inbox", prompt: "Handle the new inbox items" },
      ])
      const quiet = yield* daemon
        .tickAll()
        .pipe(Effect.provideService(LaptopDaemon.Checker, () => Effect.succeed({ ok: true, output: "" })))
      expect(quiet.map((item) => item.woke)).toEqual([false])
      const before = (yield* h.sessions.messages({ sessionID: h.caller.id, type: "user" })).length

      const work = yield* daemon
        .tickAll()
        .pipe(Effect.provideService(LaptopDaemon.Checker, () => Effect.succeed({ ok: true, output: "2 new invoices" })))
      expect(work.map((item) => item.woke)).toEqual([true])
      const inbox = JSON.stringify(yield* h.sessions.inbox(h.caller.id))
      const users = yield* h.sessions.messages({ sessionID: h.caller.id, type: "user" })
      expect(inbox.includes("2 new invoices") || users.length > before).toBe(true)

      const status = yield* daemon.status()
      expect(status.running).toBe(true)
      expect(status.triggers).toEqual(["inbox"])
      yield* daemon.stop()
      expect((yield* daemon.status()).running).toBe(false)
      yield* daemon.restart()
      expect((yield* daemon.status()).running).toBe(true)
      yield* daemon.stop()
    }),
  )

  it.live("the check decision is pure", () =>
    Effect.sync(() => {
      expect(LaptopDaemon.decide({ ok: true, output: "  \n" })).toBe("quiet")
      expect(LaptopDaemon.decide({ ok: true, output: "work" })).toBe("work")
      expect(LaptopDaemon.decide({ ok: false, output: "work" })).toBe("error")
    }),
  )

})

describe("Phase 6: mode separation and approvals (H5.5.3)", () => {
  it.live("the laptop agent cannot edit or push, and asks before OS actions", () =>
    Effect.sync(() => {
      const rules = LaptopPlugin.PERMISSIONS
      const effect = (action: string, resource: string) => Permission.evaluate(action, resource, rules).effect
      expect(effect("edit", "src/app.ts")).toBe("deny")
      expect(effect("shell", "git push origin main")).toBe("deny")
      expect(effect("shell", "cd repo && git push")).toBe("deny")
      expect(effect("orchestration_run", "*")).toBe("deny")
      expect(effect("shell", "ls -la")).toBe("allow")
      expect(effect("shell", "rm -rf ~/Downloads")).toBe("ask")
      expect(effect(LaptopPlugin.ACTION, "browser navigate")).toBe("ask")
    }),
  )

  it.live("J8: laptop flag is opt-in only and registers no laptop tools when off", () =>
    Effect.gen(function* () {
      expect(ConfigFlag.optInOnly.has("laptop")).toBe(true)
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: false })
      const definitions = yield* toolDefinitions(h.tools)
      expect(definitions.filter((tool) => tool.name.startsWith("laptop_"))).toEqual([])
    }),
  )

  it.live("Dev agents never see laptop tools and the laptop agent never sees orchestration tools", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const definitions = yield* toolDefinitions(h.tools)
      const names = definitions.map((tool) => tool.name)
      expect(names.filter((name) => name.startsWith("laptop_")).toSorted()).toEqual([
        "laptop_batch",
        "laptop_browser",
        "laptop_card",
        "laptop_dbus",
        "laptop_demo",
        "laptop_desktop",
        "laptop_doctor",
        "laptop_document",
        "laptop_find",
        "laptop_gateway",
        "laptop_handoff",
        "laptop_input",
        "laptop_macro",
        "laptop_memory",
        "laptop_open",
        "laptop_outbox",
        "laptop_plan",
        "laptop_recall",
        "laptop_screen",
        "laptop_system",
        "laptop_takeover",
        "laptop_task",
        "laptop_trigger",
        "laptop_verify",
        "laptop_virtual",
        "laptop_voice",
      ])
      const tools = () =>
        Object.fromEntries(
          definitions.map((def) => [def.name, { description: def.description, input: def.inputSchema }]),
        )
      const context = (agent: string) =>
        h.hooks.trigger("session", "context", {
          sessionID: h.caller.id,
          agent,
          model: h.caller.model!,
          system: [],
          messages: [],
          options: {},
          tools: tools(),
        } as never)
      const dev = Object.keys((yield* context("build")).tools)
      // Any main agent may find and open the person's things and use their memory; nothing that types or clicks.
      expect(dev.filter((name) => name.startsWith("laptop_")).toSorted()).toEqual(["laptop_find", "laptop_memory", "laptop_open"])
      const laptop = Object.keys((yield* context(LaptopPlugin.AGENT)).tools)
      expect(laptop.some((name) => name.startsWith("laptop_"))).toBe(true)
      expect(laptop.some((name) => name.startsWith("orchestration_"))).toBe(false)

      const fromDev = yield* executeTool(h.tools, {
        sessionID: h.caller.id,
        agent: h.caller.agent!,
        messageID: SessionMessage.ID.make("msg_dev"),
        call: { type: "tool-call", id: "dev-call", name: "laptop_trigger", input: { action: "stop" } },
      })
      expect(fromDev.status).toBe("error")
    }),
  )

  it.live("an OS action from the laptop agent waits for approval", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const asked = yield* Ref.make<ReadonlyArray<string>>([])
      const unsubscribe = yield* h.bus.listen((event) => {
        if (event.type !== Permission.Event.Asked.type) return Effect.void
        const request = event.data as Permission.Request
        if (request.action !== LaptopPlugin.ACTION) return Effect.void
        return Ref.update(asked, (list) => [...list, ...request.resources]).pipe(
          Effect.andThen(h.permissions.reply({ requestID: request.id, reply: "reject" }).pipe(Effect.ignore)),
        )
      })
      yield* Effect.addFinalizer(() => unsubscribe)
      const result = yield* Effect.exit(
        executeTool(h.tools, {
          sessionID: h.caller.id,
          agent: LaptopPlugin.AGENT,
          messageID: SessionMessage.ID.make("msg_laptop"),
          call: { type: "tool-call", id: "laptop-call", name: "laptop_desktop", input: { action: "apps" } },
        }),
      )
      expect(yield* Ref.get(asked)).toEqual(["desktop apps"])
      // A rejection ends the step; nothing ran.
      expect(result._tag).toBe("Failure")
    }),
  )
})
