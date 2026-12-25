import { KeyEvent, TextAttributes } from "@opentui/core"
import { useRenderer } from "@opentui/solid"
import { createSignal, For } from "solid-js"
import type { Plugin } from "@opencode/plugin/tui"

const NAMES: Record<string, string> = {
  esc: "escape",
  enter: "return",
  del: "delete",
  tab: "tab",
  "←": "left",
  "→": "right",
}

/** The key a hint names ("x" in "x/Del", "Tab" in "1-6/Tab"), or undefined when it names none ("←/→" names left). */
export const hintKey = (hint: string) => {
  const token = hint.trim().split(" ")[0] ?? ""
  const names = token === "/" ? ["/"] : token.split("/")
  return names
    .map((name) => {
      const shift = /^shift\+/i.test(name)
      const bare = name.replace(/^shift\+/i, "")
      const key = NAMES[bare.toLowerCase()] ?? (/^[!-~]$/.test(bare) ? bare.toLowerCase() : undefined)
      return key ? { name: key, shift } : undefined
    })
    .find((key) => key !== undefined)
}

/**
 * A row of "key Label · key Label" hints where each hint is also a button: a click presses its key, so the mouse and the
 * keyboard always run the same command. A hint that names no key stays plain text.
 */
export function HintBar(props: { theme: Plugin.Context["theme"]; text: string; buttons?: boolean }) {
  const renderer = useRenderer()
  const [hovered, setHovered] = createSignal<number>()
  const press = (hint: string) => {
    const key = hintKey(hint)
    if (!key) return
    renderer.keyInput.emit(
      "keypress",
      new KeyEvent({
        ...key,
        ctrl: false,
        meta: false,
        option: false,
        number: /^\d$/.test(key.name),
        sequence: key.name.length === 1 ? key.name : "",
        raw: key.name.length === 1 ? key.name : "",
        eventType: "press",
        source: "raw",
      }),
    )
  }
  return (
    <box flexDirection="row" flexWrap="wrap" flexShrink={1} columnGap={props.buttons ? 1 : 0}>
      <For each={props.text.split(" · ").filter(Boolean)}>
        {(hint, index) => {
          const token = hint.split(" ")[0]!
          const active = () => hovered() === index() && hintKey(hint) !== undefined
          return (
            <box flexDirection="row" flexShrink={0}>
              <text fg={props.theme.text.muted} wrapMode="none">
                {index() > 0 && !props.buttons ? " · " : ""}
              </text>
              <text
                fg={active() ? props.theme.text.action.primary.selected : props.theme.text.muted}
                bg={props.buttons ? props.theme.background.raised.base : undefined}
                attributes={active() ? TextAttributes.UNDERLINE : undefined}
                wrapMode="none"
                onMouseOver={() => setHovered(index())}
                onMouseOut={() => setHovered(undefined)}
                onMouseUp={() => press(hint)}
              >
                {props.buttons ? " " : ""}
                <span style={{ fg: props.theme.text.base, attributes: TextAttributes.BOLD }}>{token}</span>
                {hint.slice(token.length)}
                {props.buttons ? " " : ""}
              </text>
            </box>
          )
        }}
      </For>
    </box>
  )
}
