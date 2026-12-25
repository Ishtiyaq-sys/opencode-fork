import type { AutomationInfo } from "@opencode/client/promise"
import { Plugin } from "@opencode/plugin/tui"
import { createResource, createSignal, Match, Switch } from "solid-js"
import { useDialog } from "../../ui/dialog"
import { DialogAlert } from "../../ui/dialog-alert"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { DialogSelect } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"

type Trigger = AutomationInfo["trigger"]
type View =
  | { readonly type: "list" }
  | { readonly type: "one"; readonly item: AutomationInfo }
  | { readonly type: "result"; readonly item: AutomationInfo }
  | { readonly type: "delete"; readonly item: AutomationInfo }
  | { readonly type: "what" }
  | { readonly type: "when"; readonly prompt: string }
  | { readonly type: "custom"; readonly prompt: string }

const TIMES: ReadonlyArray<{ readonly title: string; readonly trigger: Trigger }> = [
  { title: "Every hour", trigger: { type: "every", every: "1 hour" } },
  { title: "Every day at 9:00", trigger: { type: "cron", cron: "0 9 * * *" } },
  { title: "Weekdays at 9:00", trigger: { type: "cron", cron: "0 9 * * 1-5" } },
  { title: "Every Monday at 9:00", trigger: { type: "cron", cron: "0 9 * * 1" } },
]

export const when = (trigger: Trigger) => {
  if (trigger.type === "every") return `every ${trigger.every}`
  if (trigger.type === "at") return `once at ${trigger.at}`
  if (trigger.type === "event") return `when ${trigger.server} reports ${trigger.event}`
  return TIMES.find((item) => item.trigger.type === "cron" && item.trigger.cron === trigger.cron)?.title.toLowerCase() ?? `cron ${trigger.cron}`
}

/** What a person typed for a time: a cron line, a date, or a length such as "2 hours". */
export const readTime = (text: string): Trigger => {
  const value = text.trim().replace(/^every\s+/i, "")
  if (/^\S+(\s+\S+){4}$/.test(value)) return { type: "cron", cron: value }
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return { type: "at", at: value }
  return { type: "every", every: value }
}

const date = (value: number | undefined) =>
  value === undefined ? undefined : new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })

const state = (item: AutomationInfo) =>
  [
    item.running ? "running now" : item.status === "active" ? `next ${date(item.nextDueAt) ?? "when its event comes"}` : item.status,
    item.lastRunAt === undefined ? "never ran" : `last ${date(item.lastRunAt)}${item.lastOutcome === "failed" ? ", failed" : ""}`,
  ].join(" · ")

export function AutomationsDialog(props: { context: Plugin.Context; sessionID?: string }) {
  const dialog = useDialog()
  const toast = useToast()
  const api = () => props.context.client.experimental.automation
  const [view, setView] = createSignal<View>({ type: "list" })
  const [items, { refetch }] = createResource(() => api().list())
  const at = <T extends View["type"]>(type: T) => {
    const current = view()
    return current.type === type ? (current as Extract<View, { type: T }>) : undefined
  }
  const home = () => setView({ type: "list" })
  const act = (work: Promise<unknown>, message: string) =>
    void work
      .then(() => {
        toast.show({ variant: "success", message })
        home()
        return refetch()
      })
      .catch((error: unknown) => toast.error(error))
  const create = (prompt: string, trigger: Trigger) =>
    act(
      api().create({ sessionID: props.sessionID, name: prompt.split("\n")[0]!.slice(0, 60), trigger, action: { type: "prompt", prompt } }),
      `Saved. It runs ${when(trigger)} and writes into this chat`,
    )
  const add = () => {
    if (props.sessionID) return setView({ type: "what" })
    toast.show({ variant: "info", message: "Open the chat it should write into first, then /automations" })
  }

  return (
    <Switch>
      <Match when={at("list")}>
        <DialogSelect
          title="Automations: work that starts by itself"
          options={[
            { title: "New automation", value: undefined as AutomationInfo | undefined, description: "Say what to do and how often" },
            ...(items() ?? []).map((item) => ({
              title: item.name,
              value: item as AutomationInfo | undefined,
              category: item.status === "active" ? "On" : "Off",
              description: `${when(item.trigger)} · ${state(item)}`,
            })),
          ]}
          onSelect={(option) => (option.value ? setView({ type: "one", item: option.value }) : add())}
          onCancel={() => dialog.clear()}
        />
      </Match>
      <Match when={at("one")}>
        {(current) => {
          const item = current().item
          return (
            <DialogSelect
              title={item.name}
              description={`${when(item.trigger)} · ${state(item)}`}
              options={[
                { title: "Run now", value: "run" as const, description: "Once, beside its times" },
                item.status === "paused"
                  ? { title: "Turn on", value: "resume" as const, description: "It runs again at its times" }
                  : { title: "Turn off", value: "pause" as const, description: "It stays here and does not run" },
                ...(item.lastOutput
                  ? [{ title: "Last result", value: "result" as const, description: item.lastOutput.trim().split("\n")[0]!.slice(0, 80) }]
                  : []),
                { title: "Delete", value: "delete" as const, description: "Asks once more" },
              ]}
              onSelect={(option) => {
                if (option.value === "delete" || option.value === "result") return setView({ type: option.value, item })
                if (option.value === "run") return act(api().run({ automationID: item.id }), `${item.name} runs now`)
                if (option.value === "pause") return act(api().pause({ automationID: item.id }), `${item.name} is off`)
                act(api().resume({ automationID: item.id }), `${item.name} is on`)
              }}
              onCancel={home}
            />
          )
        }}
      </Match>
      <Match when={at("result")}>
        {(current) => <DialogAlert title={`${current().item.name}: last result`} message={current().item.lastOutput ?? ""} />}
      </Match>
      <Match when={at("delete")}>
        {(current) => (
          <DialogSelect
            title={`Delete ${current().item.name}?`}
            options={[
              { title: "Keep it", value: false },
              { title: "Delete", value: true, description: "It cannot be brought back" },
            ]}
            onSelect={(option) =>
              option.value ? act(api().delete({ automationID: current().item.id }), `${current().item.name} is deleted`) : home()
            }
            onCancel={home}
          />
        )}
      </Match>
      <Match when={at("what")}>
        <DialogPrompt
          title="What should it do?"
          placeholder="Run the tests and tell me what broke since yesterday"
          onConfirm={(text) => text.trim() && setView({ type: "when", prompt: text.trim() })}
          onCancel={home}
        />
      </Match>
      <Match when={at("when")}>
        {(current) => (
          <DialogSelect
            title="How often?"
            options={[
              ...TIMES.map((item) => ({ title: item.title, value: item.trigger as Trigger | undefined })),
              { title: "Another time", value: undefined as Trigger | undefined, description: "A length, a date or a cron line" },
            ]}
            onSelect={(option) =>
              option.value ? create(current().prompt, option.value) : setView({ type: "custom", prompt: current().prompt })
            }
            onCancel={home}
          />
        )}
      </Match>
      <Match when={at("custom")}>
        {(current) => (
          <DialogPrompt
            title="When?"
            placeholder="2 hours, 2027-01-05T09:00 or 30 8 * * 1-5"
            onConfirm={(text) => text.trim() && create(current().prompt, readTime(text))}
            onCancel={home}
          />
        )}
      </Match>
    </Switch>
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "automations.open",
        title: "Automations",
        group: "System",
        slash: { name: "automations" },
        palette: true,
        run: () => {
          const route = props.context.ui.router.current()
          props.context.ui.dialog.show(() => (
            <AutomationsDialog context={props.context} sessionID={route.type === "session" ? route.sessionID : undefined} />
          ))
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id: "opencode.automations",
  setup(context) {
    context.ui.slot({ append: "app", render: () => <Commands context={context} /> })
  },
})
