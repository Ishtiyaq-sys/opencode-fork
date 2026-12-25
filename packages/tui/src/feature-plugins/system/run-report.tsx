import { Plugin } from "@opencode/plugin/tui"
import { DialogAlert } from "../../ui/dialog-alert"
import { useToast } from "../../ui/toast"

const id = "opencode.run-report"

/** Shows the last turn's report for the open session, or says why it cannot. */
export function showReport(context: Plugin.Context, toast: { error: (error: Error) => void }) {
  const route = context.ui.router.current()
  if (route.type !== "session") return toast.error(new Error("Open a session to report on it"))
  return context.client.experimental.session
    .report({ sessionID: route.sessionID })
    .then((report) => context.ui.dialog.show(() => <DialogAlert title="Last turn" message={report} />))
    .catch((error: unknown) => toast.error(error instanceof Error ? error : new Error(String(error))))
}

function Commands(props: { context: Plugin.Context }) {
  const toast = useToast()
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "run.report",
        title: "Report on the last turn",
        group: "System",
        slash: { name: "report" },
        palette: true,
        run() {
          void showReport(props.context, toast)
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({ append: "app", render: () => <Commands context={context} /> })
  },
})
