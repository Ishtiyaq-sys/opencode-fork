import { expect, test } from "bun:test"
import { directory, json } from "./fixture/tui-client"
import { tmpdir } from "./fixture/fixture"
import { createAppFixture } from "./fixture/app"

const location = { directory, project: { id: "project", directory, canonical: directory } }
const session = {
  id: `ses_${crypto.randomUUID()}`,
  projectID: "project",
  title: "Goal fixture",
  agent: "build",
  model: { providerID: "demo", id: "first" },
  location: { directory },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

const start = async (state: string, inSession: boolean, calls: string[]) =>
  createAppFixture({
    state,
    config: { animations: false },
    ...(inSession ? { args: { sessionID: session.id } } : {}),
    fetch: async (url, request) => {
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/agent")
        return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "demo", name: "Demo" }] })
      if (url.pathname === "/api/model")
        return json({
          location,
          data: [
            { id: "first", providerID: "demo", name: "first model", variants: [], cost: [], time: { released: 0 } },
          ],
        })
      if (url.pathname === "/api/command")
        return json({ location, data: [{ name: "goal", description: "keep working until an objective is met" }] })
      if (url.pathname === "/api/session" && request.method === "POST") calls.push("create")
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (/^\/api\/session\/[^/]+\/(message|inbox|permission)$/.test(url.pathname))
        return json({ data: [], cursor: {} })
      const type = url.pathname.match(/^\/api\/session\/[^/]+\/(agent|model|command)$/)?.[1]
      if (!type) return
      calls.push(type)
      if (type === "command")
        return new Response(
          JSON.stringify({ message: "Goal: tests pass (active)\nUsage: /goal <objective> | pause | resume | clear" }),
          {
            status: 400,
            headers: { "content-type": "application/json" },
          },
        )
      return new Response(null, { status: 204 })
    },
  })

const ask = async (app: Awaited<ReturnType<typeof createAppFixture>>) => {
  await app.mockInput.typeText("/goal")
  await app.waitForFrame((frame) => frame.includes("keep working until"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("/goal") && !frame.includes("keep working until"))
  app.mockInput.pressEnter()
}

test("/goal alone from Home says how to start one, and makes no session", async () => {
  await using state = await tmpdir()
  const calls: string[] = []
  await using app = await start(state.path, false, calls)
  await app.ready
  await app.waitForFrame((frame) => frame.includes("first model"))
  await ask(app)
  await app.waitForFrame((frame) => frame.includes("No goal is set"))
  expect(calls).toEqual([])
}, 30_000)

test("/goal alone in a session shows the goal's state as information, not as a failure", async () => {
  await using state = await tmpdir()
  const calls: string[] = []
  await using app = await start(state.path, true, calls)
  await app.ready
  await app.waitForFrame((frame) => frame.includes("first model"))
  await ask(app)
  const frame = await app.waitForFrame((frame) => frame.includes("Goal: tests pass (active)"))
  expect(frame).not.toContain("Failed to run command")
  expect(calls).toContain("command")
}, 30_000)
