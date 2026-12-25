import { expect, setDefaultTimeout, test } from "bun:test"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

// The first test pays for loading and rendering the whole TUI, which can pass 5s on a busy machine.
setDefaultTimeout(30_000)

const sessionID = "ses_workspace"
const model = { providerID: "demo", id: "model" }
const location = { directory }

const sessionHandler =
  (extra: (url: URL, req: Request) => Promise<Response | undefined> | Response | undefined) =>
  async (url: URL, req: Request) => {
    if (url.pathname === `/api/session/${sessionID}`)
      return json({
        data: {
          id: sessionID,
          projectID: "project",
          title: "Workspace fixture",
          agent: "build",
          model,
          location,
          cost: 0,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          time: { created: 0, updated: 0 },
        },
      })
    if (url.pathname === `/api/session/${sessionID}/message`)
      return json({ data: [{ id: "m1", type: "user", text: "Hello workspace", time: { created: 1 } }], cursor: {} })
    if (url.pathname === `/api/session/${sessionID}/inbox`) return json({ data: [] })
    if (url.pathname === "/api/agent")
      return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
    if (url.pathname === "/api/provider") return json({ location, data: [{ id: "demo", name: "Demo" }] })
    if (url.pathname === "/api/model")
      return json({ location, data: [{ id: "model", providerID: "demo", name: "Demo Model", variants: [] }] })
    return extra(url, req)
  }

const file = (name: string, version: string) => ({
  name,
  scope: "session",
  sessionID,
  version,
  ref: `context://${sessionID}/${name}@${version}`,
  format: "markdown",
  sections: [],
  sources: ["mission"],
  entries: 1,
  tokens: 10,
})

const inspector = {
  sessionID,
  scope: "session",
  revision: 2,
  files: [file("MISSION.md", "v2"), file("DECISIONS.md", "v1")],
  loaded: [{ handle: `context://${sessionID}/MISSION.md@2`, title: "MISSION.md", reason: "always" }],
  referenced: [],
  available: [],
  outdated: [{ handle: `context://${sessionID}/DECISIONS.md@1`, title: "DECISIONS.md", reason: "changed" }],
  pinned: [],
  unauthorized: [],
  fetch: [],
}

test("/explore lists the session's context files and their entries; pinning goes to the server from the trusted interface", async () => {
  const pins: Array<{ readonly body: Record<string, unknown>; readonly client: string | null }> = []
  await using app = await createAppFixture({
    width: 120,
    height: 40,
    args: { sessionID },
    config: { animations: false, tabs: { mode: "off" } },
    fetch: sessionHandler(async (url, req) => {
      if (url.pathname === "/api/experimental/context/inspector") return json({ location, data: inspector })
      if (url.pathname === "/api/experimental/context/read")
        return json({
          location,
          data: {
            file: inspector.files[0],
            content: "# Mission",
            truncated: false,
            outdated: false,
            notice: "",
            entries: [
              {
                handle: "mission://objective",
                section: "Objective",
                text: "Ship the login fix",
                provenance: "person",
                validity: "current",
                pinned: false,
              },
            ],
          },
        })
      if (url.pathname === "/api/experimental/context/pin" && req.method === "POST") {
        pins.push({ body: (await req.json()) as Record<string, unknown>, client: req.headers.get("x-opencode-client") })
        return json({ location, data: [] })
      }
      return undefined
    }),
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("Hello workspace"))
  await app.mockInput.typeText("/explore")
  await app.waitForFrame((frame) => frame.includes("/explore"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("MISSION.md") && frame.includes("Ship the login fix"))
  expect(app.captureCharFrame()).toContain("DECISIONS.md")
  app.mockInput.pressTab()
  await app.renderOnce()
  app.mockInput.pressKey("p")
  await app.waitForFrame(() => pins.length === 1)
  expect(pins[0]?.body).toMatchObject({ sessionID, handle: "mission://objective", pinned: true })
  expect(pins[0]?.client).toBe("tui")
  // Escape steps back from the entries to the files, then closes the explorer.
  app.mockInput.pressEscape()
  await app.renderOnce()
  expect(app.captureCharFrame()).toContain("Ship the login fix")
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("Ship the login fix") && frame.includes("Hello workspace"))
})

test("the inspector shows the session's workspace, and /focus hides it until focus mode is left", async () => {
  const saved: Array<Record<string, unknown>> = []
  const artifactQueries: string[] = []
  await using app = await createAppFixture({
    width: 140,
    height: 40,
    args: { sessionID },
    config: { animations: false, tabs: { mode: "off" } },
    fetch: sessionHandler(async (url, req) => {
      if (url.pathname === "/api/experimental/context/inspector") return json({ location, data: inspector })
      if (url.pathname === "/api/experimental/orchestration/artifacts")
        artifactQueries.push(url.searchParams.get("sessionID") ?? "")
      if (url.pathname === "/api/experimental/orchestration/capabilities")
        return json({
          data: [
            {
              id: "ollama",
              kind: "provider",
              title: "Ollama",
              mode: "local",
              status: "down",
              detail: "down",
              usable: false,
              reason: "not reachable",
            },
          ],
        })
      if (url.pathname === `/api/experimental/session/${sessionID}/view` && req.method === "PUT") {
        const body = (await req.json()) as { state: Record<string, unknown>; revision: number }
        saved.push(body.state)
        return json({ data: { saved: true, record: { sessionID, state: body.state, revision: body.revision + 1 } } })
      }
      return undefined
    }),
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("Hello workspace") && frame.includes("Capabilities"))
  expect(app.captureCharFrame()).toContain("Ollama: not reachable")
  // The session's own artifacts are asked for, not the project's newest.
  expect(artifactQueries).toContain(sessionID)
  expect(app.captureCharFrame()).toContain("Context")
  await app.mockInput.typeText("/focus")
  await app.waitForFrame((frame) => frame.includes("/focus"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => !frame.includes("Capabilities"))
  expect(app.captureCharFrame()).toContain("Hello workspace")
  await app.mockInput.typeText("/focus")
  await app.waitForFrame((frame) => frame.includes("/focus"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("Capabilities"))
})

test("/explore loads the rest of a long file, and a refused correction says so instead of claiming success", async () => {
  const corrections: Array<Record<string, unknown>> = []
  const entry = (n: number) => ({
    handle: `mission://requirement/R${n}`,
    section: "Requirements",
    text: `Requirement number ${n}`,
    provenance: "person",
    validity: "current",
    pinned: false,
  })
  await using app = await createAppFixture({
    width: 120,
    height: 40,
    args: { sessionID },
    config: { animations: false, tabs: { mode: "off" } },
    fetch: sessionHandler(async (url, req) => {
      if (url.pathname === "/api/experimental/context/inspector") return json({ location, data: inspector })
      if (url.pathname === "/api/experimental/context/read") {
        const second = url.searchParams.get("cursor") === "page2"
        return json({
          location,
          data: {
            file: inspector.files[0],
            content: "",
            truncated: !second,
            ...(second ? {} : { nextCursor: "page2" }),
            outdated: false,
            notice: "",
            entries: second ? [entry(2)] : [entry(1)],
          },
        })
      }
      if (url.pathname === "/api/experimental/context/correct" && req.method === "POST") {
        corrections.push((await req.json()) as Record<string, unknown>)
        return json({ location, data: { ok: false, conflict: "the mission changed since you opened it" } })
      }
      return undefined
    }),
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("Hello workspace"))
  await app.mockInput.typeText("/explore")
  await app.waitForFrame((frame) => frame.includes("/explore"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("Requirement number 1") && frame.includes("press m to load"))
  expect(app.captureCharFrame()).not.toContain("Requirement number 2")
  app.mockInput.pressKey("m")
  await app.waitForFrame((frame) => frame.includes("Requirement number 2") && !frame.includes("press m to load"))

  app.mockInput.pressTab()
  await app.renderOnce()
  app.mockInput.pressKey("c")
  await app.renderOnce()
  await app.mockInput.typeText(" (edited)")
  app.mockInput.pressEnter()
  await app.waitForFrame(() => corrections.length === 1)
  expect(corrections[0]).toMatchObject({ sessionID, handle: "mission://requirement/R1" })
  await app.waitForFrame((frame) => frame.includes("Not corrected") && frame.includes("the mission changed"))
  expect(app.captureCharFrame()).not.toContain("Corrected the record")
})
