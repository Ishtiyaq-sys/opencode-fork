import { expect, test } from "bun:test"
import { QuoteCheck } from "@opencode/core/quote-check"

const source = "Revenue grew 12% in Q3. However, costs rose 20%."

test("passes only an exact quote at its stated range", () => {
  expect(QuoteCheck.verify(source, { text: "grew 12%", start: 8, end: 16 })).toEqual({ ok: true })
  expect(QuoteCheck.verify(source, { text: "grew 12%", start: 9, end: 17 })).toEqual({ ok: false, reason: "moved", foundAt: 8 })
  expect(QuoteCheck.verify(source, { text: "grew 21%", start: 8, end: 16 })).toEqual({ ok: false, reason: "absent" })
  expect(QuoteCheck.verify(source, { text: "x", start: 40, end: 999 })).toEqual({ ok: false, reason: "range" })
  expect(QuoteCheck.verify(source, { text: "", start: 3, end: 4 })).toEqual({ ok: false, reason: "mismatch" })
})

test("audit lists the failed quotes and sends contrast paragraphs to review", () => {
  const good = { paragraph: "Revenue grew.", quote: { text: "grew 12%", start: 8, end: 16 } }
  const bad = { paragraph: "Costs fell, however profit rose.", quote: { text: "costs fell", start: 24, end: 34 } }
  const result = QuoteCheck.audit(source, [good, bad])
  expect(result.failed.map((item) => item.quote.text)).toEqual(["costs fell"])
  expect(result.review).toEqual([bad.quote])
})
