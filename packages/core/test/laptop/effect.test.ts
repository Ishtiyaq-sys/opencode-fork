import { expect, test } from "bun:test"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { LaptopChange } from "@opencode/core/orchestration/laptop/change"
import { LaptopEffect } from "@opencode/core/orchestration/laptop/effect"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"

const image = (paint: (x: number, y: number) => number): LaptopChange.RgbaImage => {
  const data = new Uint8Array(400 * 400 * 4)
  for (let y = 0; y < 400; y++) for (let x = 0; x < 400; x++) data.fill(paint(x, y), (y * 400 + x) * 4, (y * 400 + x) * 4 + 4)
  return { width: 400, height: 400, data }
}
const blank = image(() => 0)
const window = (x: number) => (x > 50 ? 255 : 0)
const cursor = (x: number, y: number) => (x < 2 && y < 16 ? 255 : 0)
const look = (frames: ReadonlyArray<LaptopChange.RgbaImage | "gone">, after: ReadonlyArray<string> = []) => {
  let at = 0
  let worlds = 0
  return Effect.runPromise(
    LaptopEffect.observe(Effect.succeed("clicked"), {
      before: path.join(os.tmpdir(), `effect-${crypto.randomUUID()}.png`),
      capture: (file) => {
        const frame = frames[Math.min(at++, frames.length - 1)]!
        return frame === "gone" ? Effect.fail(new LaptopVision.VisionError({ message: "no screen" })) : LaptopChange.writePng(file, frame)
      },
      world: () => Effect.succeed({ windows: worlds++ === 0 ? [] : after.map((title) => ({ id: title, title })) }),
    }),
  )
}

test("an action says whether the screen changed, and a blinking cursor is not a change", async () => {
  const changed = image(window)
  expect((await look([blank, changed, changed])).outcome.effect).toBe("changed")
  expect((await look([blank, blank, blank])).outcome.effect).toBe("none")
  expect((await look([blank, image(cursor), image(cursor)])).outcome.effect).toBe("none")
  const unseen = await look(["gone"])
  expect([unseen.value, unseen.outcome.effect]).toEqual(["clicked", "unseen"])
})

test("a dialog that opens is named, and a sign-in is left to the person", async () => {
  const { outcome } = await look([blank], ["Authentication required"])
  expect(outcome.effect).toBe("slight")
  expect(LaptopEffect.describe(outcome)).toContain('"Authentication required". Hand it to the person')
})

test("the same miss is refused the third time; an effect in between starts the count again", () => {
  const miss: LaptopEffect.Outcome = { effect: "none", ratio: 0, elapsedMs: 1, dialogs: [] }
  const click = { x: 1, y: 1 }
  const twice = [miss, miss].reduce((memory, outcome) => LaptopEffect.remember(memory, click, outcome, undefined), LaptopEffect.start)
  expect(LaptopEffect.admit(LaptopEffect.remember(LaptopEffect.start, click, miss, undefined), click)).toBeUndefined()
  expect(LaptopEffect.admit(twice, click)).toStartWith("Refused")
  expect(LaptopEffect.admit(twice, { x: 2, y: 2 })).toBeUndefined()
  expect(LaptopEffect.admit(LaptopEffect.remember(twice, { x: 2, y: 2 }, { ...miss, effect: "changed" }, undefined), click)).toBeUndefined()
})
