import type { ScrollBoxRenderable } from "@opentui/core"
import { createEffect, createSignal, on, onMount, type ParentProps } from "solid-js"
import { useDialog } from "./dialog"
import { useTerminalDimensions } from "../util/terminal-dimensions"

/** A dialog's list: as tall as its rows, never taller than the screen, with a scroll bar that follows the selected row. */
export function DialogScroll(props: ParentProps<{ readonly selected?: number; readonly reserve?: number; readonly rows: number }>) {
  const dimensions = useTerminalDimensions()
  const [scroll, setScroll] = createSignal<ScrollBoxRenderable>()
  const dialog = useDialog()
  const reserve = () => props.reserve ?? 12
  // A short terminal gives up the gap above the dialog first, then rows.
  const limit = () => {
    const below = dimensions().height - Math.floor(dimensions().height / 4) - reserve()
    return below >= 8 ? below : Math.max(3, Math.min(8, dimensions().height - reserve()))
  }
  onMount(() => dialog.setFit(true))

  createEffect(
    on([() => props.selected, scroll], ([selected, box]) => {
      if (selected === undefined || !box || box.isDestroyed) return
      queueMicrotask(() => {
        const row = box.isDestroyed ? undefined : box.getChildren()[selected]
        if (row) box.scrollChildIntoView(row.id)
      })
    }),
  )

  return (
    <scrollbox ref={setScroll} height={Math.min(limit(), Math.max(1, props.rows))} flexShrink={1} scrollX={false}>
      {props.children}
    </scrollbox>
  )
}
