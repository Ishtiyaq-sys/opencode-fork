import type { OrchestrationArtifactItemView } from "@opencode/client"
import path from "path"
import { pathToFileURL } from "url"

type Item = Pick<OrchestrationArtifactItemView, "path" | "kind" | "version" | "nodeID" | "sizeBytes" | "statusDetail" | "canonical" | "timeUpdated" | "invalidationReason">

export const size = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(0)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`

const MEANING: Readonly<Record<string, string>> = {
  generated: "Made, not checked",
  verified: "Checked",
  outdated: "Out of date",
  invalid: "Not valid",
  unavailable: "Missing",
}
export const meaning = (status: string) => MEANING[status] ?? status.charAt(0).toUpperCase() + status.slice(1)

export const folderOf = (file: string) => {
  const folder = path.posix.dirname(file)
  return folder === "." ? "Project folder" : folder
}

/** Files of one folder together, in the order the newest file of each comes. */
export const byFolder = <T extends Pick<Item, "path">>(items: ReadonlyArray<T>) => [...Map.groupBy(items, (item) => folderOf(item.path))].map(([folder, files]) => ({ folder, files }))

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

/**
 * The project's artifacts as one self-contained page: no server, no scripts from elsewhere, and nothing sent anywhere. It
 * is what the list held when it was made, and says when that was.
 */
export const page = (input: { readonly title: string; readonly directory: string; readonly items: ReadonlyArray<Item>; readonly now: number }) => {
  const link = (item: Item) => pathToFileURL(path.resolve(input.directory, item.path)).href
  const picture = (item: Item) => (/\.(?:png|jpe?g|gif|webp|svg|avif)$/i.test(item.path) ? `<img loading="lazy" src="${escape(link(item))}" alt="">` : `<span class="type">${escape(path.extname(item.path).slice(1).toUpperCase() || "FILE")}</span>`)
  const card = (item: Item) =>
    `<a class="card" href="${escape(link(item))}" data-status="${escape(item.statusDetail)}" data-text="${escape(`${item.path} ${item.nodeID} ${item.kind}`.toLowerCase())}">${picture(item)}<span class="body"><strong>${escape(path.basename(item.path))}</strong><small>${escape(`Version ${item.version} · ${size(item.sizeBytes)} · by ${item.nodeID}`)}</small>${item.invalidationReason ? `<small>${escape(item.invalidationReason)}</small>` : ""}</span><span class="status ${escape(item.statusDetail)}">${escape(meaning(item.statusDetail))}</span></a>`
  const states = [...new Set(input.items.map((item) => String(item.statusDetail)))]
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${escape(input.title)} · Artifacts</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#f7f7f5,#101113);--card:light-dark(#fff,#191b1f);--text:light-dark(#1b1c1e,#e8e9ec);--soft:light-dark(#62656b,#989ca6);--line:light-dark(#e2e2de,#2a2d33);--good:light-dark(#1d7a45,#7fd39a);--warn:light-dark(#96600a,#e8b45c);--bad:light-dark(#b3261e,#f0908a)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,sans-serif}
main{max-width:1080px;margin:0 auto;padding:40px 20px 80px}h1{font-size:28px;margin:0}h2{font-size:14px;font-weight:600;margin:32px 0 10px;overflow-wrap:anywhere}p,small,h2 span{color:var(--soft)}
form{display:flex;gap:10px;flex-wrap:wrap;margin-top:20px}input,select{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 12px}input{flex:1;min-width:200px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:10px}
.card{display:flex;gap:12px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 12px;color:inherit;text-decoration:none}.card:hover,.card:focus-visible{border-color:var(--soft);outline:none}
.card img,.type{width:44px;height:44px;border-radius:6px;flex:none;object-fit:cover;background:var(--bg)}.type{display:grid;place-items:center;font-size:11px;color:var(--soft);overflow:hidden}
.body{flex:1;min-width:0;display:grid}.body strong{overflow-wrap:anywhere;font-weight:550}small{font-size:12.5px}.status{font-size:12px;color:var(--soft);text-align:right}.verified{color:var(--good)}.outdated{color:var(--warn)}.invalid,.unavailable{color:var(--bad)}[hidden]{display:none!important}
</style></head><body><main>
<h1>${escape(input.title)}</h1>
<p>${input.items.length} file${input.items.length === 1 ? "" : "s"} the agents made here. As of ${escape(new Date(input.now).toLocaleString())}; open it again from the terminal to refresh.</p>
<form onsubmit="return false"><input id="q" type="search" placeholder="Search files" aria-label="Search files"><select id="s" aria-label="Status"><option value="">Every status</option>${states.map((state) => `<option value="${escape(state)}">${escape(meaning(state))}</option>`).join("")}</select></form>
${byFolder(input.items).map((group) => `<section><h2>${escape(group.folder)} <span>${group.files.length}</span></h2><div class="grid">${group.files.map(card).join("")}</div></section>`).join("\n")}
<p id="none" hidden>No file matches.</p>
</main><script>
const q=document.getElementById("q"),s=document.getElementById("s");
const show=()=>{let any=false;for(const section of document.querySelectorAll("section")){let some=false;for(const card of section.querySelectorAll(".card")){const ok=card.dataset.text.includes(q.value.trim().toLowerCase())&&(!s.value||card.dataset.status===s.value);card.hidden=!ok;some||=ok}section.hidden=!some;any||=some}document.getElementById("none").hidden=any};
q.oninput=s.onchange=show;
</script></body></html>`
}
