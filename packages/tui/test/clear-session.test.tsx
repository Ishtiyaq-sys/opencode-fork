import { describe, expect, test } from "bun:test"
import { TextareaRenderable } from "@opentui/core"
import type { OpenCodeEvent } from "@opencode/client"
import { createClearBarrier } from "../src/context/clear-barrier"
import { createPatientFixture } from "./fixture/app"
import { waitForHighlightedFrame } from "./fixture/frame"
import { directory, json } from "./fixture/tui-client"
import { tmpdir } from "./fixture/fixture"

/** Home lists recent sessions (`§12.2`), so a cleared session's title can still be there: only the rest of the screen counts. */
const tabs = (frame: string) => frame.replace(/Recent sessions[\s\S]*?Ctrl\+P commands/, "")

const location = { directory, project: { id: "project", directory, canonical: directory } }
const model = { providerID: "provider", id: "model" }
const session = {
  id: "ses_clear",
  title: "Session to clear",
  projectID: "project",
  location: { directory },
  agent: "build",
  model,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

const otherSession = {
  id: "ses_other",
  title: "Other active session",
  projectID: "project",
  location: { directory },
  agent: "build",
  model,
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: 1 },
}

function render(
  state: string,
  options: {
    sessions?: (typeof session)[]
    messages?: Record<string, unknown[]>
    onInterrupt?: (sessionID: string) => Response | Promise<Response>
    onCreateSession?: (id: string) => void
    onPrompt?: (sessionID: string, text: string) => void
    onEventConnect?: () => void
    reconnectDelay?: number
  } = {},
) {
  const sessions = [...(options.sessions ?? [session])]
  const messagesBySession: Record<string, unknown[]> = { ...(options.messages ?? {}) }
  return createPatientFixture({
    state,
    reconnectDelay: options.reconnectDelay,
    args: { sessionID: session.id },
    config: { animations: false, tabs: { mode: "on" } },
    fetch: async (url, request) => {
      if (url.pathname === "/api/event") {
        options.onEventConnect?.()
        return undefined
      }
      if (url.pathname === "/api/fs/list") return json({ location, data: [] })
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/session" && request.method === "GET") return json({ data: sessions, cursor: {} })
      if (url.pathname === "/api/session" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { id?: string }
        const created = {
          ...session,
          id: body.id ?? "ses_fresh",
          title: "Fresh session",
          time: { created: 10, updated: 10 },
        }
        sessions.push(created)
        options.onCreateSession?.(created.id)
        return json({ data: created })
      }
      const sessionMatch = /^\/api\/session\/([^/]+)$/.exec(url.pathname)
      if (sessionMatch) {
        const found = sessions.find((item) => item.id === sessionMatch[1])
        if (found) return json({ data: found })
      }
      const messageMatch = /^\/api\/session\/([^/]+)\/message$/.exec(url.pathname)
      if (messageMatch) return json({ data: messagesBySession[messageMatch[1]!] ?? [], cursor: {} })
      const interruptMatch = /^\/api\/session\/([^/]+)\/interrupt$/.exec(url.pathname)
      if (interruptMatch && request.method === "POST") {
        if (options.onInterrupt) return options.onInterrupt(interruptMatch[1]!)
        return json({ interrupted: true })
      }
      const promptMatch = /^\/api\/session\/([^/]+)\/prompt$/.exec(url.pathname)
      if (promptMatch && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { text?: string }
        options.onPrompt?.(promptMatch[1]!, body.text ?? "")
        return json({ data: { id: "msg_user_fresh" } })
      }
      if (/^\/api\/session\/[^/]+\/(inbox|permission)$/.test(url.pathname)) return json({ data: [], cursor: {} })
      if (url.pathname === "/api/agent")
        return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/model")
        return json({
          location,
          data: [{ id: "model", providerID: "provider", name: "Model", variants: [] }],
        })
    },
  })
}

test("/clear replaces the active session tab", async () => {
  await using state = await tmpdir()
  await using setup = await render(state.path)

  await setup.waitForFrame((frame) => frame.includes("Session to clear"))
  await setup.mockInput.typeText("/clear")
  setup.mockInput.pressEnter()
  const frame = await setup.waitForFrame((frame) => !tabs(frame).includes("Session to clear"))

  expect(tabs(frame)).not.toContain("Session to clear")
})

test("/new keeps the active session tab", async () => {
  await using state = await tmpdir()
  await using setup = await render(state.path)

  await setup.waitForFrame((frame) => frame.includes("Session to clear"))
  await setup.mockInput.typeText("/new")
  setup.mockInput.pressEnter()
  const frame = await setup.waitForFrame(
    (frame) => frame.includes("New session") && tabs(frame).includes("Session to clear"),
  )

  expect(tabs(frame)).toContain("Session to clear")
})

test("/clear mid-stream drops queued and late chunks, interrupts running session, and keeps subsequent fresh prompt clean", async () => {
  await using state = await tmpdir()
  const interrupted: string[] = []
  let freshSessionID = ""
  const initialMessages = [
    { id: "msg_user_1", type: "user", text: "Old question", time: { created: 1 } },
    {
      id: "msg_ast_1",
      type: "assistant",
      agent: "build",
      model,
      time: { created: 2 },
      content: [{ type: "text", text: "Streaming start" }],
    },
  ]
  await using setup = await render(state.path, {
    messages: { [session.id]: initialMessages },
    onInterrupt: (sessionID) => {
      interrupted.push(sessionID)
      return json({ interrupted: true })
    },
    onCreateSession: (id) => {
      freshSessionID = id
    },
  })
  await setup.ready
  await waitForHighlightedFrame(
    setup,
    (frame) => frame.includes("Session to clear") && frame.includes("Streaming start"),
  )

  // Put the session into active running + streaming state with a tool and compaction in flight.
  setup.events.emit({
    id: "evt_exec_start",
    created: 3,
    type: "session.execution.started",
    data: { sessionID: session.id },
  } as OpenCodeEvent)
  setup.events.emit({
    id: "evt_text_start",
    created: 4,
    type: "session.text.started",
    data: { sessionID: session.id, assistantMessageID: "msg_ast_1", ordinal: 0 },
  } as OpenCodeEvent)
  setup.events.emit({
    id: "evt_text_delta_1",
    created: 5,
    type: "session.text.delta",
    data: { sessionID: session.id, assistantMessageID: "msg_ast_1", ordinal: 0, delta: " live-chunk" },
  } as OpenCodeEvent)
  await waitForHighlightedFrame(setup, (frame) => frame.includes("live-chunk"))

  // Queue a burst of old-session events right BEFORE hitting /clear so they sit in the 10ms pending batch.
  setup.events.emit({
    id: "evt_text_delta_queued",
    created: 6,
    type: "session.text.delta",
    data: { sessionID: session.id, assistantMessageID: "msg_ast_1", ordinal: 0, delta: " GHOST_QUEUED_CHUNK" },
  } as OpenCodeEvent)
  setup.events.emit({
    id: "evt_select_queued",
    created: 7,
    type: "tui.session.select",
    data: { sessionID: session.id },
    location: { directory },
  } as unknown as OpenCodeEvent)

  await setup.mockInput.typeText("/clear")
  setup.mockInput.pressEnter()

  // Immediately emit delayed events from the old session (text, tool, compaction, child subagent) after /clear.
  setup.events.emit({
    id: "evt_text_delta_late",
    created: 8,
    type: "session.text.delta",
    data: { sessionID: session.id, assistantMessageID: "msg_ast_1", ordinal: 0, delta: " GHOST_LATE_CHUNK" },
  } as OpenCodeEvent)
  setup.events.emit({
    id: "evt_compaction_late",
    created: 9,
    type: "session.compaction.started",
    data: { sessionID: session.id, reason: "manual" },
  } as OpenCodeEvent)
  setup.events.emit({
    id: "evt_tool_late",
    created: 10,
    type: "session.tool.success",
    data: {
      sessionID: session.id,
      assistantMessageID: "msg_ast_1",
      id: "tool_1",
      executed: true,
      metadata: {},
      content: [{ type: "text", text: "GHOST_TOOL_RESULT" }],
    },
  } as unknown as OpenCodeEvent)

  const homeFrame = await setup.waitForFrame(
    (frame) =>
      !tabs(frame).includes("Session to clear") &&
      !frame.includes("live-chunk") &&
      setup.renderer.currentFocusedRenderable instanceof TextareaRenderable,
  )
  // Wait beyond the 10ms batch flush window to confirm queued & delayed old-session events were dropped.
  await setup.waitFor(() => interrupted.includes(session.id))
  await setup.flush()
  const settledHome = setup.captureCharFrame()
  expect(homeFrame).not.toContain("GHOST_QUEUED_CHUNK")
  expect(settledHome).not.toContain("GHOST_QUEUED_CHUNK")
  expect(settledHome).not.toContain("GHOST_LATE_CHUNK")
  expect(settledHome).not.toContain("GHOST_TOOL_RESULT")
  expect(tabs(settledHome)).not.toContain("Session to clear")

  // Submit a fresh prompt immediately after /clear and verify the new session streams cleanly.
  await setup.mockInput.typeText("Fresh prompt after clear")
  setup.mockInput.pressEnter()
  await setup.waitFor(() => freshSessionID !== "")

  setup.events.emit({
    id: "evt_fresh_created",
    created: 11,
    type: "session.created",
    data: { sessionID: freshSessionID },
  } as OpenCodeEvent)
  setup.events.emit({
    id: "evt_fresh_step",
    created: 12,
    type: "session.step.started",
    data: { sessionID: freshSessionID, assistantMessageID: "msg_fresh_ast", agent: "build", model },
  } as OpenCodeEvent)
  setup.events.emit({
    id: "evt_fresh_text_start",
    created: 13,
    type: "session.text.started",
    data: { sessionID: freshSessionID, assistantMessageID: "msg_fresh_ast", ordinal: 0 },
  } as OpenCodeEvent)
  setup.events.emit({
    id: "evt_fresh_text_delta",
    created: 14,
    type: "session.text.delta",
    data: { sessionID: freshSessionID, assistantMessageID: "msg_fresh_ast", ordinal: 0, delta: "Clean fresh reply" },
  } as OpenCodeEvent)
  // Interleave another stale chunk from the old session while the new session is streaming.
  setup.events.emit({
    id: "evt_old_interleaved",
    created: 15,
    type: "session.text.delta",
    data: { sessionID: session.id, assistantMessageID: "msg_ast_1", ordinal: 0, delta: " GHOST_INTERLEAVED" },
  } as OpenCodeEvent)

  const freshFrame = await waitForHighlightedFrame(
    setup,
    (frame) => frame.includes("Fresh prompt after clear") && frame.includes("Clean fresh reply"),
  )
  expect(freshFrame).not.toContain("GHOST_QUEUED_CHUNK")
  expect(freshFrame).not.toContain("GHOST_LATE_CHUNK")
  expect(freshFrame).not.toContain("GHOST_INTERLEAVED")
  expect(freshFrame).not.toContain("Streaming start")
})

test("/clear handles repeated clears safely without jumping back to other tabs and survives failed interrupt", async () => {
  await using state = await tmpdir()
  let interruptAttempts = 0
  await using setup = await render(state.path, {
    sessions: [session, otherSession],
    onInterrupt: () => {
      interruptAttempts += 1
      return new Response("provider cancel failed", { status: 500 })
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("Session to clear"))

  // Open the second session briefly so a neighbor tab exists, then return to session to clear.
  setup.events.emit({
    id: "evt_open_other",
    created: 2,
    type: "tui.session.select",
    data: { sessionID: otherSession.id },
    location: { directory },
  } as unknown as OpenCodeEvent)
  await setup.waitForFrame((frame) => frame.includes("Other active session"))

  setup.events.emit({
    id: "evt_back_clear",
    created: 3,
    type: "tui.session.select",
    data: { sessionID: session.id },
    location: { directory },
  } as unknown as OpenCodeEvent)
  await setup.waitForFrame((frame) => frame.includes("Session to clear"))

  setup.events.emit({
    id: "evt_running",
    created: 4,
    type: "session.execution.started",
    data: { sessionID: session.id },
  } as OpenCodeEvent)
  await setup.waitForFrame((frame) => frame.includes("interrupt"))

  // First /clear: even with another tab open and a 500 from interrupt, lands on Home (not Other active session).
  await setup.mockInput.typeText("/clear")
  setup.mockInput.pressEnter()
  await setup.waitFor(() => interruptAttempts === 1)
  const afterFirst = await setup.waitForFrame(
    (frame) => !tabs(frame).includes("Session to clear") && frame.includes("New session"),
  )
  // Unrelated tab stays preserved in the tab strip, while the active view is fresh Home.
  expect(tabs(afterFirst)).toContain("Other active session")

  // Repeated /clear while already on Home MUST stay on Home and NOT switch to the unrelated tab.
  await setup.mockInput.typeText("/clear")
  setup.mockInput.pressEnter()
  await setup.flush()
  const afterSecond = setup.captureCharFrame()
  expect(afterSecond).toContain("New session")
  expect(tabs(afterSecond)).not.toContain("Session to clear")
})

test("/clear isolates multi-agent subagents, rejects stale events across reconnect, and preserves unrelated sessions", async () => {
  await using state = await tmpdir()
  let eventConnections = 0
  const childSession = {
    ...session,
    id: "ses_clear_child",
    parentID: session.id,
    title: "Cleared child agent",
  }
  await using setup = await render(state.path, {
    reconnectDelay: 20,
    onEventConnect: () => {
      eventConnections += 1
    },
    sessions: [session, childSession, otherSession],
    messages: {
      [otherSession.id]: [{ id: "msg_other_1", type: "user", text: "Unrelated work", time: { created: 1 } }],
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("Session to clear"))

  // Hit /clear on the parent session.
  await setup.mockInput.typeText("/clear")
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => !tabs(frame).includes("Session to clear") && frame.includes("commands"))

  // Simulate network disconnect and wait for the real SSE reconnect before emitting stale events.
  const beforeDisconnect = eventConnections
  setup.events.disconnect()
  await setup.waitFor(() => eventConnections > beforeDisconnect)

  setup.events.emit({
    id: "evt_reconnect_parent",
    created: 20,
    type: "tui.session.select",
    data: { sessionID: session.id },
    location: { directory },
  } as unknown as OpenCodeEvent)
  setup.events.emit({
    id: "evt_reconnect_child",
    created: 21,
    type: "session.created",
    data: { sessionID: "ses_late_child", parentID: session.id },
  } as unknown as OpenCodeEvent)
  setup.events.emit({
    id: "evt_reconnect_child_select",
    created: 22,
    type: "tui.session.select",
    data: { sessionID: "ses_late_child" },
    location: { directory },
  } as unknown as OpenCodeEvent)
  // Emit an unrelated toast event right after the stale events so waiting for it proves the whole batch flushed.
  setup.events.emit({
    id: "evt_reconnect_sentinel",
    created: 23,
    type: "tui.toast.show",
    data: { message: "Reconnect batch flushed", variant: "info" },
    location: { directory },
  } as unknown as OpenCodeEvent)
  const homeAfterReconnect = await setup.waitForFrame((frame) => frame.includes("Reconnect batch flushed"))

  // Stale parent & child events after reconnect must not pull the user back or corrupt Home focus.
  expect(homeAfterReconnect).toContain("commands")
  expect(tabs(homeAfterReconnect)).not.toContain("Session to clear")
  expect(setup.renderer.currentFocusedRenderable).toBeInstanceOf(TextareaRenderable)

  // Unrelated session events still work normally.
  setup.events.emit({
    id: "evt_unrelated_select",
    created: 24,
    type: "tui.session.select",
    data: { sessionID: otherSession.id },
    location: { directory },
  } as unknown as OpenCodeEvent)
  const otherFrame = await waitForHighlightedFrame(
    setup,
    (frame) => tabs(frame).includes("Other active session") && frame.includes("Unrelated work"),
  )
  expect(otherFrame).toContain("Unrelated work")
})

describe("createClearBarrier", () => {
  test("tracks monotonic generations, drops cleared session & child events, preserves unrelated sessions, and allows re-adoption", () => {
    const barrier = createClearBarrier()
    expect(barrier.generation()).toBe(0)

    const gen1 = barrier.clear(["ses_a"])
    expect(gen1).toBe(1)
    expect(barrier.isCleared("ses_a")).toBe(true)

    // Parent events dropped.
    expect(
      barrier.shouldDrop({
        id: "e1",
        created: 1,
        type: "session.text.delta",
        data: { sessionID: "ses_a", assistantMessageID: "m1", ordinal: 0, delta: "stale" },
      } as OpenCodeEvent),
    ).toBe(true)

    // Child spawned under cleared parent is propagated and dropped too.
    expect(
      barrier.shouldDrop({
        id: "e2",
        created: 2,
        type: "experimental.job.updated",
        data: { info: { id: "job_1", sessionID: "ses_child", parentSessionID: "ses_a", status: "running" } },
      } as unknown as OpenCodeEvent),
    ).toBe(true)
    expect(barrier.isCleared("ses_child")).toBe(true)
    expect(
      barrier.shouldDrop({
        id: "e3",
        created: 3,
        type: "session.text.delta",
        data: { sessionID: "ses_child", assistantMessageID: "m2", ordinal: 0, delta: "child stale" },
      } as OpenCodeEvent),
    ).toBe(true)

    // Unrelated sessions and global server.connected / session.deleted are never dropped.
    expect(
      barrier.shouldDrop({
        id: "e4",
        created: 4,
        type: "session.text.delta",
        data: { sessionID: "ses_other", assistantMessageID: "m3", ordinal: 0, delta: "keep" },
      } as OpenCodeEvent),
    ).toBe(false)
    expect(barrier.shouldDrop({ id: "e5", created: 5, type: "server.connected", data: {} } as OpenCodeEvent)).toBe(
      false,
    )

    // Repeated clears advance generation cleanly (and isolate separate generations).
    expect(barrier.clear(["ses_b"])).toBe(2)

    // Explicitly re-adopting a session in a new generation unblocks both the parent and its cleared child family,
    // without unblocking sessions cleared in a different generation.
    barrier.adopt("ses_a")
    expect(barrier.isCleared("ses_a")).toBe(false)
    expect(barrier.isCleared("ses_child")).toBe(false)
    expect(barrier.isCleared("ses_b")).toBe(true)
    expect(
      barrier.shouldDrop({
        id: "e6",
        created: 6,
        type: "session.text.delta",
        data: { sessionID: "ses_a", assistantMessageID: "m4", ordinal: 0, delta: "fresh" },
      } as OpenCodeEvent),
    ).toBe(false)
  })
})
