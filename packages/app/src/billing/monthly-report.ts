/* oxlint-disable anti-slop/no-runtime-typeof -- this function validates its own input and throws a named error for each bad field */
import { calculateInvoice, type InvoiceInput } from "./invoice"

export function monthlyInvoiceReport(invoices: readonly InvoiceInput[], month: string) {
  if (!Array.isArray(invoices)) throw new TypeError("Invoices must be an array")

  if (typeof month !== "string" || month.length !== 7 || !/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new RangeError("month must be YYYY-MM with a year from 0001 to 9999")
  }

  const ids = new Set<string>()

  const currencies = new Map<
    InvoiceInput["currency"],
    {
      currency: InvoiceInput["currency"]
      invoiceCount: number
      subtotalCents: number
      taxCents: number
      totalCents: number
    }
  >()

  Array.from(invoices).forEach((input) => {
    const invoice = calculateInvoice(input)

    if (ids.has(invoice.id)) throw new Error("Duplicate invoice ID")
    ids.add(invoice.id)

    if (invoice.issuedOn.slice(0, 7) !== month) return

    const previous = currencies.get(invoice.currency)

    const group = {
      currency: invoice.currency,
      invoiceCount: (previous?.invoiceCount ?? 0) + 1,
      subtotalCents: (previous?.subtotalCents ?? 0) + invoice.subtotalCents,
      taxCents: (previous?.taxCents ?? 0) + invoice.taxCents,
      totalCents: (previous?.totalCents ?? 0) + invoice.totalCents,
    }

    if (![group.invoiceCount, group.subtotalCents, group.taxCents, group.totalCents].every(Number.isSafeInteger)) {
      throw new RangeError("Monthly invoice totals exceed the safe integer range")
    }

    currencies.set(invoice.currency, group)
  })

  return { month, currencies: [...currencies.values()].sort((a, b) => a.currency.localeCompare(b.currency)) }
}
