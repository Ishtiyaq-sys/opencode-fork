import { describe, expect, test } from "bun:test"
import { calculateInvoice, type InvoiceInput } from "./invoice"

const invoice: InvoiceInput = {
  id: " inv-1 ",
  issuedOn: "2024-02-29",
  currency: "USD",
  items: [
    { quantity: 2, unitPriceCents: 199 },
    { quantity: 3, unitPriceCents: 101 },
  ],
  taxBasisPoints: 825,
}

describe("calculateInvoice", () => {
  test("calculates cents and preserves the supplied identity and civil date", () => {
    expect(calculateInvoice(invoice)).toEqual({
      id: " inv-1 ",
      issuedOn: "2024-02-29",
      currency: "USD",
      subtotalCents: 701,
      taxCents: 58,
      totalCents: 759,
    })
  })

  test("rounds tax once per invoice rather than once per line", () => {
    expect(
      calculateInvoice({
        ...invoice,
        items: [
          { quantity: 1, unitPriceCents: 1 },
          { quantity: 1, unitPriceCents: 1 },
        ],
        taxBasisPoints: 5000,
      }),
    ).toMatchObject({ subtotalCents: 2, taxCents: 1, totalCents: 3 })
  })

  test.each([
    { cents: 4999, rate: 1, tax: 0, total: 4999 },
    { cents: 5000, rate: 1, tax: 1, total: 5001 },
    { cents: 5001, rate: 1, tax: 1, total: 5002 },
    { cents: 4503599627364999, rate: 9999, tax: 4503149267402263, total: 9006748894767262 },
    { cents: 4503599627365000, rate: 9999, tax: 4503149267402264, total: 9006748894767264 },
    { cents: 4503599627365001, rate: 9999, tax: 4503149267402264, total: 9006748894767265 },
    { cents: 37, rate: 10000, tax: 37, total: 74 },
    { cents: Number.MAX_SAFE_INTEGER, rate: 0, tax: 0, total: Number.MAX_SAFE_INTEGER },
  ])("rounds $cents cents at $rate basis points exactly", (row) => {
    expect(
      calculateInvoice({
        ...invoice,
        items: [{ quantity: 1, unitPriceCents: row.cents }],
        taxBasisPoints: row.rate,
      }),
    ).toMatchObject({ subtotalCents: row.cents, taxCents: row.tax, totalCents: row.total })
  })

  test.each([
    { items: [] },
    { items: [{ quantity: 0, unitPriceCents: Number.MAX_SAFE_INTEGER }] },
    { items: [{ quantity: Number.MAX_SAFE_INTEGER, unitPriceCents: 0 }] },
  ])("accepts zero-value items %j", (row) => {
    expect(calculateInvoice({ ...invoice, items: row.items })).toMatchObject({
      subtotalCents: 0,
      taxCents: 0,
      totalCents: 0,
    })
  })

  test("defaults omitted tax to zero", () => {
    expect(calculateInvoice({ ...invoice, taxBasisPoints: undefined })).toMatchObject({
      subtotalCents: 701,
      taxCents: 0,
      totalCents: 701,
    })
  })

  test.each(["0001-01-01", "0096-02-29", "0400-02-29", "2000-02-29", "9999-12-31"])(
    "accepts Gregorian date %s without normalizing it",
    (issuedOn) => {
      expect(calculateInvoice({ ...invoice, issuedOn }).issuedOn).toBe(issuedOn)
    },
  )

  test.each([
    "0000-01-01",
    "10000-01-01",
    "0100-02-29",
    "1900-02-29",
    "2023-02-29",
    "2024-02-30",
    "2024-04-31",
    "2024-00-01",
    "2024-13-01",
    "2024-01-00",
    "2024-01-32",
    "2024-2-01",
    "2024-02-1",
    "2024-02-29T00:00:00Z",
    "2024-02-29\n",
    " 2024-02-29",
    "",
  ])("rejects invalid issuedOn %j", (issuedOn) => {
    expect(() => calculateInvoice({ ...invoice, issuedOn })).toThrow()
  })

  test.each([-1, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid item number %s in either field",
    (value) => {
      expect(() => calculateInvoice({ ...invoice, items: [{ quantity: value, unitPriceCents: 1 }] })).toThrow()
      expect(() => calculateInvoice({ ...invoice, items: [{ quantity: 1, unitPriceCents: value }] })).toThrow()
    },
  )

  test.each([-1, 10001, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid tax basis points %s",
    (taxBasisPoints) => {
      expect(() => calculateInvoice({ ...invoice, taxBasisPoints })).toThrow()
    },
  )

  test.each([
    { id: "" },
    { id: " \t\n" },
    { id: null },
    { currency: "CAD" },
    { currency: "usd" },
    { currency: "" },
    { currency: null },
    { issuedOn: null },
    { items: null },
    { items: [null] },
    { items: [{ quantity: "1", unitPriceCents: 1 }] },
    { items: [{ quantity: 1, unitPriceCents: "1" }] },
    { taxBasisPoints: null },
  ])("rejects invalid boundary data %j", (patch) => {
    expect(() => {
      // @ts-expect-error Deliberately pass malformed runtime data to the validation boundary.
      calculateInvoice({ ...invoice, ...patch })
    }).toThrow()
  })

  test.each([
    { name: "product", items: [{ quantity: Number.MAX_SAFE_INTEGER, unitPriceCents: 2 }], taxBasisPoints: 0 },
    {
      name: "subtotal",
      items: [
        { quantity: 1, unitPriceCents: Number.MAX_SAFE_INTEGER },
        { quantity: 1, unitPriceCents: 1 },
      ],
      taxBasisPoints: 0,
    },
    { name: "final total", items: [{ quantity: 1, unitPriceCents: Number.MAX_SAFE_INTEGER }], taxBasisPoints: 1 },
  ])("rejects an unsafe $name with RangeError", (row) => {
    expect(() => calculateInvoice({ ...invoice, items: row.items, taxBasisPoints: row.taxBasisPoints })).toThrow(
      RangeError,
    )
  })
})
