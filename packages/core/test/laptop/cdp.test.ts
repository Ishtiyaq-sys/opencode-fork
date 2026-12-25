import { describe, expect } from "bun:test"
import { LaptopCdp } from "@opencode/core/orchestration/laptop/cdp"
import { Effect, Layer } from "effect"
import { testEffect } from "../lib/effect"

// A real headless browser drives these tests, so they run on the live clock.
const it = testEffect(Layer.empty)
const chrome = LaptopCdp.executable()

const FORM = `data:text/html,${encodeURIComponent(`<!doctype html><title>start</title>
<form onsubmit="event.preventDefault()">
  <label for="email">Email</label><input id="email" type="email">
  <button type="button" onclick="document.title = 'subscribed:' + document.getElementById('email').value">Subscribe</button>
</form>`)}`

describe.skipIf(chrome === undefined)("L2 browser control by element name (H4.2.3)", () => {
  it.live("fills and submits a form by role and accessible name, with no pixel coordinates", () =>
    Effect.gen(function* () {
      const browser = yield* LaptopCdp.launch()
      yield* browser.navigate(FORM)
      const elements = yield* browser.snapshot()
      const email = LaptopCdp.find(elements, "textbox", "Email")
      const button = LaptopCdp.find(elements, "button", "Subscribe")
      expect(email).toBeDefined()
      expect(button).toBeDefined()
      yield* browser.fill(email!.ref, "ada@example.com")
      yield* browser.click(button!.ref)
      expect(yield* browser.evaluate("document.title")).toBe("subscribed:ada@example.com")
      const after = yield* browser.snapshot()
      expect(LaptopCdp.find(after, "textbox", "Email")?.value).toBe("ada@example.com")
    }),
  )

  it.live("an unknown element reference is a typed failure", () =>
    Effect.gen(function* () {
      const browser = yield* LaptopCdp.launch()
      yield* browser.navigate(FORM)
      const exit = yield* Effect.exit(browser.click("ax-999999"))
      expect(exit._tag).toBe("Failure")
    }),
  )
})
