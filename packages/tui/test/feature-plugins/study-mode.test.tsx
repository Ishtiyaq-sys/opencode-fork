/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import type { Context } from "@opencode/plugin/tui/context"
import { INSTRUCTION, KEY, toggleStudy } from "../../src/feature-plugins/system/study-mode"
import { createApi, createFetch, json } from "../fixture/tui-client"

function fixture(route: { type: string; sessionID?: string }, initial: Array<{ key: string; value: unknown }>) {
  const entries = [...initial]
  const calls: string[] = []
  const transport = createFetch(async (url, request) => {
    const match = url.pathname.match(/^\/api\/experimental\/session\/([^/]+)\/instructions\/entries(?:\/([^/]+))?$/)
    if (!match) return undefined
    if (request.method === "GET") return json({ data: entries })
    if (request.method === "PUT") {
      calls.push(`put ${match[1]} ${match[2]}`)
      entries.push({ key: match[2]!, value: ((await request.json()) as { value: unknown }).value })
      return new Response(null, { status: 204 })
    }
    if (request.method === "DELETE") {
      calls.push(`remove ${match[1]} ${match[2]}`)
      entries.splice(entries.findIndex((entry) => entry.key === match[2]), 1)
      return new Response(null, { status: 204 })
    }
  })
  const context = { client: createApi(transport.fetch), ui: { router: { current: () => route } } } as unknown as Context
  const messages: string[] = []
  const toast = {
    show: (options: { message: string }) => void messages.push(options.message),
    error: (error: Error) => void messages.push(`error: ${error.message}`),
  } as never
  return { context, calls, messages, entries, toast }
}

test("switches study mode on for the open session, then off again", async () => {
  const f = fixture({ type: "session", sessionID: "ses_1" }, [])
  await toggleStudy(f.context, f.toast)
  expect(f.calls).toEqual([`put ses_1 ${KEY}`])
  expect(f.entries).toEqual([{ key: KEY, value: INSTRUCTION }])
  await toggleStudy(f.context, f.toast)
  expect(f.calls).toEqual([`put ses_1 ${KEY}`, `remove ses_1 ${KEY}`])
  expect(f.entries).toEqual([])
  expect(f.messages).toEqual(["Study mode on for this session. /study again to turn it off", "Study mode off for this session"])
})

test("leaves the session's other instruction entries alone", async () => {
  const f = fixture({ type: "session", sessionID: "ses_1" }, [{ key: "team-rules", value: "x" }])
  await toggleStudy(f.context, f.toast)
  await toggleStudy(f.context, f.toast)
  expect(f.entries).toEqual([{ key: "team-rules", value: "x" }])
})

test("outside a session it says to open one and changes nothing", async () => {
  const f = fixture({ type: "home" }, [])
  await toggleStudy(f.context, f.toast)
  expect(f.messages).toEqual(["error: Open a session to switch study mode"])
  expect(f.calls).toEqual([])
})

test("the instruction teaches in steps and never asks for the answer up front", () => {
  expect(INSTRUCTION).toContain("nudge first, then a hint, then a partial answer")
  expect(INSTRUCTION).toContain("what they expect")
  expect(INSTRUCTION.split("\n").length).toBeLessThanOrEqual(8)
})
