import { expect, setDefaultTimeout, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import { ScrollBoxRenderable, type Renderable } from "@opentui/core"
import { Effect, FileSystem } from "effect"
import { Global } from "@opencode/util/global"
import type { SessionMessageInfo } from "@opencode/client"
import { createEventStream, createFetch, directory, json } from "./fixture/tui-client"
import { tmpdir } from "./fixture/fixture"
import { perfTracker } from "../src/util/perf-budget"

setDefaultTimeout(30_000)

test("handles 2,000 chat messages smoothly with bounded mounted rows and live perf tracking", async () => {
  perfTracker.reset()
  await using state = await tmpdir()
  const setup = await createTestRenderer({ width: 100, height: 30, kittyKeyboard: true, targetFps: 60 })
  await setup.renderer.setupTerminal()
  setup.renderer.start()
  const session = {
    id: "ses_2000_msgs",
    title: "2000 messages benchmark",
    projectID: "proj_test",
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const model = { providerID: "fixture", id: "fixture" }
  // 1,000 user + 1,000 assistant messages = 2,000 messages total.
  const messages: SessionMessageInfo[] = Array.from({ length: 1_000 }, (_, index) => [
    { type: "user" as const, id: `user-${index}`, text: `Prompt number ${index}`, time: { created: index * 10 } },
    {
      type: "assistant" as const,
      id: `assistant-${index}`,
      agent: "build",
      model,
      finish: "stop" as const,
      time: { created: index * 10 + 1, completed: index * 10 + 2 },
      content: [{ type: "text" as const, text: `Reply number ${index}` }],
    },
  ]).flat()
  expect(messages.length).toBe(2_000)

  const stream = createEventStream()
  const calls = createFetch((url) => {
    if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
    if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
    if (url.pathname === `/api/session/${session.id}/message`) return json({ data: messages.toReversed(), cursor: {} })
    if (url.pathname === `/api/session/${session.id}/inbox` || url.pathname === `/api/session/${session.id}/permission`)
      return json({ data: [] })
  }, stream)
  const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: (request) => calls.fetch(request) })
  const { run } = await import("../src/app")
  const ready = Promise.withResolvers<void>()
  const task = Effect.runPromise(
    run({
      app: { name: "test", version: "test", channel: "test" },
      server: { endpoint: { url: server.url.toString() } },
      config: {
        get: async () => ({
          animations: false,
          session: { verbosity: "medium" },
          tabs: { enabled: false },
        }),
        update: async () => ({}),
      },
      packages: { prepare: async () => ({ directory: "" }) },
      args: { sessionID: session.id },
      terminalHandoff: async () => ({ renderer: setup.renderer, mode: "dark", complete: ready.resolve }),
      log: () => {},
    }).pipe(Effect.provide(Global.layerWith({ state: state.path })), Effect.provide(FileSystem.layerNoop({}))),
  )

  const findScroll = (node: Renderable): ScrollBoxRenderable | undefined =>
    node instanceof ScrollBoxRenderable && node.getRenderable("user-999")
      ? node
      : node.getChildren().map(findScroll).find(Boolean)

  try {
    await Promise.race([ready.promise, task])
    await setup.waitForFrame((frame) => frame.includes("Prompt number 999"))
    await setup.waitForVisualIdle({ quietFrames: 3 })

    const scroll = findScroll(setup.renderer.root)
    if (!scroll) throw new Error("Missing transcript scrollbox for 2,000-message session")

    // Tail-first virtualization keeps old rows unmounted while the latest messages are visible.
    expect(scroll.getRenderable("user-999")).toBeDefined()
    expect(scroll.getRenderable("user-0")).toBeUndefined()
    expect(scroll.getRenderable("user-500")).toBeUndefined()

    // Initial 2,000-message mount is tracked before any SSE events arrive.
    expect(perfTracker.snapshot().chat?.totalMessages).toBe(2_000)

    // Emit a real SSE event and confirm event-to-screen latency is measured on the rendered frame.
    stream.emit({
      id: "evt_session_exec",
      created: 10,
      type: "session.execution.succeeded",
      durable: { aggregateID: session.id, seq: 1, version: 1 },
      location: { directory },
      data: { sessionID: session.id },
    })
    await setup.waitForFrame(() => perfTracker.snapshot().eventToScreen.count > 0)

    const snap = perfTracker.snapshot()
    expect(snap.chat?.sessionID).toBe(session.id)
    expect(snap.chat?.totalMessages).toBe(2_001)
    expect(snap.chat?.mountedRows).toBeGreaterThan(0)
    expect(snap.chat?.mountedRows).toBeLessThan(200)
    expect(snap.eventToScreen.count).toBeGreaterThan(0)
    expect(snap.budgets.find((item) => item.id === "chat_messages")?.status).toBe("pass")
  } finally {
    setup.renderer.destroy()
    await task
    await server.stop()
  }
})
