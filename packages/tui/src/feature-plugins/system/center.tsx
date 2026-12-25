import type { GatewayUsage } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { Global } from "@opencode/util/global"
import { openUrl } from "@opencode/util/open"
import { ScrollBoxRenderable, TextAttributes } from "@opentui/core"
import path from "node:path"
import { createEffect, createMemo, createResource, createSignal, For, Show } from "solid-js"
import { DialogMcp } from "../../component/dialog-mcp"
import { Spinner } from "../../component/spinner"
import { Keymap } from "../../context/keymap"
import { useDialog } from "../../ui/dialog"
import { DialogSelect } from "../../ui/dialog-select"
import { DialogConfirm } from "../../ui/dialog-confirm"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { hiddenByConfig } from "../../util/hidden-providers"
import { AddModelDialog, configuredEndpoints, manageEndpoint } from "./add-model"
import {
  type Action,
  type Row,
  type RowAction,
  type SectionID,
  type Tone,
  accountRows,
  appRows,
  filterRows,
  githubRows,
  layoutFor,
  modeRows,
  modelRows,
  modelProfiles,
  MORE_ROWS,
  openCenter,
  overviewRows,
  packRows,
  SECTIONS,
  setupRows,
  webRows,
} from "./center-model"
import { ask, configName, saveConfig } from "./config-write"
import { AppsDialog } from "./connect"
import { DoctorDialog } from "./doctor"
import { PackPickerDialog } from "./pack-picker"
import { runGateway } from "./gateway-actions"
import { gatewayRows } from "./gateway-rows"
import { SetupWizardDialog } from "./setup-wizard"

/** Reads the model profiles out of the config entries the server returns. */
const profilesOf = (entries: unknown) =>
  modelProfiles(((entries ?? []) as Array<{ info?: Parameters<typeof modelProfiles>[0][number] }>).flatMap((entry) => (entry.info ? [entry.info] : [])))

/**
 * Items `2.1`–`2.5`: the terminal command center page. One navigation (sections), a list and an inspector, in four
 * layouts by terminal size (studio, standard, compact tabs, mini). Every action is a real server call or an existing
 * screen; outward changes (disconnect, unbind) ask first. The last section and pinned apps persist between runs.
 */

const id = "opencode.center"
const STATE_FILE = path.join(Global.Path.state, "command-center.json")
type Saved = { section?: SectionID; pinned?: string[] }

let saved: Saved = {}
const opened = new WeakSet<object>()
const loadSaved = () =>
  Bun.file(STATE_FILE)
    .json()
    .then((s: Saved) => (saved = s ?? {}))
    .catch(() => saved)
const persist = (next: Saved) => {
  saved = { ...saved, ...next }
  void Bun.write(STATE_FILE, JSON.stringify(saved)).catch(() => undefined)
}

export function CenterPage(props: { context: Plugin.Context; section?: SectionID; sessionID?: string; onClose: () => void }) {
  const theme = props.context.theme
  const toast = useToast()
  const dialog = useDialog()
  const dims = useTerminalDimensions()
  const layout = createMemo(() => layoutFor(dims().width, dims().height))

  const [section, setSection] = createSignal<SectionID>(props.section ?? saved.section ?? "overview")
  const [pinned, setPinned] = createSignal<string[]>(saved.pinned ?? [])
  const [listScroll, setListScroll] = createSignal<ScrollBoxRenderable>()
  const [index, setIndex] = createSignal(0)
  const [filter, setFilter] = createSignal("")
  const [tick, setTick] = createSignal(0)
  const [busy, setBusy] = createSignal<string | undefined>()
  const [showInspector, setShowInspector] = createSignal(false)

  const location = () => (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined) ?? props.context.location
  const where = () => (location() ? { location: { directory: location()!.directory } } : {})
  const api = () => props.context.client.experimental.intelligence

  createEffect(() => persist({ section: section(), pinned: pinned() }))

  const load = async ({ section: s, refresh }: { section: SectionID; refresh: boolean; tick: number; dir?: string }): Promise<Row[]> => {
    const q = where()
    const sessionID = props.sessionID
    switch (s) {
      case "overview": {
        const [project, apps, github, setup, mode] = await Promise.all([
          api().project({ ...q, ...(refresh ? { refresh: "true" as const } : {}) }).then((r) => r.data).catch(() => undefined),
          api().apps.list(q).then((r) => r.data).catch(() => undefined),
          api().github.overview(q).then((r) => r.data).catch(() => undefined),
          api().setup.plan(q).then((r) => r.data).catch(() => undefined),
          sessionID ? api().mode.get({ ...q, sessionID }).then((r) => r.data).catch(() => undefined) : Promise.resolve(undefined),
        ])
        return overviewRows({ project, apps, github, setup, mode })
      }
      case "apps": {
        const [list, runtime] = await Promise.all([
          api().apps.list({ ...q, ...(refresh ? { refresh: "true" as const } : {}) }),
          api().apps.runtime(q).then((r) => r.data).catch(() => undefined),
        ])
        return appRows(list.data, pinned(), Date.now(), runtime)
      }
      case "accounts": {
        const rows = accountRows((await api().apps.list(q)).data)
        return rows.length ? rows : [{ id: "none", title: "No connected accounts yet", group: "Connections", tone: "muted", detail: [["", "Connect one from Apps."]], actions: [{ key: "enter", label: "Open Apps", action: { kind: "goto", section: "apps" } }] }]
      }
      case "github":
        return githubRows((await api().github.overview(q)).data)
      case "web":
        return webRows((await api().web.list(q)).data)
      case "setup":
        return setupRows((await api().setup.plan(q)).data)
      case "gateway": {
        const gateway = props.context.client.experimental["server.gateway"]
        const status = (await gateway.status(q)).data
        if (status.task?.running) setTimeout(() => section() === "gateway" && !busy() && reload(), 1500)
        // The providers are asked for their limits, which takes seconds, so the accounts show first.
        if (status.manageable)
          void gateway.usage(q).then((r) => {
            if (section() !== "gateway") return
            usage = r.data
            if (!rows.loading) mutate(gatewayRows(status, usage))
          }, () => undefined)
        return gatewayRows(status, usage)
      }
      case "models": {
        const [plan, entries, models] = await Promise.all([
          api().setup.plan(q),
          props.context.client.config.get().catch(() => []),
          props.context.client.model.list(q).then((r) => r.data).catch(() => []),
        ])
        const supplied = new Set(entries.flatMap((e) => (e.type === "document" && e.path === undefined ? Object.keys(e.info.providers ?? {}) : [])))
        const configured = configuredEndpoints(entries)
        const named = new Set(configured.map((p) => p.id))
        const others = [...new Set(models.map((m) => m.providerID))].filter((id) => !named.has(id)).map((id) => ({ id, name: id, models: models.filter((m) => m.providerID === id).map((m) => m.id) }))
        const providers = [...configured, ...others].map((p) => ({
          ...p,
          listed: models.filter((m) => m.providerID === p.id).length,
          account: supplied.has(p.id) || !named.has(p.id),
          hidden: hiddenByConfig(entries, p.id),
          off: entries.flatMap((e) => (e.type === "document" ? Object.values(e.info.providers?.[p.id]?.models ?? {}) : [])).filter((m) => m.disabled).length,
        }))
        return modelRows(plan.data, providers, profilesOf(entries))
      }
      case "modes":
        return modeRows(sessionID ? (await api().mode.get({ ...q, sessionID })).data : undefined)
      case "packs":
        return packRows((await api().packs.assess(q)).data)
      case "more":
        return [...MORE_ROWS]
    }
  }

  let usage: GatewayUsage | undefined
  let refreshNext = false
  const [rows, { mutate }] = createResource(
    () => ({ section: section(), tick: tick(), dir: location()?.directory, refresh: false }),
    (key) => {
      const refresh = refreshNext
      refreshNext = false
      return load({ ...key, refresh }).catch((error: unknown): Row[] => [
        { id: "error", title: error instanceof Error ? error.message : String(error), group: "Could not load", tone: "error", detail: [["Retry", "press f"]], actions: [] },
      ])
    },
  )
  const visible = createMemo(() => filterRows(rows() ?? [], filter()))
  // While a section loads the resource still holds the previous section's rows; select nothing so ⏎ cannot act on them.
  const selected = createMemo(() => (rows.loading ? undefined : visible()[Math.min(index(), Math.max(0, visible().length - 1))]))
  createEffect(() => {
    section()
    setFilter("")
    setIndex(0)
  })
  createEffect(() => {
    const scroll = listScroll()
    const list = visible()
    const at = Math.min(index(), Math.max(0, list.length - 1))
    if (!scroll || scroll.isDestroyed || !list.length) return
    const line = at + list.slice(0, at + 1).filter((row, i) => i === 0 || list[i - 1]!.group !== row.group).length
    if (at === 0) return scroll.scrollTo(0)
    if (line < scroll.scrollTop) return scroll.scrollTo(line)
    if (line >= scroll.scrollTop + scroll.viewport.height) scroll.scrollTo(line - scroll.viewport.height + 1)
  })
  const reload = (fresh = false) => {
    refreshNext = fresh
    setTick((t) => t + 1)
  }

  const run = async (a: RowAction) => {
    if (a.confirm) {
      const ok = await new Promise<boolean>((resolve) =>
        dialog.replace(() => <DialogConfirm title="Confirm" message={a.confirm!} onConfirm={() => resolve(true)} onCancel={() => resolve(false)} />, () => resolve(false)),
      )
      if (!ok) return
    }
    setBusy(a.label)
    try {
      await perform(a.action)
    } catch (error) {
      toast.error(error)
    } finally {
      setBusy(undefined)
    }
  }

  const report = (r: { ok: boolean; message: string; redirect?: string }) => {
    toast.show({ variant: r.ok ? "success" : "warning", message: r.message })
    if (r.redirect) void openUrl(r.redirect)
    reload()
  }

  const perform = async (a: Action): Promise<void> => {
    const q = where()
    switch (a.kind) {
      case "app.inspect": {
        const app = rows()?.find((row) => row.id === a.app)
        if (!app) return
        return void dialog.replace(() => <DialogSelect<RowAction>
          title={`${app.title} · app connections`}
          options={app.actions.filter((action) => action.action.kind !== "app.inspect").map((action) => ({
            title: action.label,
            value: action,
          }))}
          onSelect={(option) => {
            dialog.clear()
            void run(option.value)
          }}
          onCancel={() => dialog.clear()}
        />)
      }
      case "app.category":
        setFilter(a.category ? `category:${a.category}` : "")
        return void setIndex(0)
      case "goto":
        return void setSection(a.section)
      case "app.connect": {
        if (a.provider === "native" && a.app === "github") return void setSection("github")
        return report((await api().apps.connect({ ...q, app: a.app, provider: a.provider, ...(a.workspace ? { workspace: true } : {}) })).data)
      }
      case "mcp.signin":
        // The MCP dialog runs the browser OAuth for a server waiting for sign-in when Enter is pressed on it.
        return void dialog.replace(() => <DialogMcp initialServer={a.server} />)
      case "app.test":
        return report((await api().apps.test({ ...q, account: a.account })).data)
      case "app.disconnect":
        return report((await api().apps.disconnect({ ...q, account: a.account })).data)
      case "app.pin":
        setPinned((p) => (p.includes(a.app) ? p.filter((x) => x !== a.app) : [...p, a.app]))
        return reload()
      case "mcp.add":
        return void dialog.replace(() => <AppsDialog context={props.context} />)
      case "open":
        return void (await openUrl(a.url))
      case "github.work": {
        if (!props.sessionID) return void toast.show({ variant: "warning", message: "Open the center from a session to work on an issue" })
        const { contract } = (await api().github.contract({ ...q, issue: String(a.issue) as never })).data
        await props.context.client.session.prompt({ sessionID: props.sessionID, text: contract })
        toast.show({ variant: "success", message: `Sent issue #${a.issue} as a task contract` })
        return props.onClose()
      }
      case "github.login": {
        const started = (await api().github.login(q)).data
        if (!started.ok || started.status === "failed") return report({ ok: false, message: started.message })
        if (started.status === "authorized") return report({ ok: true, message: started.message })
        if (started.verificationUri) void openUrl(started.verificationUri)
        toast.show({ variant: "info", message: started.message })
        if (!started.deviceCode) return
        const deadline = Date.now() + Number(started.expiresIn ?? 900) * 1000
        let waitMs = Math.max(5, Number(started.interval ?? 5)) * 1000
        while (Date.now() < deadline) {
          await Bun.sleep(waitMs)
          const poll = (await api().github.loginPoll({ ...q, deviceCode: started.deviceCode })).data
          if (poll.status === "authorized") return report({ ok: true, message: poll.message })
          if (poll.status === "failed" || !poll.ok) return report({ ok: false, message: poll.message })
          if (poll.interval) waitMs = Math.max(5, Number(poll.interval)) * 1000
        }
        return report({ ok: false, message: "GitHub sign-in timed out." })
      }
      case "github.token": {
        const token = await ask(dialog, { title: "GitHub personal access token", placeholder: "ghp_..." })
        dialog.clear()
        if (!token) return
        return report((await api().github.login({ ...q, token })).data)
      }
      case "github.logout":
        return report((await api().github.logout(q)).data)
      case "web.bind": {
        const url = await ask(dialog, { title: "Website to bind", placeholder: "https://app.example.com" })
        if (!url) return void dialog.clear()
        const answer = await ask(dialog, { title: "Let the agent click and type there too? (yes/no)", placeholder: "no" })
        dialog.clear()
        return report((await api().web.bind({ ...q, url, access: answer?.toLowerCase().startsWith("y") ? "interact" : "read" })).data)
      }
      case "web.login":
        return report((await api().web.login({ ...q, origin: a.origin })).data)
      case "web.unbind":
        return report((await api().web.unbind({ ...q, origin: a.origin })).data)
      case "setup.apply":
        return report((await api().setup.apply({ ...q, ids: [...a.ids] })).data)
      case "model.add":
        return void dialog.replace(() => <AddModelDialog context={props.context} />)
      case "provider.show": {
        await props.context.client.experimental.config.update({ show_providers: [a.id] })
        const still = hiddenByConfig(await props.context.client.config.get(), a.id)
        toast.show(still ? { variant: "warning", message: `This project's own config still hides ${a.id}` } : { variant: "success", message: `The models of ${a.id} are in /models now` })
        return reload()
      }
      case "provider.manage": {
        const endpoint = configuredEndpoints(await props.context.client.config.get()).find((item) => item.id === a.id)
        if (endpoint) await manageEndpoint(props.context, dialog, toast, endpoint)
        return reload()
      }
      case "gateway.setup":
      case "gateway.remote":
      case "gateway.refresh":
      case "gateway.service":
      case "gateway.signin":
      case "gateway.import":
      case "gateway.key":
      case "gateway.account": {
        const result = await runGateway({ context: props.context, dialog, toast, where: q, progress: setBusy }, a)
        return result ? report(result) : reload()
      }
      case "profile.use": {
        const saved = await saveConfig(props.context, dialog, toast, {
          title: a.name ? `Use the ${a.name} models` : "Stop using a model profile",
          patch: { experimental: { model_profile: a.name } },
          done: a.name ? `New sessions and runs use ${a.name}` : "The configured models apply again",
        })
        if (!saved) return
        // A project's own config wins over the one just written, so the choice would silently change nothing here.
        const inUse = profilesOf(await props.context.client.config.get()).active
        if (inUse !== a.name) toast.show({ message: `This project's config still sets ${inUse ? `the ${inUse} models` : "no model profile"}`, variant: "warning" })
        return reload()
      }
      case "profile.save": {
        const known = profilesOf(await props.context.client.config.get())
        const name = configName((await ask(dialog, { title: "Name this model profile", placeholder: "strong-lead" })) ?? "")
        if (!name) return dialog.clear()
        const saved = await saveConfig(props.context, dialog, toast, {
          title: `Save the model profile ${name}`,
          patch: { experimental: { model_profiles: { ...known.profiles, [name]: known.current } } },
          done: `Saved ${name}`,
        })
        return saved ? reload() : undefined
      }
      case "mode.set":
        if (!props.sessionID) return
        await api().mode.set({ ...q, sessionID: props.sessionID, mode: a.mode })
        toast.show({ variant: "success", message: `Session mode: ${a.mode}` })
        return reload()
      case "pack.apply": {
        const res = await props.context.client.experimental["server.packs"].apply({ packName: a.pack })
        return report({ ok: res.missing.length === 0, message: `Applied ${res.name}: +${res.activated.length} active, ${res.held.length} held, ${res.missing.length} missing` })
      }
      case "pack.pick":
        return void dialog.replace(() => <PackPickerDialog context={props.context} />)
      case "route":
        return props.context.ui.router.navigate({ type: "plugin", name: a.name, data: props.sessionID ? { sessionID: props.sessionID } : {} })
      case "doctor":
        return void dialog.replace(() => <DoctorDialog context={props.context} />)
      case "command":
        return void props.context.keymap.dispatch(a.id)
      case "wizard":
        return void dialog.replace(() => <SetupWizardDialog context={props.context} />)
    }
  }

  const step = (d: number) => setIndex((i) => Math.max(0, Math.min(visible().length - 1, i + d)))
  const stepSection = (d: number) => {
    const at = SECTIONS.findIndex((s) => s.id === section())
    setSection(SECTIONS[(at + d + SECTIONS.length) % SECTIONS.length]!.id)
  }
  const FIXED = new Set(["up", "down", "j", "k", "tab", "shift+tab", "left", "right", "return", "escape", "/", "f", "i", "m"])

  Keymap.createLayer(() => ({
    commands: [
      { bind: "up,k", title: "Previous row", group: "Center", run: () => step(-1) },
      { bind: "down,j", title: "Next row", group: "Center", run: () => step(1) },
      { bind: "tab,right", title: "Next section", group: "Center", run: () => stepSection(1) },
      { bind: "shift+tab,left", title: "Previous section", group: "Center", run: () => stepSection(-1) },
      { bind: "return", title: "Run the row's main action", group: "Center", run: () => void (selected()?.actions[0] && run(selected()!.actions[0]!)) },
      { bind: "m", title: "Major apps", group: "Center", enabled: () => section() === "apps", run: () => { setFilter("major:true"); setIndex(0) } },
      { bind: "/", title: "Search this section", group: "Center", run: () => void ask(dialog, { title: `Search ${section()}`, value: filter() }).then((v) => (setFilter(v ?? ""), dialog.clear(), setIndex(0))) },
      { bind: "f", title: "Refresh (rescan)", group: "Center", run: () => reload(true) },
      { bind: "i", title: "Show or hide the inspector", group: "Center", run: () => setShowInspector((v) => !v) },
      { bind: "escape", title: "Clear search, or close", group: "Center", run: () => (filter() ? setFilter("") : props.onClose()) },
      ...(selected()?.actions ?? [])
        .filter((a) => a.key !== "enter" && !FIXED.has(a.key))
        .map((a) => ({ bind: a.key, title: a.label, group: "Center", run: () => void run(a) })),
    ],
  }))

  const toneColor = (tone?: Tone) =>
    tone === "ok" ? outcomeColor(theme, "success") : tone === "warn" ? outcomeColor(theme, "warning") : tone === "error" ? outcomeColor(theme, "error") : tone === "muted" ? theme.text.muted : theme.text.base
  const label = () => SECTIONS.find((s) => s.id === section())!

  const Nav = () => (
    <box flexDirection="column" width={layout() === "studio" ? 24 : 20} flexShrink={0} borderStyle="single" borderColor={theme.border.base} paddingLeft={1}>
      <For each={SECTIONS}>
        {(s) => (
          <text fg={s.id === section() ? theme.text.formfield.selected : theme.text.muted} attributes={s.id === section() ? TextAttributes.BOLD : 0} wrapMode="none" onMouseUp={() => setSection(s.id)}>
            {`${s.id === section() ? "▸" : " "} ${s.label}`}
          </text>
        )}
      </For>
    </box>
  )

  const Tabs = () => (
    <box flexDirection="row" gap={1} flexShrink={0}>
      <For each={SECTIONS}>
        {(s) => (
          <text fg={s.id === section() ? theme.text.formfield.selected : theme.text.muted} attributes={s.id === section() ? TextAttributes.BOLD | TextAttributes.UNDERLINE : 0} wrapMode="none" onMouseUp={() => setSection(s.id)}>
            {layout() === "mini" ? s.short : s.label}
          </text>
        )}
      </For>
    </box>
  )

  const List = () => (
    <box flexDirection="column" flexGrow={1} minWidth={20} borderStyle="single" borderColor={theme.border.base} paddingLeft={1} paddingRight={1}>
      <Show when={section() === "apps"}>
        <text fg={theme.text.muted} wrapMode="none">m Major apps · / Search all apps · esc All categories</text>
      </Show>
      <Show when={!rows.loading} fallback={<Spinner>{`Loading ${label().label}…`}</Spinner>}>
        <Show when={visible().length} fallback={<text fg={theme.text.muted}>{filter() ? `Nothing matches "${filter()}" (esc clears)` : "Nothing here yet"}</text>}>
          <scrollbox ref={setListScroll} flexGrow={1}>
            <For each={visible()}>
              {(row, i) => (
                <box flexDirection="column">
                  <Show when={i() === 0 || visible()[i() - 1]!.group !== row.group}>
                    <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD} wrapMode="none">{row.group}</text>
                  </Show>
                  <box flexDirection="row" justifyContent="space-between" gap={1} backgroundColor={i() === index() ? theme.background.raised.base : undefined} onMouseUp={() => setIndex(i())}>
                    <text fg={toneColor(row.tone)} wrapMode="none" truncate>{`${i() === index() ? "›" : " "} ${row.title}`}</text>
                    <Show when={row.hint && layout() !== "mini"}>
                      <text fg={theme.text.muted} wrapMode="none" flexShrink={0}>{row.hint!.length > 22 ? `${row.hint!.slice(0, 21)}…` : row.hint}</text>
                    </Show>
                  </box>
                </box>
              )}
            </For>
          </scrollbox>
        </Show>
      </Show>
    </box>
  )

  const Inspector = (p: { width?: number; height?: number }) => (
    <box flexDirection="column" width={p.width} height={p.height} flexShrink={0} borderStyle="single" borderColor={theme.border.base} paddingLeft={1} paddingRight={1}>
      <Show when={selected()} fallback={<text fg={theme.text.muted}>Select a row</text>}>
        {(row) => (
          <scrollbox flexGrow={1}>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="word">{row().title}</text>
            <For each={row().detail}>
              {([k, v]) => (
                <text wrapMode="word">
                  <span style={{ fg: theme.text.muted }}>{k ? `${k}: ` : ""}</span>
                  <span style={{ fg: theme.text.base }}>{v}</span>
                </text>
              )}
            </For>
            <Show when={row().actions.length}>
              <text fg={theme.text.muted}> </text>
              <For each={row().actions}>
                {(a) => (
                  <text fg={theme.text.formfield.selected} wrapMode="none" onMouseUp={() => void run(a)}>{`[${a.key === "enter" ? "⏎" : a.key}] ${a.label}`}</text>
                )}
              </For>
            </Show>
          </scrollbox>
        )}
      </Show>
    </box>
  )

  const Header = () => (
    <box flexDirection="row" justifyContent="space-between" gap={2} flexShrink={0}>
      <box flexDirection="row" gap={1} flexShrink={0}>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none">
          {`Command center › ${label().label}${filter() ? ` › "${filter()}"` : ""}`}
        </text>
        <Show when={busy()}>
          <Spinner>{`${busy()!.replace(/…$/, "")}…`}</Spinner>
        </Show>
      </box>
      <text fg={theme.text.muted} wrapMode="none" truncate>
        {layout() === "mini" ? "tab ↑↓ ⏎ i esc" : "tab/←→ section · ↑↓ row · ⏎ act · / search · f refresh · i inspector · esc back"}
      </text>
    </box>
  )

  return (
    <box width="100%" height="100%" backgroundColor={theme.background.base} flexDirection="column" paddingLeft={1} paddingRight={1}>
      <Header />
      <Show when={layout() === "studio" || layout() === "standard"}>
        <box flexDirection="row" flexGrow={1}>
          <Nav />
          <List />
          <Show when={layout() === "studio" || !showInspector()}>
            <Inspector width={layout() === "studio" ? 56 : 40} />
          </Show>
        </box>
      </Show>
      <Show when={layout() === "compact" || layout() === "mini"}>
        <Tabs />
        <Show when={!showInspector()} fallback={<Inspector />}>
          <List />
          <Show when={layout() === "compact"}>
            <Inspector height={9} />
          </Show>
        </Show>
      </Show>
    </box>
  )
}

const SECTION_COMMANDS: ReadonlyArray<{ readonly slash: string; readonly aliases?: string[]; readonly section?: SectionID; readonly title: string }> = [
  // No section: /center reopens where the person left it.
  { slash: "center", title: "Command center: workspace, apps, GitHub, web, setup, models, modes, packs (/center)" },
  { slash: "github", section: "github", title: "GitHub: repo, issues, pull requests, CI (/github)" },
  { slash: "web", section: "web", title: "Websites the agent may use, in isolated profiles (/web)" },
  { slash: "connections", section: "accounts", title: "Connected accounts and their checks (/connections)" },
  { slash: "omniroute", aliases: ["gateway", "providers", "accounts"], section: "gateway", title: "AI accounts through OmniRoute: set up, sign in, models, usage (/omniroute)" },
  { slash: "exec-mode", section: "modes", title: "This session's execution mode: auto or one of four (/exec-mode)" },
]

export default Plugin.define({
  id,
  setup(context) {
    void loadSaved()
    context.ui.router.register({
      name: "center",
      render(route) {
        const data = (route.data ?? {}) as { readonly sessionID?: string; readonly section?: SectionID }
        // A route's section applies once; coming back from a screen opened here keeps the section you were on.
        const first = !opened.has(data)
        opened.add(data)
        return (
          <CenterPage
            context={context}
            sessionID={data.sessionID}
            section={first ? data.section : undefined}
            onClose={() => (data.sessionID ? context.ui.router.navigate({ type: "session", sessionID: data.sessionID }) : context.ui.router.navigate({ type: "home" }))}
          />
        )
      },
    })
    context.keymap.layer(() => ({
      mode: "global",
      commands: SECTION_COMMANDS.map((c) => ({
        id: `center.${c.slash}`,
        title: c.title,
        group: "System",
        palette: true,
        slash: { name: c.slash, ...(c.aliases ? { aliases: c.aliases } : {}) },
        run() {
          openCenter(context, c.section)
        },
      })),
    }))
  },
})
