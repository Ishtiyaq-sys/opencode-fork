import { expect, test } from "bun:test"
import { InputRenderable } from "@opentui/core"
import { levelOf, LEVELS } from "../src/feature-plugins/system/view"
import { createAppFixture } from "./fixture/app"

test("/view writes the settings of the level picked, and names the level they add up to", async () => {
  expect(levelOf(undefined)).toBe("normal")
  expect(levelOf({ verbosity: "high" })).toBeUndefined()
  await using setup = await createAppFixture({ config: { animations: false, session: { scrollbar: true } } })
  await setup.waitForFrame((frame) => frame.includes("commands"))
  for (const level of ["expert", "simple", "normal"] as const) {
    await setup.mockInput.typeText("/view")
    await setup.waitForFrame((frame) => frame.includes("Choose the view"))
    setup.mockInput.pressEnter()
    await setup.waitForFrame(
      (frame) => frame.includes("Linear: off") && setup.renderer.currentFocusedRenderable instanceof InputRenderable,
    )
    await setup.mockInput.typeText(level)
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => new RegExp(`${level} view on`, "i").test(frame))
    expect(setup.config().session).toEqual({ scrollbar: true, ...LEVELS[level] })
    expect(levelOf(setup.config().session)).toBe(level)
  }
})
