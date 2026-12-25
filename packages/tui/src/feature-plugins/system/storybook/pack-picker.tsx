import type { PacksEntry } from "@opencode/client"
import type { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { PackPickerDialog } from "../pack-picker"
import { StoryFooter } from "./footer"
import type { Story } from "./index"

const INITIAL_PACKS: readonly PacksEntry[] = [
  {
    name: "developer",
    description: "Code review, test audit, and git workflow skills",
    skills: [
      { name: "test-audit", standing: "active" },
      { name: "git-commit", standing: "library" },
    ],
    mcp: ["github"],
    ready: false,
  },
  {
    name: "research",
    description: "Literature search and document extraction skills",
    skills: [
      { name: "pdf", standing: "active" },
      { name: "graphify", standing: "active" },
    ],
    mcp: ["context7"],
    ready: true,
  },
]

function PackPickerStory(props: { context: Plugin.Context }) {
  const [packs, setPacks] = createSignal<readonly PacksEntry[]>(INITIAL_PACKS)
  const [status, setStatus] = createSignal("ready")

  return (
    <box flexDirection="column" width="100%" height="100%" justifyContent="space-between">
      <PackPickerDialog
        context={props.context}
        packs={packs()}
        onApply={(name) => {
          const activated: string[] = []
          setPacks((cur) =>
            cur.map((pack) => {
              if (pack.name !== name) return pack
              const skills = pack.skills.map((s) => {
                if (s.standing === "library") {
                  activated.push(s.name)
                  return { ...s, standing: "active" as const }
                }
                return s
              })
              return { ...pack, skills, ready: skills.every((s) => s.standing === "active") }
            }),
          )
          setStatus(`applied ${name}`)
          return { name, activated, alreadyActive: [], held: [], missing: [] }
        }}
      />
      <StoryFooter
        context={props.context}
        title="I13 Pack Picker"
        status={status()}
        controls={[
          { shortcut: "enter", label: "apply pack" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const packPickerStory: Story = {
  id: "pack-picker",
  title: "I13 Workload Pack Picker (/packs)",
  render: (context) => <PackPickerStory context={context} />,
}
