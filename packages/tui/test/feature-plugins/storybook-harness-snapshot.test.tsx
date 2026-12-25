import { expect, test } from "bun:test"
import { createAppFixture } from "../fixture/app"
import { tmpdir } from "../fixture/fixture"

test("G1: the harness snapshot story steps through the real chips for each fixture", async () => {
  process.env.OPENCODE_STORY = "harness-snapshot"
  try {
    await using state = await tmpdir()
    await using setup = await createAppFixture({
      width: 110,
      height: 30,
      state: state.path,
      config: { animations: false },
    })
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("1/7 · idle"))
    const step = async (name: string) => {
      setup.mockInput.pressKey("n")
      await setup.waitForFrame((frame) => frame.includes(name))
      return setup.captureCharFrame()
    }
    expect(await step("busy, priced")).toContain("busy · 4 steps in all · 2/3 done · $0.42")
    expect(await step("unpriced model")).toContain("unpriced")
    expect(await step("· helpers")).toContain("$1.00 + $2.75 + unpriced by 3 helpers")
    expect(await step("budget warning")).toContain("82% of the session budget")
    expect(await step("token budget")).toContain("80% of the session token budget")
  } finally {
    delete process.env.OPENCODE_STORY
  }
})
