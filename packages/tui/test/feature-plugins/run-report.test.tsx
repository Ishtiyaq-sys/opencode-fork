/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import type { Context } from "@opencode/plugin/tui/context"
import { showReport } from "../../src/feature-plugins/system/run-report"
import { createApi, createFetch, json } from "../fixture/tui-client"

function fakeContext(route: { type: string; sessionID?: string }, fetchReport: (sessionID: string) => Response) {
  const shown: unknown[] = []
  const requested: string[] = []
  const transport = createFetch(async (url) => {
    const match = url.pathname.match(/^\/api\/experimental\/session\/([^/]+)\/report$/)
    if (!match) return undefined
    requested.push(match[1]!)
    return fetchReport(match[1]!)
  })
  const context = {
    client: createApi(transport.fetch),
    ui: { router: { current: () => route }, dialog: { show: (render: unknown) => shown.push(render) } },
  } as unknown as Context
  return { context, shown, requested }
}

test("outside a session it says to open one and asks the server for nothing", async () => {
  const errors: Error[] = []
  const fixture = fakeContext({ type: "home" }, () => json({ data: "x" }))
  await showReport(fixture.context, { error: (error) => errors.push(error) })
  expect(errors.map((error) => error.message)).toEqual(["Open a session to report on it"])
  expect(fixture.requested).toEqual([])
  expect(fixture.shown).toEqual([])
})

test("in a session it fetches that session's report and shows it in a dialog", async () => {
  const errors: Error[] = []
  const fixture = fakeContext({ type: "session", sessionID: "ses_1" }, () => json({ data: "Steps: 2." }))
  await showReport(fixture.context, { error: (error) => errors.push(error) })
  expect(fixture.requested).toEqual(["ses_1"])
  expect(fixture.shown).toHaveLength(1)
  expect(errors).toEqual([])
})

test("a server error becomes an error toast and no dialog", async () => {
  const errors: Error[] = []
  const fixture = fakeContext({ type: "session", sessionID: "ses_gone" }, () =>
    json({ _tag: "SessionNotFoundError", sessionID: "ses_gone" }, { status: 404 }),
  )
  await showReport(fixture.context, { error: (error) => errors.push(error) })
  expect(errors).toHaveLength(1)
  expect(fixture.shown).toEqual([])
})
