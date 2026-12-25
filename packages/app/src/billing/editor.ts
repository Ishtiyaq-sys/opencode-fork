import { calculateInvoice, type InvoiceInput } from "./invoice"
import { monthlyInvoiceReport } from "./monthly-report"

export type InvoiceDraft = {
  id: string
  issuedOn: string
  currency: InvoiceInput["currency"]
  tax: string
  items: { quantity: string; price: string }[]
}

export function evaluateDraft(draft: InvoiceDraft, invoices: readonly InvoiceInput[]) {
  if (invoices.some((invoice) => invoice.id === draft.id)) return { valid: false } as const

  if (!/^[0-9]+([.][0-9]{1,2})?$/.test(draft.tax)) return { valid: false } as const

  if (
    !draft.items.length ||
    draft.items.some((item) => !/^[0-9]+$/.test(item.quantity) || !/^[0-9]+([.][0-9]{1,2})?$/.test(item.price))
  ) {
    return { valid: false } as const
  }

  const invoice: InvoiceInput = {
    id: draft.id,
    issuedOn: draft.issuedOn,
    currency: draft.currency,
    taxBasisPoints: decimalUnits(draft.tax),
    items: draft.items.map((item) => ({ quantity: Number(item.quantity), unitPriceCents: decimalUnits(item.price) })),
  }

  try {
    const calculated = calculateInvoice(invoice)
    monthlyInvoiceReport([...invoices, invoice], invoice.issuedOn.slice(0, 7))

    return { valid: true, invoice, calculated } as const
  } catch {
    return { valid: false } as const
  }
}

function decimalUnits(value: string) {
  const parts = value.split(".")

  return Number(BigInt(parts[0]) * 100n + BigInt((parts[1] ?? "").padEnd(2, "0")))
}
