/* oxlint-disable anti-slop/no-runtime-typeof -- this function validates its own input and throws a named error for each bad field */
export type InvoiceInput = {
  id: string
  issuedOn: string
  currency: "USD" | "EUR" | "GBP"
  items: readonly { quantity: number; unitPriceCents: number }[]
  taxBasisPoints?: number
}

/** USD, EUR and GBP use integer cents. Tax is 0–10000 basis points, rounded half-up once per invoice. */
export function calculateInvoice(input: InvoiceInput) {
  if (typeof input !== "object" || input === null) throw new TypeError("Invoice must be an object")

  if (typeof input.id !== "string" || !input.id.trim()) throw new TypeError("Invoice ID must not be blank")

  if (
    typeof input.issuedOn !== "string" ||
    input.issuedOn.length !== 10 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.issuedOn) ||
    input.issuedOn.startsWith("0000")
  )
    throw new TypeError("Invoice date must be YYYY-MM-DD in years 0001–9999")

  const date = new Date(`${input.issuedOn}T00:00:00Z`)

  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== input.issuedOn)
    throw new TypeError("Invoice date must be a real Gregorian date")

  if (input.currency !== "USD" && input.currency !== "EUR" && input.currency !== "GBP")
    throw new TypeError("Invoice currency must be USD, EUR or GBP")

  if (!Array.isArray(input.items)) throw new TypeError("Invoice items must be an array")

  const taxBasisPoints = input.taxBasisPoints === undefined ? 0 : input.taxBasisPoints

  if (!Number.isSafeInteger(taxBasisPoints) || taxBasisPoints < 0 || taxBasisPoints > 10000)
    throw new RangeError("Tax basis points must be a safe integer between 0 and 10000")

  const subtotal = Array.from(input.items).reduce((sum, item) => {
    if (typeof item !== "object" || item === null) throw new TypeError("Invoice item must be an object")

    if (!Number.isSafeInteger(item.quantity) || item.quantity < 0)
      throw new RangeError("Item quantity must be a nonnegative safe integer")

    if (!Number.isSafeInteger(item.unitPriceCents) || item.unitPriceCents < 0)
      throw new RangeError("Item price must be a nonnegative safe integer in cents")

    return sum + BigInt(item.quantity) * BigInt(item.unitPriceCents)
  }, 0n)

  const tax = (subtotal * BigInt(taxBasisPoints) + 5000n) / 10000n
  const total = subtotal + tax

  if (total > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("Invoice amounts exceed the safe integer range")

  return {
    id: input.id,
    issuedOn: input.issuedOn,
    currency: input.currency,
    subtotalCents: Number(subtotal),
    taxCents: Number(tax),
    totalCents: Number(total),
  }
}
