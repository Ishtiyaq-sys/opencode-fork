import { Plugin } from "@opencode/plugin/tui"
import { openCenter } from "./center-model"
import { createResource, Show } from "solid-js"
import { DialogMcp } from "../../component/dialog-mcp"
import { useDialog } from "../../ui/dialog"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"
import { McpPresets } from "@opencode/core/mcp/presets"
import { CONFIG_NAME, ask, configName, saveConfig } from "./config-write"
import { FindCardDialog } from "./find-card"

const id = "opencode.connect"

type Found = Awaited<ReturnType<Plugin.Context["client"]["experimental"]["find"]["search"]>>
type Candidate = Found["candidates"][number]

type ConnectOptionValue =
  | { readonly kind: "signin"; readonly serverName: string }
  | { readonly kind: "install"; readonly candidate: Candidate }

/**
 * Rank MCP candidates for `/connect <app>` (`E5`):
 * 1. Activepieces (covers hundreds of SaaS/mail apps behind one OAuth endpoint)
 * 2. Official MCP Registry (`mcp-registry`) non-archived servers
 * 3. Other non-archived MCP servers sorted by stars
 */
export function rankConnectCandidates<
  T extends Pick<Candidate, "kind" | "name" | "source" | "archived" | "stars" | "description">,
>(candidates: readonly T[]): T[] {
  const score = (item: T) => {
    const text = `${item.name} ${item.description}`.toLowerCase()
    if (text.includes("activepieces")) return 0
    if (item.source === "mcp-registry" && !item.archived) return 1
    if (!item.archived) return 2
    return 3
  }
  return candidates
    .filter((item) => item.kind === "mcp")
    .toSorted((a, b) => score(a) - score(b) || (b.stars ?? 0) - (a.stars ?? 0))
}

export function ConnectDialog(props: { context: Plugin.Context; app: string }) {
  const dialog = useDialog()
  const toast = useToast()
  const [data] = createResource(
    () => props.app,
    async (query) => {
      const [found, servers] = await Promise.all([
        props.context.client.experimental.find.search({ query }),
        props.context.client.mcp.list({ location: props.context.location ?? props.context.data.location.default() }).catch(() => undefined),
      ])
      const lower = query.toLowerCase()
      const existing = (servers?.data ?? []).filter((server) => server.name.toLowerCase().includes(lower))
      return {
        existing,
        candidates: rankConnectCandidates(found.candidates),
      }
    },
  )

  const options = (): DialogSelectOption<ConnectOptionValue>[] => {
    // Reading an errored resource throws, which would blank the dialog instead of showing the failure.
    const result = data.error ? undefined : data()
    if (!result) return []
    const existingOptions: DialogSelectOption<ConnectOptionValue>[] = result.existing.map((server) => ({
      title: `Sign in / manage: ${server.name}`,
      category: "Already configured",
      value: { kind: "signin", serverName: server.name },
      description: `Status: ${server.status.status} · opens MCP sign-in`,
    }))
    const candidateOptions: DialogSelectOption<ConnectOptionValue>[] = result.candidates.map((candidate) => ({
      title: candidate.name,
      category: candidate.source === "mcp-registry" ? "Official MCP Registry" : "MCP Candidates",
      value: { kind: "install", candidate },
      description: [
        candidate.source,
        candidate.stars === undefined ? undefined : `★${candidate.stars}`,
        candidate.description.slice(0, 72),
      ]
        .filter((part) => part !== undefined && part !== "")
        .join(" · "),
    }))
    return [...existingOptions, ...candidateOptions]
  }

  return (
    <Show
      when={data.state === "ready" || data.state === "errored"}
      fallback={
        <DialogPrompt
          title={`Looking up connectors for "${props.app}"...`}
          placeholder=""
          onConfirm={() => {}}
          onCancel={() => dialog.clear()}
        />
      }
    >
      <DialogSelect<ConnectOptionValue>
        title={data.error ? `Search for "${props.app}" failed: ${String(data.error).slice(0, 80)}` : `Connect "${props.app}"`}
        placeholder="Filter connectors (Activepieces & official servers first)..."
        options={options()}
        emptyView={<text>{`No MCP connectors found for "${props.app}". Try /find ${props.app}.`}</text>}
        onSelect={(option) => {
          if (option.value.kind === "signin") {
            const name = option.value.serverName
            dialog.replace(() => <DialogMcp initialServer={name} />)
            return
          }
          const candidate = option.value.candidate
          // Route through F6's quarantine + scan + admit card before anything is installed.
          dialog.replace(() => <FindCardDialog context={props.context} candidate={candidate} />)
          toast.show({
            variant: "info",
            message: `Reviewing ${candidate.name} — after placing it, open /mcp to complete sign-in.`,
          })
        }}
        onCancel={() => dialog.clear()}
      />
    </Show>
  )
}

type AppsOptionValue =
  | { readonly kind: "server"; readonly name: string }
  | { readonly kind: "url" }
  | { readonly kind: "local" }
  | { readonly kind: "preset"; readonly preset: McpPresets.PresetInfo }
  | { readonly kind: "search" }

/** `/apps`: every connected app in one list, and every way to add one, without editing a file. */
export function AppsDialog(props: { context: Plugin.Context }) {
  const dialog = useDialog()
  const toast = useToast()
  const [servers] = createResource(() =>
    props.context.client.mcp.list({ location: props.context.location ?? props.context.data.location.default() }).then(
      (result) => result.data,
      () => [],
    ),
  )
  // Capability registry modes, so an app switched Off says so here too.
  const [modes] = createResource(() =>
    props.context.client.experimental.orchestration.capabilities().then(
      (result) => new Map((result.data ?? []).map((row) => [row.id, row.mode])),
      () => new Map<string, string>(),
    ),
  )
  const options = (): DialogSelectOption<AppsOptionValue>[] => [
    ...(servers() ?? []).map((server) => {
      const mode = modes()?.get(`mcp:${server.name}`)
      return {
        title: server.name,
        category: "Your apps",
        value: { kind: "server" as const, name: server.name },
        description: mode && mode !== "auto" ? `${server.status.status} · capability ${mode}` : server.status.status,
      }
    }),
    { title: "Add an app by its MCP URL", category: "Add an app", value: { kind: "url" }, description: "a remote server such as https://mcp.example.com/mcp" },
    { title: "Add an app that runs on this computer", category: "Add an app", value: { kind: "local" }, description: "a command such as npx -y @modelcontextprotocol/server-filesystem ~" },
    ...McpPresets.CATALOG.map((preset) => ({
      title: `Add ${preset.name}`,
      category: "Add an app",
      value: { kind: "preset" as const, preset },
      description: preset.description,
    })),
    { title: "Search online for an app…", category: "Add an app", value: { kind: "search" }, description: "official MCP registry and npm; reviewed before anything is installed" },
  ]
  const run = async (value: AppsOptionValue) => {
    if (value.kind === "server") return manageApp(props.context, dialog, toast, value.name)
    if (value.kind === "search") {
      const query = await ask(dialog, { title: "Search for an app", placeholder: "e.g. gmail, linear, notion, postgres" })
      if (!query) return dialog.clear()
      return dialog.replace(() => <ConnectDialog context={props.context} app={query} />)
    }
    const name = await askName(dialog, value.kind === "preset" ? value.preset.id : undefined)
    if (!name) return dialog.clear()
    const server = await askServer(dialog, value)
    if (!server) return dialog.clear()
    return saveConfig(props.context, dialog, toast, {
      title: `Connect ${name}`,
      patch: { mcp: { servers: { [name]: server } } },
      done: `Connected ${name}. Open /apps again to sign in if it asks.`,
    })
  }
  return (
    <DialogSelect<AppsOptionValue>
      title="Apps"
      placeholder="Filter your apps, or pick a way to add one"
      options={options()}
      onSelect={(option) => void run(option.value)}
      onCancel={() => dialog.clear()}
    />
  )
}

async function askName(dialog: ReturnType<typeof useDialog>, suggested?: string) {
  const text = await ask(dialog, { title: "Name this app", placeholder: "letters, digits, - or _", value: suggested })
  if (!text) return undefined
  const name = configName(text)
  return CONFIG_NAME.test(name) ? name : undefined
}

async function askServer(dialog: ReturnType<typeof useDialog>, value: Exclude<AppsOptionValue, { kind: "server" | "search" }>) {
  if (value.kind === "local") {
    const command = await ask(dialog, { title: "Command that starts the app", placeholder: "npx -y @modelcontextprotocol/server-filesystem ~" })
    // shortcut: splits on spaces, so an argument with a space in it needs editing in the config file.
    return command ? { type: "local" as const, command: command.split(/\s+/) } : undefined
  }
  const preset = value.kind === "preset" ? value.preset : undefined
  const url = await ask(dialog, {
    title: preset ? `${preset.name} address` : "MCP server URL",
    placeholder: preset ? `https://your-server${preset.defaultPath}` : "https://mcp.example.com/mcp",
  })
  if (!url || !URL.canParse(url)) return undefined
  if (preset) return McpPresets.presetConfig(preset.id, url)
  return { type: "remote" as const, url }
}

async function manageApp(context: Plugin.Context, dialog: ReturnType<typeof useDialog>, toast: ReturnType<typeof useToast>, name: string) {
  const choice = await new Promise<"signin" | "remove" | undefined>((resolve) =>
    dialog.replace(
      () => (
        <DialogSelect<"signin" | "remove">
          title={name}
          options={[
            { title: "Sign in, reconnect or see its tools", value: "signin" },
            { title: "Remove this app", value: "remove", description: "deletes it from your global config" },
          ]}
          onSelect={(option) => resolve(option.value)}
          onCancel={() => resolve(undefined)}
        />
      ),
      () => resolve(undefined),
    ),
  )
  if (choice === "signin") return dialog.replace(() => <DialogMcp initialServer={name} />)
  if (choice === "remove")
    return saveConfig(context, dialog, toast, { title: `Remove ${name}`, patch: { mcp: { servers: { [name]: null } } }, done: `Removed ${name}` })
  dialog.clear()
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "app.connect",
        title: "Apps: detected, catalog, Activepieces and MCP (/apps)",
        group: "System",
        slash: { name: "apps", aliases: ["connect-app"], arguments: true },
        palette: true,
        run(input) {
          const app = (input ?? "").trim()
          if (app.length >= 2) return props.context.ui.dialog.show(() => <ConnectDialog context={props.context} app={app} />)
          openCenter(props.context, "apps")
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({ append: "app", render: () => <Commands context={context} /> })
  },
})
