import { A } from "@solidjs/router"
import { Title } from "@solidjs/meta"
import { For, createMemo, createSignal, onMount } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { healthCsv, healthReport, initialHealthState, loadHealthState, storageKey, type HealthState } from "./data"
import "./screen.css"

const labels = ["build", "tests", "review", "docs"] as const

export default function DashboardScreen() {
  const language = useLanguage()
  const [state, setState] = createSignal<HealthState>(initialHealthState)
  const completed = createMemo(() => healthReport(state()).filter((row) => row.status === "complete").length)

  const save = (next: HealthState) => {
    setState(next)

    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {}
  }

  onMount(() => { try { setState(loadHealthState(localStorage.getItem(storageKey))) } catch { setState(initialHealthState) } })
  const download = () => { const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([healthCsv(state())], { type: "text/csv" })); link.download = "project-health.csv"; link.click(); URL.revokeObjectURL(link.href) }

  return <main class="health-page" data-scrollable><Title>{language.t("health.title")} · OpenCode</Title><div class="health-container"><nav><A href="/">{language.t("health.back")}</A></nav><header><div><p class="health-eyebrow">{language.t("health.eyebrow")}</p><h1>{language.t("health.title")}</h1><p>{language.t("health.subtitle")}</p></div><button type="button" onClick={download}>{language.t("health.download")}</button></header><p class="health-note" role="note">{language.t("health.note")}</p><section class="health-summary" aria-labelledby="health-summary"><div><p id="health-summary">{language.t("health.score")}</p><strong>{completed()} / {labels.length}</strong><span>{language.t("health.scoreDescription")}</span></div><div class="health-bars" aria-label={language.t("health.chartDescription")}><For each={labels}>{(name) => <div class="health-bar"><span>{language.t("health.check." + name)}</span><i classList={{ complete: state().checks[name] }} /></div>}</For></div></section><section classList={{ "health-checks": true, compact: state().compact }} aria-labelledby="health-checks"><div class="health-section-title"><h2 id="health-checks">{language.t("health.checks")}</h2><label><input type="checkbox" checked={state().compact} onChange={(event) => save({ ...state(), compact: event.currentTarget.checked })} /> {language.t("health.compact")}</label></div><For each={labels}>{(name) => <label class="health-check"><input type="checkbox" checked={state().checks[name]} onChange={(event) => save({ ...state(), checks: { ...state().checks, [name]: event.currentTarget.checked } })} /><span><b>{language.t("health.check." + name)}</b><small>{language.t("health.description." + name)}</small></span><em classList={{ complete: state().checks[name] }}>{state().checks[name] ? language.t("health.complete") : language.t("health.attention")}</em></label>}</For></section><section class="health-table"><h2>{language.t("health.table")}</h2><table><thead><tr><th>{language.t("health.tableCheck")}</th><th>{language.t("health.tableStatus")}</th></tr></thead><tbody><For each={healthReport(state())}>{(row) => <tr><td>{language.t("health.check." + row.check)}</td><td>{row.status === "complete" ? language.t("health.complete") : language.t("health.attention")}</td></tr>}</For></tbody></table></section></div></main>
}
