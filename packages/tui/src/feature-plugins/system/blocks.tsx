import type { Block } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { createResource, createSignal, Show } from "solid-js"
import { ButtonBar, buildScreenButtons } from "../../ui/button"
import { DialogSelect } from "../../ui/dialog-select"
import { useDialog } from "../../ui/dialog"
import { useToast } from "../../ui/toast"

const id = "opencode.blocks"

const OUTCOMES = [
  { title: "Allow", value: "granted" as const, description: "Settle it and wake the session; an approval is saved as a permission rule" },
  { title: "Deny", value: "denied" as const, description: "Settle it and tell the session the answer was no" },
  { title: "Cancel the call", value: "cancelled" as const, description: "Drop the call without allowing or denying" },
]

export function BlockCardActions(props: { onAllow?: () => void; onDeny?: () => void; onCancel?: () => void }) {
  return (
    <ButtonBar
      buttons={buildScreenButtons("blockCard", {
        allow: props.onAllow,
        deny: props.onDeny,
        cancel: props.onCancel,
      })}
    />
  )
}

/** The calls that stopped for a person, oldest first. Answering one wakes its session once. */
export function BlocksDialog(props: { context: Plugin.Context }) {
  const dialog = useDialog()
  const toast = useToast()
  const [chosen, setChosen] = createSignal<Block>()
  const [blocks, { refetch }] = createResource(() =>
    props.context.client.experimental.block.list({ open: "true" }).catch((error: unknown) => {
      toast.error(error)
      return []
    }),
  )
  const answer = (block: Block, outcome: (typeof OUTCOMES)[number]["value"]) =>
    props.context.client.experimental.block
      .answer({ blockID: block.id, outcome })
      .then(() => {
        setChosen(undefined)
        void refetch()
      })
      .catch((error: unknown) => toast.error(error))
  return (
    <Show
      when={chosen()}
      fallback={
        <DialogSelect
          title="Blocked calls"
          options={(blocks() ?? []).map((block) => ({
            title: block.summary,
            value: block,
            description: `${block.kind}${block.tool ? ` · ${block.tool}` : ""}`,
          }))}
          emptyView={<text>Nothing is waiting for you.</text>}
          onSelect={(option) => setChosen(option.value)}
          onCancel={() => dialog.clear()}
        />
      }
    >
      {(block) => (
        <DialogSelect
          title={block().summary}
          options={OUTCOMES}
          onSelect={(option) => void answer(block(), option.value)}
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
        id: "blocks.answer",
        title: "Answer blocked calls",
        group: "System",
        slash: { name: "blocks" },
        palette: true,
        run() {
          props.context.ui.dialog.show(() => <BlocksDialog context={props.context} />)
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
