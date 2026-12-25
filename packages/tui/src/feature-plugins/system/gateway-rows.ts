import type { GatewayAccount, GatewayStatus, GatewayUsage, GatewayUsageRow } from "@opencode/client"
import type { Row, RowAction } from "./center-model"

const NAMES: Record<string, string> = { claude: "Claude Code", codex: "ChatGPT / Codex", antigravity: "Google Antigravity", github: "GitHub Copilot", kilocode: "Kilo Code", gemini: "Gemini API" }
export const providerName = (id: string) => NAMES[id] ?? id

const METHOD = {
  signin: { group: "Add an account: sign in", how: "Opens the browser. The models of the account appear in /models." },
  key: { group: "Add an account: API key", how: "Paste the key once; it is checked and kept in the gateway." },
  session: { group: "Add an account: web session", how: "Uses the session cookie or token of the provider's site." },
  server: { group: "Add a server of your own", how: "Give the address it answers at." },
} as const

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`
const large = (value: number | string) => Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(Number(value))
const healthy = (account: GatewayAccount) => ["active", "success", "unknown"].includes(account.status) && !account.problem

const SETUP: RowAction = { key: "enter", label: "Set it up for me", action: { kind: "gateway.setup" } }
const REMOTE: RowAction = { key: "u", label: "Use one on another computer…", action: { kind: "gateway.remote" } }

function serviceRow(status: GatewayStatus): Row {
  const base = { id: "gateway", group: "OmniRoute gateway" }
  const facts: Array<readonly [string, string]> = [
    ["Address", status.url],
    ...(status.version ? [["Version", `${status.version}${status.managed ? " (installed by OpenCode)" : ""}`] as const] : []),
    ["Background service", status.kept ? "starts with OpenCode and comes back if it stops" : "off: it runs only when you start it"],
    ["Accounts", "yours to choose; each provider's own terms apply"],
  ]
  if (status.task?.running)
    return { ...base, title: `${status.task.step}…`, tone: "warn", detail: [["", "You can leave this page; it goes on by itself."], ...facts], actions: [] }
  const failed: ReadonlyArray<readonly [string, string]> = status.task?.error ? [["Last attempt", status.task.error]] : status.problem ? [["Problem", status.problem]] : []
  if (status.state === "missing")
    return {
      ...base,
      title: "One sign-in place for all your AI accounts: not set up yet",
      tone: failed.length ? "error" : "base",
      detail: [...failed, ["", "OpenCode installs it, starts it on this computer only, and connects itself. Then you add accounts and their models appear in /models."], ["Needs", "Node.js 22.22.2 or later, and about 2.5 GB of disk"]],
      actions: [SETUP, REMOTE],
    }
  if (status.state === "conflict") return { ...base, title: "Its port is used by another program", tone: "error", detail: [...failed, ...facts], actions: [REMOTE] }
  if (status.state === "stopped")
    return { ...base, title: "Installed, not running", tone: failed.length ? "error" : "warn", detail: [...failed, ...facts], actions: [{ ...SETUP, label: "Start it" }, REMOTE] }
  const outdated = status.managed && status.version !== status.tested
  const local = status.state === "running"
  const unlinked = local && !status.keySaved
  return {
    ...base,
    title: status.problem ? "Running, but it cannot be managed" : unlinked ? "Running, not connected to OpenCode yet" : `${local ? "Running" : "Connected to another computer"} · ${plural(status.models, "model")} in /models`,
    tone: status.problem ? "error" : unlinked || status.exposed ? "warn" : "ok",
    detail: [
      ...failed,
      ...facts,
      ...(status.exposed ? [["Open to your network", "Other devices can reach it. Restart it here (r) and it listens on this computer only."] as const] : []),
      ...(local ? [] : [["Accounts", `Managed on that computer: ${status.url}`] as const]),
    ],
    actions: [
      ...(unlinked ? [{ ...SETUP, label: "Connect it" }] : [{ key: "enter", label: "Choose a model", action: { kind: "command", id: "model.list" } } as const]),
      { key: "l", label: "Refresh the model list", action: { kind: "gateway.refresh" } },
      ...(local
        ? ([
            { key: "r", label: "Restart", action: { kind: "gateway.service", action: "restart" }, confirm: `Restart OmniRoute? Requests that are running through it now will fail.${status.exposed ? " It will then answer only this computer, so other devices that use it lose access." : ""}` },
            { key: "s", label: "Stop", action: { kind: "gateway.service", action: "stop" }, confirm: "Stop OmniRoute? Its models stop working until you start it again." },
            { key: "o", label: "Open its own dashboard", action: { kind: "open", url: status.url } },
          ] as const)
        : []),
      ...(outdated ? [{ key: "g", label: `Update to ${status.tested}`, action: { kind: "gateway.service", action: "upgrade" }, confirm: "Update OmniRoute? A backup is made first, and the old version comes back if the new one does not start." } as const] : []),
      REMOTE,
    ],
  }
}

const accountRow = (usage?: GatewayUsage) => (account: GatewayAccount): Row => {
  const quotas = (usage?.quotas ?? []).filter((quota) => quota.account === `${account.name} (${account.provider})`)
  const least = quotas.toSorted((a, b) => a.remainingPct - b.remainingPct)[0]
  const low = least && least.remainingPct < 15 ? `${least.remainingPct}% left` : undefined
  return {
    id: `account-${account.id}`,
    title: `${providerName(account.provider)}: ${account.name}`,
    group: "Your accounts",
    hint: !account.active ? "paused" : !healthy(account) ? account.status : (low ?? "working"),
    tone: !account.active ? "muted" : healthy(account) && !low ? "ok" : "warn",
    detail: [
      ["Provider", account.provider],
      ["Signed in with", account.method],
      ...(account.plan ? [["Plan", account.plan] as const] : []),
      ...(account.checkedAt ? [["Last checked", new Date(account.checkedAt).toLocaleString()] as const] : []),
      ...(account.problem ? [["Problem", account.problem] as const] : []),
      ...quotas.map((quota) => [`Left, ${quota.window}`, `${quota.remainingPct}%${quota.resetAt ? `, resets ${new Date(quota.resetAt).toLocaleString()}` : ""}`] as const),
    ],
    actions: [
      { key: "enter", label: "Check it now", action: { kind: "gateway.account", id: account.id, action: "test" } },
      account.active
        ? { key: "p", label: "Pause", action: { kind: "gateway.account", id: account.id, action: "disable" } }
        : { key: "p", label: "Use it again", action: { kind: "gateway.account", id: account.id, action: "enable" } },
      { key: "x", label: "Remove", action: { kind: "gateway.account", id: account.id, action: "remove" }, confirm: `Remove ${account.name}? OmniRoute deletes its stored sign-in, and the models only this account offers leave /models.` },
    ],
  }
}

const usageRow = (group: string, estimate: string) => (item: GatewayUsageRow): Row => ({
  id: `${group}-${item.name}`,
  title: item.name,
  group,
  hint: `${large(item.requests)} · ${large(item.tokens)} tok`,
  tone: "base",
  detail: [
    ["Requests", Number(item.requests).toLocaleString()],
    ["Tokens", Number(item.tokens).toLocaleString()],
    [estimate, `$${Number(item.cost).toFixed(2)}`],
    ...(item.latencyMs === undefined ? [] : [["Average time", `${(Number(item.latencyMs) / 1000).toFixed(1)} s`] as const]),
    ...(item.successPct === undefined ? [] : [["Succeeded", `${item.successPct}%`] as const]),
  ],
  actions: [],
})

export function gatewayRows(status: GatewayStatus, usage?: GatewayUsage): Row[] {
  const service = serviceRow(status)
  if (status.state !== "running" || !status.manageable) return [service]
  const estimate = "Estimated cost at API prices"
  return [
    service,
    ...status.accounts.toSorted((a, b) => a.provider.localeCompare(b.provider)).map(accountRow(usage)),
    ...status.connectable.map(
      (entry): Row => ({
        id: `connect-${entry.id}`,
        title: entry.name,
        group: METHOD[entry.method].group,
        hint: entry.free ? "has a free plan" : undefined,
        detail: [
          ["", METHOD[entry.method].how],
          ...(entry.website ? [["Site", entry.website] as const] : []),
        ],
        actions: [
          entry.method === "signin"
            ? { key: "enter", label: "Sign in…", action: { kind: "gateway.signin", provider: entry.id } }
            : { key: "enter", label: "Add…", action: { kind: "gateway.key", provider: entry.id, name: entry.name, method: entry.method, ...(entry.website ? { website: entry.website } : {}) } },
          ...(entry.importable ? [{ key: "a", label: "Use the Codex login on this computer", action: { kind: "gateway.import", provider: entry.id } } as const] : []),
          ...(entry.method === "signin" ? [{ key: "t", label: "Add it with a token instead…", action: { kind: "gateway.key", provider: entry.id, name: entry.name, method: entry.method } } as const] : []),
          ...(entry.website ? [{ key: "o", label: "Open its site", action: { kind: "open", url: entry.website } } as const] : []),
        ],
      }),
    ),
    ...(usage
      ? [
          usageRow(`Last ${usage.days} days (counted by the gateway)`, estimate)({ ...usage.total, name: `Everything${Number(usage.fallbacks) ? `, ${usage.fallbacks} fallbacks` : ""}` }),
          ...usage.accounts.map(usageRow("By account", estimate)),
          ...usage.models.slice(0, 8).map(usageRow("By model", estimate)),
        ]
      : []),
  ]
}
