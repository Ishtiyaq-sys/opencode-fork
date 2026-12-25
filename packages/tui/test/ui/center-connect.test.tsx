import { expect, test } from "bun:test"
import { InputRenderable } from "@opentui/core"
import { createAppFixture } from "../fixture/app"
import { directory, json } from "../fixture/tui-client"

test("selected app connects through Activepieces and reports the sign-in page", async () => {
  const location = { directory, project: { id: "project", directory, canonical: directory } }
  const connects: unknown[] = []
  await using setup = await createAppFixture({
    width: 120,
    height: 36,
    config: { animations: false },
    fetch: async (url, request) => {
      if (url.pathname === "/api/experimental/intelligence/apps") return json({ location, data: [{
        id: "gmail", title: "Gmail", category: "communication", state: "available",
        providers: [{ app: "gmail", title: "Gmail", provider: "activepieces", method: "oauth", trust: "verified" }], accounts: [],
      }] })
      if (url.pathname.endsWith("/intelligence/apps/runtime")) return json({ location, data: { installed: true, running: true, origin: "http://localhost:49377", port: 49377, dataDir: "/data", installDir: "/data" } })
      if (url.pathname.endsWith("/intelligence/apps/connect")) {
        connects.push(await request.json())
        return json({ location, data: { ok: true, message: "Opened Activepieces: choose New Connection → Gmail." } })
      }
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.mockInput.typeText("/connections")
  await setup.waitForFrame((frame) => frame.includes("Connected accounts"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Connect an app"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Email & major apps"))
  setup.mockInput.pressArrow("down")
  await setup.renderOnce()
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("All app categories"))
  setup.mockInput.pressKey("m")
  await setup.waitForFrame((frame) => frame.includes("major:true") && frame.includes("Gmail"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Gmail · app connections") && setup.renderer.currentFocusedRenderable instanceof InputRenderable)
  expect(connects).toHaveLength(0)
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Opened Activepieces"))
  expect(connects).toHaveLength(1)
  expect(connects[0]).toMatchObject({ app: "gmail", provider: "activepieces" })
})
