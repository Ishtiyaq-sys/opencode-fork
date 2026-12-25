import { Plugin } from "@opencode/plugin/tui"
import { createResource, createSignal, Show } from "solid-js"
import { DialogSelect } from "../../ui/dialog-select"
import { useDialog } from "../../ui/dialog"
import { useToast } from "../../ui/toast"

const id = "opencode.admission"

type Kind = "mcp" | "skill" | "plugin"
type Candidate = { readonly kind: Kind; readonly name: string }

/**
 * The admission card (`CH-96`): installed MCP servers, skills and plugins that the reviewed manifest does not list yet.
 * Choosing one shows what it changes, with "Cancel" first so a stray Enter admits nothing. It takes effect the next
 * time extensions load, and only while the `admission` switch is on.
 */
export function AdmissionDialog(props: { context: Plugin.Context }) {
  const dialog = useDialog()
  const toast = useToast()
  const [chosen, setChosen] = createSignal<Candidate>()
  const [state, { refetch }] = createResource(async () => {
    const client = props.context.client
    const location = props.context.location ?? props.context.data.location.default()
    const [manifest, servers, skills, plugins] = await Promise.all([
      client.experimental.admission.get(),
      client.mcp.list({ location }),
      client.skill.list({ location }),
      client.plugin.list({ location }),
    ])
    const candidates: Candidate[] = [
      ...servers.data.map((server) => ({ kind: "mcp" as const, name: server.name })),
      ...skills.data.map((skill) => ({ kind: "skill" as const, name: skill.id })),
      ...plugins.data.flatMap((plugin) => (plugin.id ? [{ kind: "plugin" as const, name: plugin.id }] : [])),
    ].filter((item) => !manifest[item.kind].includes(item.name))
    return { manifest, candidates }
  })
  const admit = (item: Candidate) =>
    props.context.client.experimental.admission
      .admit(item)
      .then((result) => {
        toast.show({
          variant: "info",
          message: `Admitted ${item.kind} ${item.name} (manifest ${result.before.slice(0, 8)} → ${result.after.slice(0, 8)}). Applies when extensions next load.`,
          duration: 5000,
        })
        setChosen(undefined)
        void refetch()
      })
      .catch((error: unknown) => toast.error(error))
  return (
    <Show
      when={chosen()}
      fallback={
        <DialogSelect
          title="Admit extensions"
          options={(state()?.candidates ?? []).map((item) => ({
            title: `${item.kind}: ${item.name}`,
            value: item,
            description: "not in the reviewed manifest",
          }))}
          emptyView={
            <text>
              Everything installed is admitted. With the allow-list on, denied extensions are hidden here: admit one by
              name with scripts/harness-admit.ts.
            </text>
          }
          onSelect={(option) => setChosen(option.value)}
          onCancel={() => dialog.clear()}
        />
      }
    >
      {(item) => (
        <DialogSelect
          title={`Admit ${item().kind} ${item().name}?`}
          options={[
            { title: "Cancel", value: "cancel" as const, description: "Change nothing" },
            {
              title: "Admit",
              value: "admit" as const,
              description: `Adds it to the manifest (now ${state()?.manifest.hash.slice(0, 12) ?? "unknown"}) and the ledger`,
            },
          ]}
          onSelect={(option) => (option.value === "admit" ? void admit(item()) : setChosen(undefined))}
          onCancel={() => setChosen(undefined)}
        />
      )}
    </Show>
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "admission.admit",
        title: "Admit extensions",
        group: "System",
        slash: { name: "admit" },
        palette: true,
        run() {
          props.context.ui.dialog.show(() => <AdmissionDialog context={props.context} />)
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
