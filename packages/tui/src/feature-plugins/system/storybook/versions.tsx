import type { VersionsEntry } from "@opencode/client"
import type { Plugin } from "@opencode/plugin/tui"
import { VersionsDialog } from "../versions"
import { StoryFooter } from "./footer"
import type { Story } from "./index"

const ENTRIES: readonly VersionsEntry[] = [
  {
    id: "hv_0003",
    parent: "hv_0002",
    kind: "skill",
    what: "Try candidate skill-x",
    why: "evolve trial failed benchmark",
    madeBy: "evolve",
    snapshot: "abc12345",
    scoreBefore: 0.72,
    scoreAfter: 0.58,
    status: "quarantined",
    timeCreated: 3000,
  },
  {
    id: "hv_0002",
    parent: "hv_0001",
    kind: "config",
    what: "Enable session_rollover",
    why: "trial reverted by owner",
    madeBy: "you",
    snapshot: "def67890",
    scoreBefore: 0.71,
    scoreAfter: 0.70,
    status: "rolled_back",
    timeCreated: 2000,
  },
  {
    id: "hv_0000",
    parent: null,
    kind: "code",
    what: "Factory baseline",
    why: "initial capture",
    madeBy: "you",
    snapshot: "b3b30005e4",
    scoreBefore: null,
    scoreAfter: 0.72,
    status: "kept",
    timeCreated: 1000,
  },
]

function VersionsStory(props: { context: Plugin.Context }) {
  return (
    <box flexDirection="column" width="100%" height="100%" justifyContent="space-between">
      <VersionsDialog
        context={props.context}
        entries={ENTRIES}
        status={{ running: "hv_0002", knownGood: "hv_0000" }}
        onPreview={(versionID) => ({
          id: versionID,
          ok: true,
          commit: "b3b30005e4",
          files: 1317,
          config: ["/home/user/.config/opencode/opencode.json"],
          problems: [],
        })}
        onRollback={(versionID) => ({
          id: versionID,
          ok: true,
          commit: "b3b30005e4",
          restored: 1314,
          recorded: "hv_0004",
          problems: [],
        })}
      />
      <StoryFooter
        context={props.context}
        title="V16 Versions & Rollback"
        controls={[
          { shortcut: "enter", label: "details" },
          { shortcut: "d", label: "diff" },
          { shortcut: "r", label: "rollback" },
          { shortcut: "f", label: "factory" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const versionsStory: Story = {
  id: "versions",
  title: "V16 Versions & Rollback (/versions)",
  render: (context) => <VersionsStory context={context} />,
}
