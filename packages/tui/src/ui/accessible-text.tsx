import type { ResolvedTheme } from "@opencode/theme/tui"
import { Show } from "solid-js"
import { useConfig } from "../config"
import { WORDS, type NodeState } from "../feature-plugins/sidebar/orchestration-motion"
import {
  ISOLATION_BORDER,
  REVERSIBILITY_BADGE,
  ROLE_FACE,
  identityPair,
  type AgentRole,
  type IsolationTier,
  type Reversibility,
} from "./visual-language"

/**
 * Accessible text mode (`U15`): follows the existing `animations === false` setting with no second setting.
 * Every state change reads as one plain sentence with no motion and no ASCII faces.
 */

export interface StateUpdate {
  readonly role: AgentRole
  readonly state: NodeState
  readonly detail?: string
  readonly isolation?: IsolationTier
  readonly reversibility?: Reversibility
}

const ROLE_NAME: Readonly<Record<AgentRole, string>> = {
  lead: "Lead",
  scout: "Scout",
  builder: "Builder",
  judge: "Judge",
}

const ISOLATION_PHRASE: Readonly<Record<IsolationTier, string>> = {
  in_place: "in place",
  worktree: "in a worktree",
  sandbox: "in a sandbox",
  container: "in a container",
}

export function useAccessibleTextMode() {
  const config = useConfig().data
  return () => config.animations === false
}

export function formatStateSentence(update: StateUpdate): string {
  const verb =
    update.state === "passed" || update.state === "failed" || update.state === "escalated" || update.state === "finished" || update.state === "stopped"
      ? update.state
      : update.state === "waiting"
        ? "waiting for your approval"
        : `is ${WORDS[update.state]}`
  const detail = update.detail ? ` (${update.detail})` : ""
  const isolation = update.isolation ? ` ${ISOLATION_PHRASE[update.isolation]}` : ""
  const rev = update.reversibility ? `, ${REVERSIBILITY_BADGE[update.reversibility].label}` : ""
  return `${ROLE_NAME[update.role]} ${verb}${detail}${isolation}${rev}.`
}

export function AccessibleStatusLine(props: { theme: ResolvedTheme; update: StateUpdate }) {
  const plain = useAccessibleTextMode()
  const identity = () => identityPair(props.theme)
  return (
    <Show
      when={!plain()}
      fallback={<text fg={props.theme.text.base}>{formatStateSentence(props.update)}</text>}
    >
      <text fg={props.theme.text.base}>
        <span style={{ fg: identity().fg, bg: identity().bg }}>
          {` ${ROLE_FACE[props.update.role].face} ${ROLE_FACE[props.update.role].label} `}
        </span>
        {` ${WORDS[props.update.state]}`}
        {props.update.detail ? ` · ${props.update.detail}` : ""}
        {props.update.isolation ? ` · ${ISOLATION_BORDER[props.update.isolation].sample} ${ISOLATION_BORDER[props.update.isolation].label}` : ""}
        {props.update.reversibility ? ` · ${REVERSIBILITY_BADGE[props.update.reversibility].glyph}` : ""}
      </text>
    </Show>
  )
}
