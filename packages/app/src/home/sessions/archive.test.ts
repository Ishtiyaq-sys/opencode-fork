import { expect, test } from "bun:test"
import { SESSION_TABS_REMOVED_EVENT, readSessionTabsRemovedDetail } from "@/shell/titlebar/session-events"
import { archiveHomeSession, createSessionArchiver } from "./archive"
import type { ServerConnection } from "@/runtime/server/registry"
import type { SessionUpdateInput } from "@opencode/client/promise"

// SAFETY: a server key is a branded string, and this test only compares it.
const remote = "remote" as ServerConnection.Key

test("archiving a Home session removes its open titlebar tab", async () => {
  let detail: ReturnType<typeof readSessionTabsRemovedDetail>
  let removed = false
  window.addEventListener(
    SESSION_TABS_REMOVED_EVENT,
    (event) => {
      detail = readSessionTabsRemovedDetail(event)
    },
    { once: true },
  )

  await archiveHomeSession({
    server: remote,
    session: { id: "ses_1", location: { directory: "/workspace" } },
    archive: async () => undefined,
    remove: () => {
      removed = true
    },
  })

  expect(removed).toBe(true)
  expect(detail).toEqual({ server: remote, directory: "/workspace", sessionIDs: ["ses_1"] })
})

test("reports archive failures without removing the session", async () => {
  const failure = new Error("offline")
  let error: unknown
  let removed = false

  await archiveHomeSession({
    server: remote,
    session: { id: "ses_1", location: { directory: "/workspace" } },
    archive: async () => Promise.reject(failure),
    remove: () => {
      removed = true
    },
    onError: (value) => {
      error = value
    },
  })

  expect(error).toBe(failure)
  expect(removed).toBe(false)
})

test("createSessionArchiver calls session.update with archived true or false", async () => {
  const calls: unknown[] = []

  const client = {
    update: async (input: SessionUpdateInput) => {
      calls.push(input)
    },
  }

  await archiveHomeSession({
    server: remote,
    session: { id: "ses_42", location: { directory: "/repo" } },
    archive: createSessionArchiver(client, true),
    remove() {},
  })
  await createSessionArchiver(client, false)("ses_42")
  expect(calls).toEqual([
    { sessionID: "ses_42", archived: true },
    { sessionID: "ses_42", archived: false },
  ])
})
