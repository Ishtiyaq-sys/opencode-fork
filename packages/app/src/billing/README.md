# Billing calculations

Import these modules directly; there is no public package export. Both functions are synchronous and keep no state.

The `/billing` page provides an invoice editor and monthly ledger. It starts with clearly labeled sample invoices and keeps changes only in the current tab. Reloading discards them. It does not require a server connection.

The UI uses the app’s neutral surfaces, shared form controls, tabular amounts, and a compact ledger. The editor and report sit side by side on wide screens and stack on narrow screens. Each currency has its own total.

```ts
import { calculateInvoice, type InvoiceInput } from "./invoice"
import { monthlyInvoiceReport } from "./monthly-report"

const invoices = [
  {
    id: "nov-eur-1",
    issuedOn: "2026-11-02",
    currency: "EUR",
    items: [{ quantity: 1, unitPriceCents: 2500 }],
    taxBasisPoints: 2000,
  },
  {
    id: "nov-usd-1",
    issuedOn: "2026-11-12",
    currency: "USD",
    items: [{ quantity: 2, unitPriceCents: 1250 }],
    taxBasisPoints: 825,
  },
  {
    id: "nov-usd-2",
    issuedOn: "2026-11-30",
    currency: "USD",
    items: [{ quantity: 1, unitPriceCents: 500 }],
  },
] satisfies readonly InvoiceInput[]

calculateInvoice(invoices[1])
// { id: "nov-usd-1", issuedOn: "2026-11-12", currency: "USD",
//   subtotalCents: 2500, taxCents: 206, totalCents: 2706 }

monthlyInvoiceReport(invoices, "2026-11")
// { month: "2026-11", currencies: [
//   { currency: "EUR", invoiceCount: 1, subtotalCents: 2500, taxCents: 500, totalCents: 3000 },
//   { currency: "USD", invoiceCount: 2, subtotalCents: 3000, taxCents: 206, totalCents: 3206 }
// ] }
```

## Rules

- Amounts are integer cents in USD, EUR, or GBP, all two-decimal currencies. There is no FX conversion or combined total across currencies.
- `calculateInvoice` validates every invoice field and calculates subtotal, tax, and total. IDs must not be blank; quantities and unit prices must be nonnegative safe integers. Tax uses integer basis points from 0 through 10000 (100 means 1%), defaults to zero, and rounds half-up once on the invoice subtotal.
- Issue dates must be real Gregorian dates in `YYYY-MM-DD`, with years `0001` through `9999`. Report months must be `YYYY-MM` in the same year range.
- The report selects invoices by the calendar month in `issuedOn`, without timezone conversion. It returns gross issue-date totals, not cash collected or payment status.
- Every supplied invoice is validated, including those outside the requested month. Duplicate IDs anywhere in the input are rejected. Currency groups are sorted ascending by currency code; an empty input or no matches returns `currencies: []`.
- Unsafe invoice amounts or report aggregates throw `RangeError` rather than returning rounded totals.
- The caller must supply already authorized invoices from the same account. These functions do not check ownership or fetch invoices.
- There is no persistence, payment handling, or discount support.
