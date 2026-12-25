import { describe, expect } from "bun:test"
import { chmod, mkdir, writeFile } from "fs/promises"
import path from "path"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { GOAL_VERIFIER } from "@opencode/core/orchestration/verifier-permissions"
import { Agent } from "@opencode/core/agent"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Effect, Layer } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool, toolDefinitions } from "../lib/tool"

const it = testEffect(Layer.empty)

/** A KDE desktop in shell scripts: `xdg-open` adds a window only when `works`. */
const desktop = (works: boolean) =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    const bin = path.join(dir.path, "bin")
    const windows = path.join(dir.path, "windows")
    const site = path.join(dir.path, "atlas")
    yield* Effect.promise(async () => {
      await mkdir(bin)
      await mkdir(site)
      await writeFile(path.join(site, "index.html"), "<title>Atlas</title>")
      await writeFile(windows, "('0_{0e71f211-16f7-42c5-9ede-157e3f87b94b}', 'Notes')\n")
      const scripts = { gdbus: `/usr/bin/cat "${windows}"`, "xdg-open": works ? `echo "('1_{fcc56f22-824c-4a04-a8c4-2e1786b0e8fa}', 'atlas - Dolphin')" >> "${windows}"` : "exit 4" }
      for (const [name, body] of Object.entries(scripts)) {
        await writeFile(path.join(bin, name), `#!/bin/sh\n${body}\n`)
        await chmod(path.join(bin, name), 0o755)
      }
    })
    return { site, env: { PATH: bin, XDG_CURRENT_DESKTOP: "KDE", OPENCODE_HARNESS_HOME: path.join(dir.path, "home") } }
  })

const setup = (agent: string) =>
  Effect.gen(function* () {
    const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
    const unsubscribe = yield* h.bus.listen((event) => (event.type === Permission.Event.Asked.type ? h.permissions.reply({ requestID: (event.data as Permission.Request).id, reply: "once" }).pipe(Effect.ignore) : Effect.void))
    yield* Effect.addFinalizer(() => unsubscribe)
    const asks = (text: string) => h.hooks.trigger("session", "prompt", { sessionID: h.caller.id, prompt: { text } } as never)
    const idle = () => h.hooks.trigger("session", "experimental.idle", { sessionID: h.caller.id, background: [] } as never)
    const told = () => h.sessions.inbox(h.caller.id).pipe(Effect.map((items) => items.flatMap((item) => (item.type === "synthetic" ? [item.payload.text] : []))))
    const open = (target: string) => executeTool(h.tools, { sessionID: h.caller.id, agent: Agent.ID.make(agent), messageID: SessionMessage.ID.make("msg_open"), call: { type: "tool-call", id: "open", name: "laptop_open", input: { target } } })
    return { h, asks, idle, told, open }
  })

describe("an order to open something", () => {
  it.live("is not over when the model only says where it is, and is reminded once", () =>
    Effect.gen(function* () {
      const s = yield* setup("laptop")
      yield* s.asks("open the folder with my frontend only website")
      yield* s.idle()
      yield* s.idle()
      const told = yield* s.told()
      expect(told).toHaveLength(1)
      expect(told[0]).toContain("nothing was opened")
    }),
  )

  for (const agent of ["laptop", "build"])
    it.live(`is over for the ${agent} agent once a window was seen`, () =>
      Effect.gen(function* () {
        const s = yield* setup(agent)
        const desk = yield* desktop(true)
        yield* withEnv(desk.env, () =>
          Effect.gen(function* () {
            yield* s.asks("open my atlas folder")
            const result = yield* s.open(desk.site)
            expect(result.metadata).toMatchObject({ state: "opened", window: "atlas - Dolphin", target: desk.site })
            expect(JSON.stringify(result.content)).toContain("frontend-only")
            yield* s.idle()
            expect(yield* s.told()).toEqual([])
          }),
        )
      }),
    )

  it.live("that failed is held against the claim that it worked", () =>
    Effect.gen(function* () {
      const s = yield* setup("laptop")
      const desk = yield* desktop(false)
      yield* withEnv(desk.env, () =>
        Effect.gen(function* () {
          yield* s.asks("open my atlas folder")
          expect((yield* s.open(desk.site)).status).toBe("error")
          yield* s.idle()
          expect((yield* s.told())[0]).toContain("no window was seen")
        }),
      )
    }),
  )

  it.live("stands while the person picks one, and falls with the next piece of work", () =>
    Effect.gen(function* () {
      const s = yield* setup("laptop")
      yield* s.asks("open my website folder")
      yield* s.asks("the second one")
      yield* s.idle()
      expect(yield* s.told()).toHaveLength(1)
      yield* s.asks("open my website folder")
      yield* s.asks("fix the css of the header")
      yield* s.idle()
      expect(yield* s.told()).toHaveLength(1)
    }),
  )
})

describe("a verifier of desktop work", () => {
  it.live("may look at its parent's desktop and touch nothing", () =>
    Effect.gen(function* () {
      const s = yield* setup("laptop")
      const parent = yield* s.h.sessions.create({ location: s.h.location, agent: LaptopPlugin.AGENT })
      const definitions = yield* toolDefinitions(s.h.tools)
      const seen = (parentID: typeof parent.id) =>
        Effect.gen(function* () {
          const child = yield* s.h.sessions.create({ parentID, title: "Goal verification", agent: Agent.ID.make(GOAL_VERIFIER) } as never)
          const event = yield* s.h.hooks.trigger("session", "context", { sessionID: child.id, agent: GOAL_VERIFIER, model: s.h.caller.model!, system: [], messages: [], options: {}, tools: Object.fromEntries(definitions.map((item) => [item.name, item])) } as never)
          return { child, names: Object.keys((event as { tools: object }).tools).filter((name) => name.startsWith("laptop_")).toSorted() }
        })
      const ofLaptop = yield* seen(parent.id)
      expect(ofLaptop.names).toEqual(["laptop_desktop", "laptop_memory", "laptop_screen", "laptop_system", "laptop_verify"])
      expect((yield* seen(s.h.caller.id)).names).toEqual(["laptop_memory"])
      const act = yield* executeTool(s.h.tools, { sessionID: ofLaptop.child.id, agent: Agent.ID.make(GOAL_VERIFIER), messageID: SessionMessage.ID.make("msg_v"), call: { type: "tool-call", id: "v", name: "laptop_system", input: { action: "clipboard_write", text: "x" } } })
      expect(act.status).toBe("error")
      const look = yield* executeTool(s.h.tools, { sessionID: ofLaptop.child.id, agent: Agent.ID.make(GOAL_VERIFIER), messageID: SessionMessage.ID.make("msg_v"), call: { type: "tool-call", id: "v2", name: "laptop_verify", input: { kind: "file_exists", path: "/no/such/file" } } })
      expect(look.status).toBe("completed")
      expect(JSON.stringify(look.content)).toContain("no_effect")
    }),
  )
})
