import type { ResolvedTheme } from "@opencode/theme/tui"
import { For } from "solid-js"

/**
 * Shared harness visual language (`U13`, Frontend Plan §10):
 * - Border style encodes isolation (single = in place, double = worktree, heavy = container/sandbox).
 * - Colour encodes outcome only (semantic `text.feedback.*` tokens); agent identity uses `text.identity`/`background.identity`.
 * - Motion means live now; still means quiet.
 * - Face encodes role (plain ASCII, fixed width, no emoji).
 * - Badge encodes reversibility (tested one-cell glyphs).
 */

export type IsolationTier = "in_place" | "worktree" | "sandbox" | "container"
export type OutcomeKind = "info" | "success" | "warning" | "error"
export type Reversibility = "undoable" | "snapshot" | "irreversible"
export type AgentRole = "lead" | "scout" | "builder" | "judge"

export const ISOLATION_BORDER: Readonly<
  Record<IsolationTier, { readonly style: "single" | "double" | "heavy"; readonly sample: string; readonly label: string }>
> = {
  in_place: { style: "single", sample: "─", label: "in place" },
  worktree: { style: "double", sample: "═", label: "worktree" },
  sandbox: { style: "heavy", sample: "━", label: "sandbox" },
  container: { style: "heavy", sample: "━", label: "container" },
}

export const REVERSIBILITY_BADGE: Readonly<Record<Reversibility, { readonly glyph: string; readonly label: string }>> = {
  undoable: { glyph: "↺", label: "undoable" },
  snapshot: { glyph: "◌", label: "snapshot only" },
  irreversible: { glyph: "!", label: "irreversible" },
}

export const ROLE_FACE: Readonly<Record<AgentRole, { readonly face: string; readonly label: string }>> = {
  lead: { face: "[o_o]", label: "lead" },
  scout: { face: "(o.o)", label: "scout" },
  builder: { face: "{o_o}", label: "builder" },
  judge: { face: "<o_o>", label: "judge" },
}

export const outcomeColor = (theme: ResolvedTheme, outcome: OutcomeKind) => theme.text.feedback[outcome].base

export const identityPair = (theme: ResolvedTheme) => ({
  fg: theme.text.identity.base,
  bg: theme.background.identity.base,
})

export function VisualLanguageLegend(props: { theme: ResolvedTheme }) {
  const theme = props.theme
  const identity = identityPair(theme)
  const outcomes: ReadonlyArray<{ readonly kind: OutcomeKind; readonly label: string }> = [
    { kind: "info", label: "info" },
    { kind: "success", label: "success" },
    { kind: "warning", label: "warning" },
    { kind: "error", label: "error" },
  ]
  const borders: ReadonlyArray<IsolationTier> = ["in_place", "worktree", "sandbox"]
  const roles: ReadonlyArray<AgentRole> = ["lead", "scout", "builder", "judge"]
  const badges: ReadonlyArray<Reversibility> = ["undoable", "snapshot", "irreversible"]

  const borderLine = borders.map((tier) => `${ISOLATION_BORDER[tier].sample} ${ISOLATION_BORDER[tier].label}`).join("  ")
  const badgeLine = badges.map((kind) => `${REVERSIBILITY_BADGE[kind].glyph} ${REVERSIBILITY_BADGE[kind].label}`).join("  ")

  return (
    <box paddingTop={1}>
      <text fg={theme.text.base}>
        <b>Visual language</b>
      </text>
      <text fg={theme.text.base}>
        <span style={{ fg: theme.text.muted }}>Border (isolation): </span>
        {borderLine}
      </text>
      <text fg={theme.text.base}>
        <span style={{ fg: theme.text.muted }}>Colour (outcome): </span>
        <For each={outcomes}>
          {(item, index) => (
            <span style={{ fg: outcomeColor(theme, item.kind) }}>
              {index() > 0 ? "  " : ""}
              {item.label}
            </span>
          )}
        </For>
      </text>
      <text fg={theme.text.base}>
        <span style={{ fg: theme.text.muted }}>Role: </span>
        <For each={roles}>
          {(role, index) => (
            <>
              {index() > 0 ? " " : ""}
              <span style={{ fg: identity.fg, bg: identity.bg }}>{` ${ROLE_FACE[role].face} ${ROLE_FACE[role].label} `}</span>
            </>
          )}
        </For>
      </text>
      <text fg={theme.text.base}>
        <span style={{ fg: theme.text.muted }}>Reversibility: </span>
        {badgeLine}
      </text>
      <text fg={theme.text.muted}>Motion: moving means live now; still means quiet.</text>
    </box>
  )
}
