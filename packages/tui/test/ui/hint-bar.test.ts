import { expect, test } from "bun:test"
import { hintKey } from "../../src/ui/hint-bar"

test("a hint names the key a click presses", () => {
  const name = (hint: string) => hintKey(hint)?.name
  expect(name("x/Del Discard")).toBe("x")
  expect(name("1-6/Tab Section")).toBe("tab")
  expect(name("←/→ Backup")).toBe("left")
  expect(name("/ Search")).toBe("/")
  expect(name("enter inspect")).toBe("return")
  expect(hintKey("Shift+S Stop-All")).toEqual({ name: "s", shift: true })
  // Words that are not keys do nothing.
  expect(name("click inspect")).toBeUndefined()
  expect(name("▸ node_1 (coder)")).toBeUndefined()
})
