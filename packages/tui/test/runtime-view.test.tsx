import { expect, test } from "bun:test"
import type { RuntimeStatus } from "@opencode/client"
import { createRoot, createSignal } from "solid-js"
import { createSessionViewState, type ViewState } from "../src/component/session-view-state"
import { createAppFixture } from "./fixture/app"
import { json } from "./fixture/tui-client"

const status: RuntimeStatus = {
  interactive: true,
  capacity: 3,
  classes: [
    { class: "interactive", running: 0, queued: 0, boosted: false },
    { class: "indexing", running: 1, queued: 0, boosted: false },
    { class: "learning", running: 0, queued: 2, boosted: false, hold: "interactive" },
    { class: "evolution", running: 0, queued: 0, boosted: false },
  ],
  operations: [
    { id: "rop_1", class: "indexing", label: "knowledge scan ksrc_1", status: "running", progress: { done: 25, total: 400, detail: "src/a.ts" }, timeCreated: Date.now() - 5_000, timeStarted: Date.now() - 4_000 },
    { id: "rop_2", class: "learning", label: "learning: run_outcome", status: "queued", timeCreated: Date.now() - 2_000 },
  ],
}

test("/runtime shows priority classes, holds and operation progress; cancel and prioritize reach the backend", async () => {
  const cancelled: string[] = []
  const prioritized: Array<Record<string, unknown>> = []
  await using app = await createAppFixture({
    width: 120,
    height: 36,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/runtime/status") return json({ data: status })
      if (url.pathname.startsWith("/api/experimental/runtime/operation/") && req.method === "POST") {
        cancelled.push(url.pathname.split("/")[5]!)
        return json({ cancelled: true })
      }
      if (url.pathname === "/api/experimental/runtime/prioritize") {
        prioritized.push((await req.json()) as Record<string, unknown>)
        return json({ data: status })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/runtime")
  await app.waitForFrame((frame) => frame.includes("/runtime"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("RUNTIME") && frame.includes("PRIORITY CLASSES") && frame.includes("interactive work running"))
  const frame = app.captureCharFrame()
  expect(frame).toContain("interactive work running")
  expect(frame).toContain("learning: 0 running · 2 queued · waiting for interactive work")
  expect(frame).toContain("knowledge scan ksrc_1")
  expect(frame).toContain("25/400")

  app.mockInput.pressKey("c")
  await app.waitForFrame(() => cancelled.length === 1)
  expect(cancelled[0]).toBe("rop_1")
  app.mockInput.pressKey("p")
  await app.waitForFrame(() => prioritized.length === 1)
  expect(prioritized[0]).toEqual({ class: "evolution", boosted: true })

  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("PRIORITY CLASSES"))
})

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test("session view state restores on open, saves changes with revisions and adopts another terminal's newer state", async () => {
  const saved: Array<{ sessionID: string; state: ViewState; revision: number }> = []
  const restored: Array<{ state: ViewState; sessionID: string }> = []
  const store = new Map<string, { state: ViewState; revision: number }>([["ses_a", { state: { sidebar: true }, revision: 3 }]])
  const api = {
    viewState: async ({ sessionID }: { sessionID: string }) => ({ sessionID, ...(store.get(sessionID) ?? { state: {}, revision: 0 }) }),
    saveViewState: async (input: { sessionID: string; state: ViewState; revision: number }) => {
      saved.push(input)
      const current = store.get(input.sessionID) ?? { state: {}, revision: 0 }
      if (current.revision !== input.revision) return { saved: false, record: { sessionID: input.sessionID, ...current } }
      const next = { state: input.state, revision: current.revision + 1 }
      store.set(input.sessionID, next)
      return { saved: true, record: { sessionID: input.sessionID, ...next } }
    },
  }
  const [sessionID, setSessionID] = createSignal("ses_a")
  const [current, setCurrent] = createSignal<ViewState>({ sidebar: true })
  const dispose = createRoot((dispose) => {
    createSessionViewState({
      sessionID,
      api: () => api,
      current,
      restore: (state, id) => {
        restored.push({ state, sessionID: id })
        setCurrent(state)
      },
      debounceMs: 10,
    })
    return dispose
  })
  await wait(20)
  expect(restored).toEqual([{ state: { sidebar: true }, sessionID: "ses_a" }])
  // Restoring saved nothing.
  expect(saved).toHaveLength(0)

  setCurrent({ sidebar: false, focus: "right" })
  await wait(40)
  expect(saved).toEqual([{ sessionID: "ses_a", state: { sidebar: false, focus: "right" }, revision: 3 }])
  expect(store.get("ses_a")?.revision).toBe(4)

  // Another terminal saves first; this terminal's write is refused and it adopts the newer state.
  store.set("ses_a", { state: { sidebar: true, panel: { plugin: "why", name: "why" } }, revision: 9 })
  setCurrent({ sidebar: false })
  await wait(40)
  expect(saved.at(-1)?.revision).toBe(4)
  expect(restored.at(-1)).toEqual({ state: { sidebar: true, panel: { plugin: "why", name: "why" } }, sessionID: "ses_a" })

  // Switching sessions loads the other session's state and never writes the first one's into it.
  setSessionID("ses_b")
  await wait(30)
  expect(restored.at(-1)).toEqual({ state: {}, sessionID: "ses_b" })
  expect(saved.filter((item) => item.sessionID === "ses_b")).toHaveLength(0)
  dispose()
})

test("another terminal's save is adopted as soon as its change event arrives, without waiting for a refused write", async () => {
  const restored: Array<{ state: ViewState; adopted: boolean }> = []
  const store = new Map<string, { state: ViewState; revision: number }>([["ses_a", { state: { sidebar: true }, revision: 2 }]])
  const api = {
    viewState: async ({ sessionID }: { sessionID: string }) => ({ sessionID, ...(store.get(sessionID) ?? { state: {}, revision: 0 }) }),
    saveViewState: async (input: { sessionID: string; state: ViewState; revision: number }) => ({
      saved: false,
      record: { sessionID: input.sessionID, ...(store.get(input.sessionID) ?? { state: {}, revision: 0 }) },
    }),
  }
  let emit: ((change: { sessionID: string; revision: number }) => void) | undefined
  const [current, setCurrent] = createSignal<ViewState>({ sidebar: true })
  const dispose = createRoot((dispose) => {
    createSessionViewState({
      sessionID: () => "ses_a",
      api: () => api,
      current,
      restore: (state, _id, adopted) => {
        restored.push({ state, adopted })
        setCurrent(state)
      },
      debounceMs: 10,
      changes: (handler) => {
        emit = handler
        return () => (emit = undefined)
      },
    })
    return dispose
  })
  await wait(20)
  store.set("ses_a", { state: { sidebar: false, layout: "focus" }, revision: 5 })
  emit?.({ sessionID: "ses_a", revision: 5 })
  await wait(20)
  expect(restored.at(-1)).toEqual({ state: { sidebar: false, layout: "focus" }, adopted: true })
  // A stale or foreign event changes nothing.
  const count = restored.length
  emit?.({ sessionID: "ses_a", revision: 4 })
  emit?.({ sessionID: "ses_other", revision: 99 })
  await wait(20)
  expect(restored).toHaveLength(count)
  dispose()
  expect(emit).toBeUndefined()
})
