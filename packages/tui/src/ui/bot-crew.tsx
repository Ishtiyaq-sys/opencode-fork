import type { ResolvedTheme } from "@opencode/theme/tui"
import { For, Show } from "solid-js"
import type { NodeState } from "../feature-plugins/sidebar/orchestration-motion"
import { BotSprite } from "../component/companion"
import type { Activity, Skin } from "../../../../vendor/companion/ethereal-v5/src/index.mjs"
import { formatStateSentence, useAccessibleTextMode } from "./accessible-text"
import { identityPair, outcomeColor, type AgentRole } from "./visual-language"

export interface BotCrewMember {
  readonly id: string
  readonly role: AgentRole
  readonly label: string
  readonly state: NodeState
}

export interface BotHandoff {
  readonly from: AgentRole
  readonly to: AgentRole
  readonly label?: string
}

/** Each harness role as one of the package's own helper bots (`DEFAULT_CHILDREN`), the lead as the Ethereal planner. */
export const CREW: Record<AgentRole, { skin: Skin; role: string }> = {
  lead: { skin: "Ethereal", role: "Planner" },
  scout: { skin: "Aeon", role: "Researcher" },
  builder: { skin: "Wraith", role: "Implementer" },
  judge: { skin: "Seraph", role: "Verifier" },
}

/** What a node's state looks like on a helper bot. */
export const POSE: Record<NodeState, Activity> = {
  handoff: "Materialize",
  waiting: "Approval",
  conducting: "Thinking",
  checking: "Scanning",
  working: "Working",
  passed: "Success",
  failed: "Error",
  escalated: "Approval",
  finished: "Idle",
  stopped: "Idle",
}

const settled = (state: NodeState) => state === "passed" || state === "failed" || state === "escalated" || state === "finished" || state === "stopped"

/**
 * The crew at work, as Ethereal helper bots with their names under them. With animations off it is plain sentences, and
 * a bot moves only while its work is still going.
 */
export function BotCrewStrip(props: { theme: ResolvedTheme; members: readonly BotCrewMember[]; handoff?: BotHandoff }) {
  const plainText = useAccessibleTextMode()
  const stateFg = (state: NodeState) => {
    if (state === "passed") return outcomeColor(props.theme, "success")
    if (state === "failed") return outcomeColor(props.theme, "error")
    if (state === "waiting" || state === "escalated") return outcomeColor(props.theme, "warning")
    return identityPair(props.theme).fg
  }
  const bot = (role: AgentRole, state: NodeState) => (
    <BotSprite theme={props.theme} skin={CREW[role].skin} role={CREW[role].role} activity={POSE[state]} moving={!settled(state)} />
  )

  return (
    <Show when={props.members.length > 0}>
      <Show
        when={!plainText()}
        fallback={
          <box flexDirection="column">
            <For each={props.members}>
              {(member) => (
                <text fg={props.theme.text.base}>
                  {formatStateSentence({ role: member.role, state: member.state, detail: member.label })}
                </text>
              )}
            </For>
          </box>
        }
      >
        <box flexDirection="row" gap={2}>
          <For each={props.members}>
            {(member) => (
              <box flexDirection="column" alignItems="center" flexShrink={0}>
                {bot(member.role, member.state)}
                <text fg={stateFg(member.state)} wrapMode="none">
                  {member.label}
                </text>
              </box>
            )}
          </For>
          <Show when={props.handoff}>
            {(link) => (
              <box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
                {bot(link().from, "handoff")}
                <text fg={props.theme.text.muted} wrapMode="none">
                  {`→${link().label ? ` ${link().label} ` : " "}→`}
                </text>
                {bot(link().to, "working")}
              </box>
            )}
          </Show>
        </box>
      </Show>
    </Show>
  )
}
