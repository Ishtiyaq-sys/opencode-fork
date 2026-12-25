import { createEffect, on, Show } from "solid-js"
import { useRoute } from "../context/route"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { failedReads, keepFailedReads } from "../util/failed-reads"

/** One line over everything while something on screen could not be read, so an empty page is not taken for "nothing there". */
export function FailedReads() {
  const theme = useTheme()
  const route = useRoute()
  const dialog = useDialog()
  let before: ReadonlySet<string> = new Set()
  createEffect(on(() => route.data, () => keepFailedReads(new Set()), { defer: true }))
  // What only a closed dialog failed to read is no longer on screen.
  createEffect(
    on(
      () => dialog.stack.length > 0,
      (open) => {
        if (open) before = failedReads()
        if (!open) keepFailedReads(before)
      },
      { defer: true },
    ),
  )
  return (
    <Show when={failedReads().size > 0}>
      {/* Above dialogs (3000), below the reconnecting screen (10000). */}
      <box position="absolute" zIndex={3100} bottom={0} left={0} right={0} height={1} paddingLeft={1} backgroundColor={theme.background.raised.high}>
        <text fg={theme.text.feedback.error.base} wrapMode="none">
          {`Could not read ${[...failedReads()][0]}${failedReads().size > 1 ? ` and ${failedReads().size - 1} more` : ""} from the server; what is empty here may not be. See /doctor`}
        </text>
      </box>
    </Show>
  )
}
