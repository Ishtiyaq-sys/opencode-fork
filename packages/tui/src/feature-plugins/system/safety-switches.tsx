import { Plugin } from "@opencode/plugin/tui"
import { createResource } from "solid-js"
import { DialogSelect } from "../../ui/dialog-select"
import { useDialog } from "../../ui/dialog"
import { useToast } from "../../ui/toast"

const id = "opencode.safety-switches"

// Opt-in hardening: each adds a prompt or a denial, so none is on by default. Switching writes `experimental.<key>` to the global config.
const SWITCHES = [
  { key: "mission_state", title: "Request tracking", description: "Track each part of a multi-part request and remind once when one is left open" },
  { key: "mcp_pin", title: "MCP tool pinning", description: "Ask again when an MCP server changes a tool's definition" },
  { key: "skill_pin", title: "Skill hash check", description: "Only accept skills whose files match a published SHA-256" },
  { key: "admission", title: "Extension allow-list", description: "Deny MCP servers, skills and plugins not listed in the extension manifest" },
] as const

/** Opt-in hardening flags with their current state; selecting one flips it. Closed by default so it never gets in the way. */
export function SafetyDialog(props: { context: Plugin.Context }) {
  const dialog = useDialog()
  const toast = useToast()
  const [state, { refetch }] = createResource(async () => {
    const documents = (await props.context.client.config.get()).flatMap((entry) =>
      entry.type === "document" ? [entry.info.experimental] : [],
    )
    // The highest-priority document that sets a flag decides it.
    return Object.fromEntries(
      SWITCHES.map((item) => [item.key, documents.findLast((doc) => doc?.[item.key] !== undefined)?.[item.key] === true]),
    ) as Record<(typeof SWITCHES)[number]["key"], boolean>
  })
  const flip = (key: (typeof SWITCHES)[number]["key"]) =>
    props.context.client.experimental.config
      .update({ experimental: { [key]: !state()?.[key] } })
      .then(() => refetch())
      .catch((error: unknown) => toast.error(error))
  return (
    <DialogSelect
      title="Safety switches"
      clippedDescriptionDetail
      options={SWITCHES.map((item) => ({
        title: `${state()?.[item.key] ? "[x]" : "[ ]"} ${item.title}`,
        value: item.key,
        description: item.description,
      }))}
      onSelect={(option) => void flip(option.value)}
      onCancel={() => dialog.clear()}
    />
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "safety.switches",
        title: "Safety switches",
        group: "System",
        slash: { name: "safety" },
        palette: true,
        run() {
          props.context.ui.dialog.show(() => <SafetyDialog context={props.context} />)
          // Wide enough for the switches' descriptions; a narrow terminal still clamps it.
          props.context.ui.dialog.set({ size: "large" })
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
