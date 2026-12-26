import { test } from "bun:test"
import { createAppFixture } from "./fixture/app"

const open = async (app: Awaited<ReturnType<typeof createAppFixture>>, command: string) => {
  await app.mockInput.typeText(command)
  await app.waitForFrame((frame) => frame.includes(command))
  app.mockInput.pressEnter()
}

test("/safety and /harness show each description whole on a wide terminal", async () => {
  await using app = await createAppFixture({ width: 160, height: 44, fetch: async () => undefined })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await open(app, "/safety")
  await app.waitForFrame((frame) =>
    frame.includes("Track each part of a multi-part request and remind once when one is left open"),
  )
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("Safety switches"))
  await open(app, "/harness")
  await app.waitForFrame((frame) => frame.includes("add your own endpoint, set or remove keys (/add-model)"))
}, 30_000)
