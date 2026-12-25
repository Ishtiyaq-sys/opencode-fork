import type { Doctor } from "../../util/doctor-checks"
import { Plugin } from "@opencode/plugin/tui"
import { createResource, Show } from "solid-js"
import { loadDoctorChecks } from "../system/doctor"

/**
 * `U9`: what is worth knowing when the home screen opens. Quiet when everything is fine; otherwise one line that names the
 * worst problem and the command that fixes it, instead of a generic tip. Runs the same checks as `/doctor` and fixes nothing.
 */
export const todayStatus = (checks: readonly Doctor.DoctorCheck[]) => {
  const open = checks.filter((check) => check.status !== "ok")
  const worst = open.find((check) => check.status === "fail") ?? open[0]
  if (worst === undefined) return undefined
  return {
    tone: worst.status === "fail" ? ("error" as const) : ("warning" as const),
    text: `${open.length} ${open.length === 1 ? "check needs" : "checks need"} attention: ${worst.title}`,
    hint: worst.fixCommand ?? "/doctor",
  }
}

function Status(props: { context: Plugin.Context }) {
  // A failed read means the checks cannot say anything, so the home screen shows nothing rather than a false all-clear or an error.
  const [checks] = createResource(() => loadDoctorChecks(props.context).catch(() => []))
  const status = () => todayStatus(checks() ?? [])
  return (
    <Show when={status()}>
      {(current) => (
        <box gap={1} flexDirection="row" flexShrink={0}>
          <text fg={props.context.theme.text.base}>
            <span style={{ fg: props.context.theme.text.feedback[current().tone].base }}>⊙ </span>
            {current().text}
          </text>
          <text fg={props.context.theme.text.muted}>{current().hint}</text>
        </box>
      )}
    </Show>
  )
}

export default Plugin.define({
  id: "opencode.home.today",
  setup(context) {
    context.ui.slot({ append: "home.footer.status", render: () => <Status context={context} /> })
  },
})
