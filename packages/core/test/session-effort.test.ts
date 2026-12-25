import { expect, test } from "bun:test"
import { Model } from "@opencode/core/model"
import { SessionContext } from "@opencode/core/session/context"

const id = (value: string) => Model.VariantID.make(value)
const variants = ["low", "medium", "high"].map((value) => ({ id: id(value) }))

test("raises one level, picks the top when none is selected, and stops at the top", () => {
  expect(SessionContext.higherVariant(variants, id("low"))).toBe(id("medium"))
  expect(SessionContext.higherVariant(variants, id("medium"))).toBe(id("high"))
  expect(SessionContext.higherVariant(variants, id("high"))).toBeUndefined()
  expect(SessionContext.higherVariant(variants, undefined)).toBe(id("high"))
  expect(SessionContext.higherVariant([], undefined)).toBeUndefined()
})
