import { expect, setDefaultTimeout, test } from "bun:test"
import { createAppFixture } from "./fixture/app"

// The first test pays for loading the whole TUI, which can pass 5s on a busy machine.
setDefaultTimeout(30_000)

test("a read the server fails is named on screen until it works, and goes with its dialog", async () => {
  let broken = true
  await using app = await createAppFixture({
    width: 120,
    fetch: (url) => {
      if (url.pathname !== "/api/experimental/versions" || !broken) return undefined
      return Response.json({ _tag: "InternalError", message: "injected" }, { status: 500 })
    },
  })
  const open = async () => {
    await app.mockInput.typeText("/versions")
    await app.waitForFrame((frame) => frame.includes("/versions"), { maxPasses: 100 })
    app.mockInput.pressEnter()
    return app.waitForFrame((frame) => frame.includes("Harness Versions"), { maxPasses: 100 })
  }
  await app.ready
  await app.waitForFrame((frame) => frame.includes("Ask"), { maxPasses: 200 })
  await open()
  await app.waitForFrame((frame) => frame.includes("Could not read versions from the server"), { maxPasses: 100 })
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("Could not read"), { maxPasses: 100 })
  broken = false
  expect(await open()).not.toContain("Could not read")
})

test("a feature that is switched off is not a failed read", async () => {
  const { failedReads, watchedFetch } = await import("../src/util/failed-reads")
  const answers = { off: { status: 503, message: "Context files are off: enable the context_files flag." }, down: { status: 503, message: "The storage is not available" } }
  using server = Bun.serve({
    port: 0,
    fetch: (request) => {
      const { status, message } = answers[new URL(request.url).pathname.split("/").at(-1) as keyof typeof answers]
      return Response.json({ _tag: "ServiceUnavailableError", message }, { status })
    },
  })
  const response = await watchedFetch(`${server.url}api/off`)
  expect(((await response.json()) as { message: string }).message).toContain("context_files")
  await watchedFetch(`${server.url}api/down`)
  expect([...failedReads()]).toContain("down")
  expect([...failedReads()]).not.toContain("off")
})
