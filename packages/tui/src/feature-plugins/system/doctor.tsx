import { Doctor } from "../../util/doctor-checks"
import { Plugin } from "@opencode/plugin/tui"
import { createResource, createSignal, onMount, Show } from "solid-js"
import { DialogMcp } from "../../component/dialog-mcp"
import { ButtonBar } from "../../ui/button"
import { useDialog } from "../../ui/dialog"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"
import { fetchDoctorChecks } from "../../util/doctor"
import { openCenter } from "./center-model"
import { SafetyDialog } from "./safety-switches"

const id = "opencode.doctor"

/** Reads what the checks need from the server. A read that fails counts as the thing being unavailable, never as healthy. */
export function loadDoctorChecks(context: Plugin.Context) {
  return fetchDoctorChecks(context.client, context.location)
}

export function DoctorDialog(props: {
  context: Plugin.Context
  checks?: readonly Doctor.DoctorCheck[]
  onApproveFix?: (check: Doctor.DoctorCheck) => void
}) {
  const dialog = useDialog()
  const toast = useToast()
  onMount(() => dialog.setSize("xlarge"))
  const [confirmFix, setConfirmFix] = createSignal<Doctor.DoctorCheck | undefined>()

  const [loaded] = createResource(() => props.checks ?? loadDoctorChecks(props.context))

  const checks = () => props.checks ?? loaded() ?? []

  const runApprovedFix = (check: Doctor.DoctorCheck) => {
    setConfirmFix(undefined)
    if (props.onApproveFix) {
      props.onApproveFix(check)
      return
    }
    if (check.fixCommand === "/mcps") {
      dialog.replace(() => <DialogMcp />)
      return
    }
    if (check.fixCommand === "/safety") {
      dialog.replace(() => <SafetyDialog context={props.context} />)
      return
    }
    if (check.fixCommand === "/blackboard") {
      dialog.clear()
      const route = props.context.ui.router.current()
      props.context.ui.router.navigate({
        type: "plugin",
        name: "blackboard",
        id: "opencode.blackboard",
        data: route.type === "session" ? { sessionID: route.sessionID } : {},
      })
      return
    }
    if (check.fixCommand?.startsWith("/recovery")) {
      dialog.clear()
      const route = props.context.ui.router.current()
      props.context.ui.router.navigate({
        type: "plugin",
        name: "recovery",
        id: "opencode.recovery",
        data: {
          ...(route.type === "session" ? { sessionID: route.sessionID } : {}),
          history: check.fixCommand.endsWith("history"),
        },
      })
      return
    }
    if (check.fixCommand === "/artifacts") {
      dialog.clear()
      const route = props.context.ui.router.current()
      props.context.ui.router.navigate({
        type: "plugin",
        name: "artifacts",
        id: "opencode.artifacts",
        data: route.type === "session" ? { sessionID: route.sessionID } : {},
      })
      return
    }
    if (check.fixCommand === "/models" || check.fixCommand === "/omniroute") {
      dialog.clear()
      return openCenter(props.context, check.fixCommand === "/models" ? "models" : "gateway")
    }
    toast.show({ variant: "info", message: `Run ${check.fixCommand ?? check.fixLabel}` })
  }

  const badge = (status: Doctor.CheckStatus) => (status === "ok" ? "[✓]" : status === "warn" ? "[!]" : "[✗]")

  const options = (): DialogSelectOption<Doctor.DoctorCheck>[] =>
    checks().map((check) => ({
      title: `${badge(check.status)} ${check.title}`,
      category: check.status === "ok" ? "Healthy" : "Needs attention",
      value: check,
      description: check.fixLabel ? `${check.detail} · Fix: ${check.fixLabel}` : check.detail,
    }))

  return (
    <Show
      when={confirmFix()}
      fallback={
        <DialogSelect<Doctor.DoctorCheck>
          title="OpenCode Doctor"
          placeholder="Filter health checks..."
          options={options()}
          onSelect={(option) => {
            if (!option.value.fixLabel) {
              toast.show({ variant: "success", message: `${option.value.title}: ${option.value.detail}` })
              return
            }
            setConfirmFix(option.value)
          }}
          onCancel={() => dialog.clear()}
        />
      }
    >
      {(check) => (
        <box flexDirection="column" gap={1} padding={1}>
          <text fg={props.context.theme.text.base}>
            <b>{`Approve fix for ${check().title}?`}</b>
          </text>
          <text fg={props.context.theme.text.muted} wrapMode="word">
            {`Issue: ${check().detail}`}
          </text>
          <text fg={props.context.theme.text.base} wrapMode="word">
            {`Fix: ${check().fixLabel} (${check().fixCommand ?? "manual"})`}
          </text>
          <ButtonBar
            buttons={[
              {
                id: "approve",
                label: "Run fix",
                shortcut: "y",
                variant: "primary",
                onPress: () => runApprovedFix(check()),
              },
              {
                id: "cancel",
                label: "Cancel",
                shortcut: "n",
                onPress: () => setConfirmFix(undefined),
              },
            ]}
          />
        </box>
      )}
    </Show>
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "system.doctor",
        title: "Run harness health checks (/doctor)",
        group: "System",
        slash: { name: "doctor" },
        palette: true,
        run() {
          props.context.ui.dialog.show(() => <DoctorDialog context={props.context} />)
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
