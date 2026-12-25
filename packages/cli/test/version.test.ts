import { expect, test } from "bun:test"
import { OPENCODE_CHANNEL, OPENCODE_LOCAL, OPENCODE_VERSION } from "../src/version"

test("a source run reports its commit, so a server started on older code counts as another version", async () => {
  const head = (await Bun.$`git rev-parse --short HEAD`.cwd(import.meta.dir).quiet().text()).trim()
  expect(OPENCODE_VERSION).toBe(`local+${head}`)
  // Still a local build for the updater and the web assets.
  expect(OPENCODE_CHANNEL).toBe("local")
  expect(OPENCODE_LOCAL).toBe(true)
})
