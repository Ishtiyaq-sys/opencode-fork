import { describe, expect, test } from "bun:test"
import type { InvoiceInput } from "./invoice"
import { monthlyInvoiceReport } from "./monthly-report"

const invoice: InvoiceInput = {
  id: "inv-1",
  issuedOn: "2023-12-01",
  currency: "USD",
  items: [{ quantity: 1, unitPriceCents: 1 }],
  taxBasisPoints: 5000,
}

describe("monthlyInvoiceReport", () => {
  test("aggregates calculated invoices separately by currency in ascending order", () => {
    const invoices: readonly InvoiceInput[] = [
      { ...invoice, id: "usd-half", issuedOn: "2023-12-31" },
      { ...invoice, id: "gbp", currency: "GBP", items: [{ quantity: 3, unitPriceCents: 100 }], taxBasisPoints: 2000 },
      { ...invoice, id: "eur-empty", currency: "EUR", items: [] },
      {
        ...invoice,
        id: "usd-lines",
        items: [
          { quantity: 2, unitPriceCents: 199 },
          { quantity: 3, unitPriceCents: 101 },
        ],
        taxBasisPoints: 825,
      },
      { ...invoice, id: "eur", currency: "EUR", items: [{ quantity: 2, unitPriceCents: 250 }], taxBasisPoints: 1000 },
      { ...invoice, id: "previous", issuedOn: "2023-11-30" },
      { ...invoice, id: "next", issuedOn: "2024-01-01" },
    ]

    expect(monthlyInvoiceReport(invoices, "2023-12")).toEqual({
      month: "2023-12",
      currencies: [
        { currency: "EUR", invoiceCount: 2, subtotalCents: 500, taxCents: 50, totalCents: 550 },
        { currency: "GBP", invoiceCount: 1, subtotalCents: 300, taxCents: 60, totalCents: 360 },
        { currency: "USD", invoiceCount: 2, subtotalCents: 702, taxCents: 59, totalCents: 761 },
      ],
    })
  })

  test.each([
    { month: "2023-12", dates: ["2023-12-01", "2023-12-31", "2024-01-01"], count: 2 },
    { month: "2024-01", dates: ["2023-12-31", "2024-01-01", "2024-02-01"], count: 1 },
    { month: "2024-02", dates: ["2024-01-31", "2024-02-29", "2024-03-01"], count: 1 },
    { month: "0001-01", dates: ["0001-01-01", "0001-02-01"], count: 1 },
    { month: "9999-12", dates: ["9999-11-30", "9999-12-31"], count: 1 },
  ])("uses civil month boundaries for $month", (row) => {
    expect(
      monthlyInvoiceReport(
        row.dates.map((issuedOn, index) => ({ ...invoice, id: String(index), issuedOn })),
        row.month,
      ),
    ).toEqual({
      month: row.month,
      currencies: [
        {
          currency: "USD",
          invoiceCount: row.count,
          subtotalCents: row.count,
          taxCents: row.count,
          totalCents: row.count * 2,
        },
      ],
    })
  })

  test.each([{ invoices: [] }, { invoices: [invoice] }])(
    "returns no currency groups when nothing matches: %j",
    (row) => {
      expect(monthlyInvoiceReport(row.invoices, "2024-02")).toEqual({ month: "2024-02", currencies: [] })
    },
  )

  test("keeps a group for an invoice with no items", () => {
    expect(monthlyInvoiceReport([{ ...invoice, items: [] }], "2023-12")).toEqual({
      month: "2023-12",
      currencies: [{ currency: "USD", invoiceCount: 1, subtotalCents: 0, taxCents: 0, totalCents: 0 }],
    })
  })

  test.each(["", "0000-01", "10000-01", "2024-00", "2024-13", "2024-1", "2024-01-01", "2024-01\n", " 2024-01"])(
    "rejects invalid month %j even for an empty list",
    (month) => {
      expect(() => monthlyInvoiceReport([], month)).toThrow()
    },
  )

  test.each([{ invoices: {} }, { invoices: 123 }, { invoices: null }, { invoices: "" }])(
    "rejects malformed invoice collections %j",
    (row) => {
      const invoices: unknown = row.invoices
      // SAFETY: Deliberately bypass the static type to test rejection of malformed runtime collections.
      expect(() => monthlyInvoiceReport(invoices as readonly InvoiceInput[], "2023-12")).toThrow()
    },
  )

  test.each([
    { month: "2023-12", issuedOn: "2023-12-31", currency: "USD" as const },
    { month: "2023-12", issuedOn: "2024-01-01", currency: "EUR" as const },
    { month: "2025-01", issuedOn: "2024-01-01", currency: "USD" as const },
  ])("rejects duplicate IDs across the whole input: %j", (row) => {
    expect(() =>
      monthlyInvoiceReport([invoice, { ...invoice, issuedOn: row.issuedOn, currency: row.currency }], row.month),
    ).toThrow()
  })

  test.each([
    { issuedOn: "2024-02-30" },
    { issuedOn: "2024-01-01", items: [{ quantity: -1, unitPriceCents: 1 }] },
    { issuedOn: "2024-01-01", taxBasisPoints: 10001 },
  ])("validates out-of-month invoices through the calculator: %j", (patch) => {
    expect(() => monthlyInvoiceReport([invoice, { ...invoice, id: "outside", ...patch }], "2023-12")).toThrow()
  })

  test("rejects unsafe out-of-month calculations with RangeError", () => {
    expect(() =>
      monthlyInvoiceReport(
        [{ ...invoice, items: [{ quantity: 2, unitPriceCents: Number.MAX_SAFE_INTEGER }] }],
        "2024-01",
      ),
    ).toThrow(RangeError)
  })

  test.each([
    { name: "subtotal", first: Number.MAX_SAFE_INTEGER, second: 1, rate: 0 },
    { name: "total only", first: 3002399751580331, second: 3002399751580331, rate: 10000 },
  ])("rejects unsafe aggregate $name with RangeError", (row) => {
    expect(() =>
      monthlyInvoiceReport(
        [
          { ...invoice, items: [{ quantity: 1, unitPriceCents: row.first }], taxBasisPoints: row.rate },
          { ...invoice, id: "inv-2", items: [{ quantity: 1, unitPriceCents: row.second }], taxBasisPoints: row.rate },
        ],
        "2023-12",
      ),
    ).toThrow(RangeError)
  })

  test("does not combine safe amounts from different currencies", () => {
    expect(
      monthlyInvoiceReport(
        [
          { ...invoice, items: [{ quantity: 1, unitPriceCents: Number.MAX_SAFE_INTEGER }], taxBasisPoints: 0 },
          {
            ...invoice,
            id: "eur",
            currency: "EUR",
            items: [{ quantity: 1, unitPriceCents: Number.MAX_SAFE_INTEGER }],
            taxBasisPoints: 0,
          },
        ],
        "2023-12",
      ),
    ).toEqual({
      month: "2023-12",
      currencies: [
        {
          currency: "EUR",
          invoiceCount: 1,
          subtotalCents: Number.MAX_SAFE_INTEGER,
          taxCents: 0,
          totalCents: Number.MAX_SAFE_INTEGER,
        },
        {
          currency: "USD",
          invoiceCount: 1,
          subtotalCents: Number.MAX_SAFE_INTEGER,
          taxCents: 0,
          totalCents: Number.MAX_SAFE_INTEGER,
        },
      ],
    })
  })
})
