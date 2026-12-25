import { ProjectPlugins } from "@opencode/core/plugin/project-plugins"
import { Plugin } from "@opencode/plugin/tui"
import path from "path"
import { createEffect, createResource, createSignal, on, onCleanup, Show } from "solid-js"
import { usePlugin } from "../../plugin/context"
import { DialogSelect } from "../../ui/dialog-select"
import { useDialog } from "../../ui/dialog"
import { useToast } from "../../ui/toast"

const id = "opencode.project-plugins"

type Waiting = { readonly target: string; readonly digest: string; readonly here: boolean }

/** What waits on the server, and what this terminal itself holds back: a plugin's terminal part loads in this process. */
async function load(context: Plugin.Context) {
  const { directory } = context.location ?? context.data.location.default()
  const server = await context.client.experimental.admission.project.get({ directory })
  const here = ProjectPlugins.waiting(process.cwd()).filter((item) => !server.waiting.some((other) => other.digest === item.digest))
  return {
    ask: server.ask,
    waiting: [
      ...server.waiting.map((item): Waiting => ({ ...item, here: false })),
      ...here.map((item): Waiting => ({ target: item.target, digest: item.digest, here: true })),
    ],
  }
}

/** The project's plugins that wait for approval, and the switch for asking. "Not now" comes first, so a stray Enter approves nothing. */
export function ProjectPluginsDialog(props: { context: Plugin.Context }) {
  const dialog = useDialog()
  const toast = useToast()
  const [chosen, setChosen] = createSignal<Waiting>()
  const [state, { refetch }] = createResource(() => load(props.context))
  const api = () => props.context.client.experimental.admission.project
  const name = (item: Waiting) => (path.isAbsolute(item.target) ? props.context.ui.format.path(item.target) : item.target)
  const approve = async (item: Waiting) => {
    // The terminal reads its approvals from this machine; the server may be another one.
    const approved = item.here ? ProjectPlugins.approve(item.digest) : (await api().update({ approve: item.digest })).approved
    if (!item.here) ProjectPlugins.approve(item.digest)
    toast.show(
      approved
        ? { variant: "success", message: `${name(item)} is approved and loads now` }
        : { variant: "warning", message: `${name(item)} changed while you were looking. Look at it again.` },
    )
    setChosen(undefined)
    await refetch()
  }
  const flip = async () => {
    const ask = !(state()?.ask ?? true)
    await api().update({ ask })
    ProjectPlugins.setAsk(ask)
    toast.show({
      variant: "info",
      message: ask ? "Project plugins wait for your approval" : "Project plugins load without asking",
    })
    await refetch()
  }
  return (
    <Show
      when={chosen()}
      fallback={
        <DialogSelect
          title="Plugins that come with a project"
          options={[
            ...(state()?.waiting ?? []).map((item) => ({
              title: name(item),
              value: item as Waiting | "ask",
              category: "Waiting for you",
              description: "Not loaded. It would run with your rights",
            })),
            {
              title: `${state()?.ask === false ? "[ ]" : "[x]"} Ask before loading`,
              value: "ask" as const,
              category: "Every project",
              description: state()?.ask === false ? "Off: a project's plugins run when you open it" : "On: a new or changed plugin waits",
            },
          ]}
          onSelect={(option) =>
            option.value === "ask" ? void flip().catch((error: unknown) => toast.error(error)) : setChosen(option.value)
          }
          onCancel={() => dialog.clear()}
        />
      }
    >
      {(item) => (
        <DialogSelect
          title={`Load ${name(item())}?`}
          options={[
            { title: "Not now", value: "no" as const, description: "It stays off. The rest of OpenCode works" },
            {
              title: "Approve",
              value: "yes" as const,
              description: "Runs its code with your rights, until its files change",
            },
          ]}
          onSelect={(option) =>
            option.value === "yes" ? void approve(item()).catch((error: unknown) => toast.error(error)) : setChosen(undefined)
          }
          onCancel={() => setChosen(undefined)}
        />
      )}
    </Show>
  )
}

function Commands(props: { context: Plugin.Context }) {
  const plugins = usePlugin()
  const dialog = useDialog()
  const asked = new Set<string>()
  const show = () => props.context.ui.dialog.show(() => <ProjectPluginsDialog context={props.context} />)
  // Asks once for each version of a plugin, and never over another dialog; /project-plugins has it at any time.
  createEffect(
    on(
      () => [JSON.stringify(plugins.server()), JSON.stringify(plugins.list()), dialog.stack.length] as const,
      () => {
        // A held plugin is listed as failed, so nothing is asked of the server when all is well.
        const held = plugins.server().some((plugin) => ProjectPlugins.held(plugin.state)) || ProjectPlugins.waiting(process.cwd()).length > 0
        if (!held || dialog.stack.length > 0) return
        void load(props.context)
          .then((state) => {
            const fresh = state.waiting.filter((item) => !asked.has(item.digest))
            if (fresh.length === 0 || dialog.stack.length > 0) return
            for (const item of fresh) asked.add(item.digest)
            show()
          })
          .catch(() => undefined)
      },
    ),
  )
  onCleanup(() => asked.clear())
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "plugins.project",
        title: "Project plugins",
        group: "System",
        slash: { name: "project-plugins" },
        palette: true,
        run: show,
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
