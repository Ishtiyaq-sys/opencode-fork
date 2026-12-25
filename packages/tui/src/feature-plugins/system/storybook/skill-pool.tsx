import type { SkillPoolEntry } from "@opencode/client"
import type { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { SkillPoolDialog } from "../skill-pool"
import { StoryFooter } from "./footer"
import type { Story } from "./index"

const INITIAL: readonly SkillPoolEntry[] = [
  { name: "pdf", hash: "3f9a1c00aa", source: "~/.config/opencode/skills/pdf", state: "active", chosen: true, importedAt: 0, loads: 12, passed: 9, judged: 11, conflicts: [] },
  { name: "pdf", hash: "77b2e9d1bb", source: ".opencode/skill-library/pdf", state: "library", chosen: false, importedAt: 0, loads: 0, passed: 0, judged: 0, conflicts: [] },
  { name: "humanizer", hash: "a1c4f0e2cc", source: ".opencode/skills/humanizer", state: "active", chosen: false, importedAt: 0, loads: 30, passed: 21, judged: 25, conflicts: ["ponytail"] },
  { name: "learned-fix", hash: "0d0d0d0ddd", source: "learned", state: "draft", chosen: false, importedAt: 0, loads: 0, passed: 0, judged: 0, conflicts: [] },
]

function SkillPoolStory(props: { context: Plugin.Context }) {
  const [entries, setEntries] = createSignal<readonly SkillPoolEntry[]>(INITIAL)
  const [status, setStatus] = createSignal("ready")
  return (
    <box flexDirection="column" width="100%" height="100%" justifyContent="space-between">
      <SkillPoolDialog
        context={props.context}
        entries={entries()}
        onMove={(target, move) => {
          setEntries((current) =>
            current.map((row) => {
              if (move.kind === "pin") return row.name === target.name ? { ...row, chosen: row.hash === target.hash } : row
              return row.name === target.name && row.hash === target.hash ? { ...row, state: move.state } : row
            }),
          )
          setStatus(`${target.name} ${move.kind === "pin" ? "pinned" : move.state}`)
        }}
      />
      <StoryFooter
        context={props.context}
        title="P6 Skill pool"
        status={status()}
        controls={[
          { shortcut: "p", label: "pin" },
          { shortcut: "a/l/x", label: "active / library / disable" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const skillPoolStory: Story = {
  id: "skill-pool",
  title: "P6 Skill pool (/pool)",
  render: (context) => <SkillPoolStory context={context} />,
}
