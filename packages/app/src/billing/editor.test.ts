import { expect, test } from "bun:test"
import { evaluateDraft, type InvoiceDraft } from "./editor"
import { transition } from "./machine"

const draft: InvoiceDraft = {
  id: "UI-1",
  issuedOn: "2026-11-26",
  currency: "USD",
  tax: "8.25",
  items: [{ quantity: "3", price: "19.99" }],
}

test("converts decimal form values to exact cents and basis points", () => {
  expect(evaluateDraft(draft, [])).toMatchObject({
    valid: true,
    calculated: { subtotalCents: 5997, taxCents: 495, totalCents: 6492 },
  })
  expect(evaluateDraft({ ...draft, items: [{ quantity: "1", price: "0.29" }], tax: "0" }, [])).toMatchObject({
    valid: true,
    calculated: { totalCents: 29 },
  })
})

test.each(["", "-1", "1.001", "1e2", "Infinity"])("rejects malformed price or tax %s", (value) => {
  expect(evaluateDraft({ ...draft, items: [{ quantity: "1", price: value }] }, []).valid).toBe(false)
  expect(evaluateDraft({ ...draft, tax: value }, []).valid).toBe(false)
})

test("rejects duplicate IDs, fractional quantities, invalid dates, and unsafe amounts", () => {
  const result = evaluateDraft(draft, [])

  if (!result.valid) throw new Error("Expected valid fixture")
  expect(evaluateDraft(draft, [result.invoice]).valid).toBe(false)
  expect(evaluateDraft({ ...draft, items: [{ quantity: "0.5", price: "1" }] }, []).valid).toBe(false)
  expect(evaluateDraft({ ...draft, issuedOn: "2026-02-30" }, []).valid).toBe(false)
  expect(evaluateDraft({ ...draft, items: [{ quantity: "1", price: "900719925474099.99" }] }, []).valid).toBe(false)
})

test("submission feedback resets only on an edit or a new submission", () => {
  const initial = { status: "editing" } as const
  expect(transition(initial, { type: "edited" })).toBe(initial)
  const invalid = transition(initial, { type: "submitted", valid: false })
  expect(invalid.status).toBe("invalid")
  expect(transition(invalid, { type: "edited" }).status).toBe("editing")
  const saved = transition(initial, { type: "submitted", valid: true })
  expect(saved.status).toBe("saved")
  expect(transition(saved, { type: "edited" }).status).toBe("editing")
})
