import type { ChangeEntry } from "@opencode/client"
import type { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { ChangeDrawerDialog } from "../change-drawer"
import { StoryFooter } from "./footer"
import type { Story } from "./index"

const INITIAL: readonly ChangeEntry[] = [
  {
    id: "chg_2",
    sessionID: "ses_story",
    callID: "call_2",
    tool: "edit",
    directory: "/repo",
    paths: ["packages/tui/src/app.tsx"],
    timeCreated: 2000,
  },
  {
    id: "chg_1",
    sessionID: "ses_story",
    callID: "call_1",
    tool: "write",
    directory: "/repo",
    paths: ["packages/tui/src/ui/button.tsx", "packages/tui/test/ui/button.test.tsx"],
    timeCreated: 1000,
  },
]

function ChangeDrawerStory(props: { context: Plugin.Context }) {
  const [entries, setEntries] = createSignal<readonly ChangeEntry[]>(INITIAL)
  const [status, setStatus] = createSignal("ready")

  return (
    <box flexDirection="column" width="100%" height="100%" justifyContent="space-between">
      <ChangeDrawerDialog
        context={props.context}
        sessionID="ses_story"
        entries={entries()}
        onUndo={(entry) => {
          setEntries((cur) => cur.filter((item) => item.id !== entry.id))
          setStatus(`undid ${entry.id}`)
          return { restored: [...entry.paths], skipped: [] }
        }}
      />
      <StoryFooter
        context={props.context}
        title="U10 Change Drawer"
        status={status()}
        controls={[
          { shortcut: "u", label: "undo selected" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const changeDrawerStory: Story = {
  id: "change-drawer",
  title: "U10 Change Drawer (H5 undo)",
  render: (context) => <ChangeDrawerStory context={context} />,
}
