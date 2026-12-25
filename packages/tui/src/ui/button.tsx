import { createSignal, For } from "solid-js"
import { useTheme } from "../context/theme"

export type ButtonVariant = "primary" | "secondary" | "destructive"

export interface ButtonSpec {
  readonly id: string
  readonly label: string
  readonly shortcut?: string
  readonly variant?: ButtonVariant
  readonly disabled?: boolean
  readonly onPress: () => void
}

/**
 * One clickable label for rows and cards. Colors follow the `action` roles: `primary` for the main choice, `secondary`
 * for the others, `destructive` for what stops or removes. A disabled button ignores the mouse.
 */
export function Button(props: {
  label: string
  shortcut?: string
  onPress: () => void
  variant?: ButtonVariant
  disabled?: boolean
}) {
  const theme = useTheme()
  const [hovered, setHovered] = createSignal(false)
  const variant = () => props.variant ?? "secondary"
  const background = () => {
    if (props.disabled) return undefined
    const action = theme.background.action
    if (variant() === "primary") return hovered() ? action.primary.hovered : action.primary.base
    return variant() === "destructive" ? action.destructive.base : action.secondary.base
  }
  const color = () => {
    if (props.disabled) return theme.text.muted
    const action = theme.text.action
    if (variant() === "primary") return action.primary.base
    if (variant() === "destructive") return action.destructive.base
    return hovered() ? action.secondary.hovered : action.secondary.base
  }
  const text = () => (props.shortcut ? `${props.label} [${props.shortcut}]` : props.label)
  return (
    <box
      flexShrink={0}
      paddingLeft={1}
      paddingRight={1}
      backgroundColor={background()}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
      onMouseUp={(event) => {
        // A button inside a clickable row must not also trigger the row.
        event.stopPropagation()
        if (!props.disabled) props.onPress()
      }}
    >
      <text fg={color()} wrapMode="none">
        {text()}
      </text>
    </box>
  )
}

export function ButtonBar(props: { buttons: readonly ButtonSpec[]; gap?: number }) {
  return (
    <box flexDirection="row" flexWrap="wrap" columnGap={props.gap ?? 1}>
      <For each={props.buttons}>
        {(item) => (
          <Button
            label={item.label}
            shortcut={item.shortcut}
            variant={item.variant}
            disabled={item.disabled}
            onPress={item.onPress}
          />
        )}
      </For>
    </box>
  )
}

export type ButtonSurface =
  | "toolRow"
  | "blockCard"
  | "sessionHeader"
  | "receipt"
  | "diffViewer"
  | "mcpSidebar"
  | "automation"
  | "skillChip"
  | "agentFloor"
  | "home"

interface SurfaceButtonTemplate {
  readonly id: string
  readonly label: string
  readonly shortcut: string
  readonly variant?: ButtonVariant
}

// U18 button sets for every screen in the frontend plan table, each paired with its key.
// Pause and Resume intentionally wait for core support.
export const SCREEN_BUTTON_SETS: Readonly<Record<ButtonSurface, readonly SurfaceButtonTemplate[]>> = {
  toolRow: [
    { id: "expand", label: "Expand", shortcut: "e" },
    { id: "copy", label: "Copy", shortcut: "c" },
    { id: "retry", label: "Retry", shortcut: "r" },
  ],
  blockCard: [
    { id: "allow", label: "Allow", shortcut: "a", variant: "primary" },
    { id: "deny", label: "Deny", shortcut: "d", variant: "destructive" },
    { id: "cancel", label: "Cancel", shortcut: "x" },
  ],
  sessionHeader: [
    { id: "steer", label: "Steer", shortcut: "s" },
    { id: "undo", label: "Undo", shortcut: "u" },
    { id: "stop", label: "Stop", shortcut: "x", variant: "destructive" },
  ],
  receipt: [
    { id: "diff", label: "Open diff", shortcut: "d", variant: "primary" },
    { id: "undo", label: "Undo", shortcut: "u" },
    { id: "copy", label: "Copy", shortcut: "c" },
  ],
  diffViewer: [
    { id: "prev", label: "Prev", shortcut: "p" },
    { id: "next", label: "Next", shortcut: "n" },
    { id: "copy", label: "Copy", shortcut: "c" },
  ],
  mcpSidebar: [
    { id: "open", label: "Open", shortcut: "o", variant: "primary" },
    { id: "reconnect", label: "Reconnect", shortcut: "r" },
  ],
  automation: [
    { id: "run", label: "Run now", shortcut: "r", variant: "primary" },
    { id: "toggle", label: "Disable", shortcut: "d", variant: "destructive" },
  ],
  skillChip: [
    { id: "pin", label: "Pin", shortcut: "p" },
    { id: "update", label: "Update", shortcut: "u" },
    { id: "disable", label: "Disable", shortcut: "d", variant: "destructive" },
  ],
  agentFloor: [
    { id: "open", label: "Open", shortcut: "o", variant: "primary" },
    { id: "steer", label: "Steer", shortcut: "s" },
    { id: "cancel", label: "Cancel agent", shortcut: "c" },
    { id: "stop", label: "Stop", shortcut: "x", variant: "destructive" },
  ],
  home: [
    { id: "new", label: "New session", shortcut: "n", variant: "primary" },
    { id: "resume", label: "Resume", shortcut: "r" },
    { id: "settings", label: "Settings", shortcut: "s" },
  ],
}

export function buildScreenButtons(
  surface: ButtonSurface,
  handlers: Readonly<Record<string, (() => void) | undefined>>,
): ButtonSpec[] {
  return SCREEN_BUTTON_SETS[surface].map((item) => {
    const handler = handlers[item.id]
    return {
      id: item.id,
      label: item.label,
      shortcut: item.shortcut,
      variant: item.variant,
      disabled: !handler,
      onPress: handler ?? (() => {}),
    }
  })
}
