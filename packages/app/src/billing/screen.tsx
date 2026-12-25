import { A } from "@solidjs/router"
import { Title } from "@solidjs/meta"
import { createMemo, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { Button } from "@opencode/ui/button"
import { TextInput } from "@opencode/ui/text-input"
import { Select } from "@opencode/ui/select"
import { useLanguage } from "@/runtime/i18n/language"
import { calculateInvoice, type InvoiceInput } from "./invoice"
import { evaluateDraft, type InvoiceDraft } from "./editor"
import { transition, type EditorState } from "./machine"
import { monthlyInvoiceReport } from "./monthly-report"
import "./screen.css"

export default function BillingScreen() {
  const language = useLanguage()
  const today = new Date()
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
  const month = date.slice(0, 7)

  const currencies: InvoiceInput["currency"][] = ["USD", "EUR", "GBP"]

  const [state, setState] = createStore<{
    month: string
    editor: EditorState
    draft: InvoiceDraft
    invoices: InvoiceInput[]
  }>({
    month,
    editor: { status: "editing" },
    draft: {
      id: "INV-1004",
      issuedOn: date,
      currency: "USD",
      tax: "8.25",
      items: [{ quantity: "1", price: "125.00" }],
    },
    invoices: [
      {
        id: "SAMPLE-1001",
        issuedOn: `${month}-02`,
        currency: "USD",
        items: [{ quantity: 2, unitPriceCents: 12500 }],
        taxBasisPoints: 825,
      },
      {
        id: "SAMPLE-1002",
        issuedOn: `${month}-12`,
        currency: "EUR",
        items: [{ quantity: 1, unitPriceCents: 85000 }],
        taxBasisPoints: 2000,
      },
      { id: "SAMPLE-1003", issuedOn: `${month}-18`, currency: "USD", items: [{ quantity: 3, unitPriceCents: 7500 }] },
    ],
  })

  const dispatch = (event: Parameters<typeof transition>[1]) => setState("editor", transition(state.editor, event))
  const preview = createMemo(() => evaluateDraft(state.draft, state.invoices))

  const report = createMemo(() => {
    if (!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(state.month)) return

    return monthlyInvoiceReport(state.invoices, state.month)
  })

  const ledger = createMemo(() =>
    state.invoices.filter((invoice) => invoice.issuedOn.slice(0, 7) === state.month).map(calculateInvoice),
  )

  const money = (cents: number, currency: InvoiceInput["currency"]) =>
    new Intl.NumberFormat(language.intl(), { style: "currency", currency }).format(cents / 100)

  return (
    <main class="billing-page" data-scrollable>
      <Title>{language.t("billing.title")} · OpenCode</Title>
      <div class="billing-container">
        <nav class="billing-nav">
          <A href="/">{language.t("billing.back")}</A>
          <span>{language.t("billing.workspace")}</span>
        </nav>
        <header class="billing-heading">
          <div>
            <h1>{language.t("billing.title")}</h1>
            <p>{language.t("billing.subtitle")}</p>
          </div>
          <span class="billing-local">{language.t("billing.workspace")}</span>
        </header>
        <p class="billing-notice">{language.t("billing.notice")}</p>
        <div class="billing-columns">
          <section class="billing-editor" aria-labelledby="billing-new">
            <h2 id="billing-new">{language.t("billing.new")}</h2>
            <form
              onInput={() => dispatch({ type: "edited" })}
              onSubmit={(event) => {
                event.preventDefault()
                const result = preview()
                dispatch({ type: "submitted", valid: result.valid })

                if (!result.valid) return

                setState("invoices", [...state.invoices, result.invoice])
                setState("month", result.invoice.issuedOn.slice(0, 7))
                setState("draft", "id", "")
              }}
            >
              <fieldset>
                <legend>{language.t("billing.details")}</legend>
                <div class="billing-fields">
                  <label for="billing-id">
                    {language.t("billing.id")}
                    <TextInput
                      id="billing-id"
                      required
                      maxlength={80}
                      value={state.draft.id}
                      onInput={(event) => setState("draft", "id", event.currentTarget.value)}
                      appearance="large"
                    />
                  </label>
                  <label for="billing-date">
                    {language.t("billing.date")}
                    <TextInput
                      id="billing-date"
                      type="date"
                      required
                      min="0001-01-01"
                      max="9999-12-31"
                      value={state.draft.issuedOn}
                      onInput={(event) => setState("draft", "issuedOn", event.currentTarget.value)}
                      appearance="large"
                    />
                  </label>
                  <div class="billing-field">
                    <span id="billing-currency">{language.t("billing.currency")}</span>
                    <Select
                      aria-labelledby="billing-currency"
                      options={currencies}
                      current={state.draft.currency}
                      onSelect={(currency) => {
                        if (currency) setState("draft", "currency", currency)
                        dispatch({ type: "edited" })
                      }}
                      appearance="large"
                    />
                  </div>
                  <label for="billing-tax">
                    {language.t("billing.tax")}
                    <TextInput
                      id="billing-tax"
                      inputmode="decimal"
                      required
                      maxlength={20}
                      value={state.draft.tax}
                      onInput={(event) => setState("draft", "tax", event.currentTarget.value)}
                      numeric
                      appearance="large"
                    />
                  </label>
                </div>
              </fieldset>
              <fieldset data-focus-scope>
                <legend>{language.t("billing.items")}</legend>
                <For each={state.draft.items}>
                  {(item, index) => (
                    <div class="billing-item">
                      <label for={`quantity-${index()}`}>
                        {language.t("billing.quantity")}
                        <TextInput
                          id={`quantity-${index()}`}
                          required
                          inputmode="numeric"
                          maxlength={20}
                          value={item.quantity}
                          onInput={(event) =>
                            setState("draft", "items", index(), "quantity", event.currentTarget.value)
                          }
                          numeric
                          appearance="large"
                        />
                      </label>
                      <label for={`price-${index()}`}>
                        {language.t("billing.price")}
                        <TextInput
                          id={`price-${index()}`}
                          required
                          inputmode="decimal"
                          maxlength={24}
                          value={item.price}
                          onInput={(event) => setState("draft", "items", index(), "price", event.currentTarget.value)}
                          numeric
                          appearance="large"
                        />
                      </label>
                      <Button
                        variant="ghost-muted"
                        disabled={state.draft.items.length === 1}
                        aria-label={language.t("billing.remove", { number: index() + 1 })}
                        onClick={() => {
                          setState(
                            "draft",
                            "items",
                            state.draft.items.filter((_, position) => position !== index()),
                          )
                          dispatch({ type: "edited" })
                        }}
                      >
                        ×
                      </Button>
                    </div>
                  )}
                </For>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setState("draft", "items", [...state.draft.items, { quantity: "1", price: "0.00" }])
                    dispatch({ type: "edited" })
                  }}
                >
                  {language.t("billing.addLine")}
                </Button>
              </fieldset>
              <div class="billing-preview" aria-live="polite">
                <Show when={preview().valid && preview()} keyed>
                  {(result) => (
                    <Show when={result.valid && result.calculated} keyed>
                      {(calculated) => (
                        <>
                          <div>
                            <span>{language.t("billing.subtotal")}</span>
                            <bdi>{money(calculated.subtotalCents, calculated.currency)}</bdi>
                          </div>
                          <div>
                            <span>{language.t("billing.taxTotal")}</span>
                            <bdi>{money(calculated.taxCents, calculated.currency)}</bdi>
                          </div>
                          <div class="billing-grand">
                            <span>{language.t("billing.total")}</span>
                            <bdi>{money(calculated.totalCents, calculated.currency)}</bdi>
                          </div>
                        </>
                      )}
                    </Show>
                  )}
                </Show>
                <Show when={!preview().valid}>
                  <p>{language.t("billing.previewHint")}</p>
                </Show>
              </div>
              <p class="billing-fine">{language.t("billing.rounding")}</p>
              <Show when={state.editor.status === "invalid"}>
                <p class="billing-error" role="alert">
                  {language.t("billing.invalid")}
                </p>
              </Show>
              <Show when={state.editor.status === "saved"}>
                <p class="billing-success" role="status">
                  {language.t("billing.saved")}
                </p>
              </Show>
              <Button type="submit" variant="contrast" size="large" class="billing-submit">
                {language.t("billing.save")}
              </Button>
            </form>
          </section>
          <section class="billing-report" aria-labelledby="billing-report-title">
            <div class="billing-report-heading">
              <h2 id="billing-report-title">{language.t("billing.report")}</h2>
              <label for="billing-month">
                <span class="sr-only">{language.t("billing.month")}</span>
                <TextInput
                  id="billing-month"
                  type="month"
                  min="0001-01"
                  max="9999-12"
                  required
                  value={state.month}
                  onInput={(event) => setState("month", event.currentTarget.value)}
                  appearance="large"
                />
              </label>
            </div>
            <p class="billing-fine">{language.t("billing.reportNote")}</p>
            <Show when={report()} fallback={<p role="alert">{language.t("billing.invalidMonth")}</p>}>
              {(report) => (
                <>
                  <div class="billing-summaries">
                    <For each={report().currencies}>
                      {(group) => (
                        <div class="billing-summary">
                          <div class="billing-summary-label">
                            <bdi>{group.currency}</bdi>
                            <span>
                              {language.t("billing.count")}: {group.invoiceCount}
                            </span>
                          </div>
                          <strong>
                            <bdi>{money(group.totalCents, group.currency)}</bdi>
                          </strong>
                          <div class="billing-summary-detail">
                            <span>{language.t("billing.subtotal")}</span>
                            <bdi>{money(group.subtotalCents, group.currency)}</bdi>
                          </div>
                          <div class="billing-summary-detail">
                            <span>{language.t("billing.taxTotal")}</span>
                            <bdi>{money(group.taxCents, group.currency)}</bdi>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                  <Show
                    when={ledger().length}
                    fallback={
                      <div class="billing-empty">
                        <h3>{language.t("billing.empty")}</h3>
                        <p>{language.t("billing.emptyHint")}</p>
                      </div>
                    }
                  >
                    <div class="billing-ledger" data-scrollable>
                      <table>
                        <caption>{language.t("billing.ledger")}</caption>
                        <thead>
                          <tr>
                            <th scope="col">{language.t("billing.id")}</th>
                            <th scope="col">{language.t("billing.date")}</th>
                            <th scope="col">{language.t("billing.amount")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          <For each={ledger()}>
                            {(invoice) => (
                              <tr>
                                <td>
                                  <bdi dir="ltr">{invoice.id}</bdi>
                                </td>
                                <td>
                                  <bdi dir="ltr">{invoice.issuedOn}</bdi>
                                </td>
                                <td>
                                  <bdi>{money(invoice.totalCents, invoice.currency)}</bdi>
                                </td>
                              </tr>
                            )}
                          </For>
                        </tbody>
                      </table>
                    </div>
                  </Show>
                </>
              )}
            </Show>
            <Button
              variant="ghost-muted"
              disabled={!state.invoices.length}
              onClick={() => {
                setState("invoices", [])
                dispatch({ type: "edited" })
              }}
            >
              {language.t("billing.startEmpty")}
            </Button>
          </section>
        </div>
      </div>
    </main>
  )
}
