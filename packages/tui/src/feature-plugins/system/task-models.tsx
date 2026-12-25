import type { ModelInfo } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import * as fuzzysort from "fuzzysort"
import { createResource, onMount } from "solid-js"
import { useLocal } from "../../context/local"
import { useDialog } from "../../ui/dialog"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"
import type { ConfigPatch } from "./config-write"

const id = "opencode.task-models"

export const TASKS = [
  { id: "plan", title: "Planning", about: "Plans, specs and architecture, and the Plan agent" },
  { id: "code", title: "Coding", about: "Building and changing code, pages and features" },
  { id: "debug", title: "Debugging", about: "Something is broken, slow or wrong" },
  { id: "test", title: "Testing", about: "Writing and repairing tests" },
  { id: "review", title: "Reviewing", about: "Code review and security checks" },
  { id: "verify", title: "Verifying", about: "The independent check of finished work" },
  { id: "research", title: "Research", about: "Looking things up, comparing, the Explore agent" },
  { id: "write", title: "Writing", about: "Texts, documents, slides and sheets" },
  { id: "chat", title: "Chat", about: "Questions and small talk" },
] as const
export type TaskID = (typeof TASKS)[number]["id"]

type Entries = Awaited<ReturnType<Plugin.Context["client"]["config"]["get"]>>
type Listed = Pick<ModelInfo, "providerID" | "id" | "name" | "variants">

const shortOf = (model: unknown): string | undefined => {
  if (typeof model === "string") return model
  if (typeof model !== "object" || model === null || !("providerID" in model) || !("model" in model)) return undefined
  return `${String(model.providerID)}/${String(model.model)}${"variant" in model && model.variant ? `#${String(model.variant)}` : ""}`
}

/** What the config says now: the default, the rule of each task, and whether switching by itself is on. */
export const routing = (entries: Entries) => {
  const docs = entries.flatMap((entry) => (entry.type === "document" ? [entry.info] : []))
  return {
    default: shortOf(docs.findLast((doc) => doc.agents?.build?.model !== undefined)?.agents?.build?.model ?? docs.findLast((doc) => doc.model !== undefined)?.model),
    rules: Object.assign({}, ...docs.map((doc) => doc.experimental?.task_models ?? {})) as Partial<Record<TaskID, string>>,
    automatic: docs.findLast((doc) => doc.experimental?.auto_model !== undefined)?.experimental?.auto_model === true,
  }
}

const cleared = () => Object.fromEntries(TASKS.map((task) => [task.id, null])) as Record<TaskID, null>
/** The default is what Build and Plan use, so a model set for either is taken out with it. */
export const defaultPatch = (model: string, everything: boolean): ConfigPatch => ({
  model,
  agents: { build: { model: null }, plan: { model: null } },
  ...(everything ? { experimental: { task_models: cleared() } } : {}),
})

export const nameOf = (short: string | undefined, models: ReadonlyArray<Listed>) => {
  if (!short) return undefined
  const [ref, variant] = short.split("#")
  const found = models.find((model) => `${model.providerID}/${model.id}` === ref)
  return `${found?.name ?? ref}${variant ? ` · ${variant}` : ""}${found ? "" : " (not available)"}`
}

/** "debug haiku": the task and the model that fits the words best; the model is left out when only a task was typed. */
export const parse = (text: string, models: ReadonlyArray<Listed>) => {
  const [word = "", ...rest] = text.trim().split(/\s+/)
  const task = TASKS.find((item) => item.id === word.toLowerCase() || item.title.toLowerCase() === word.toLowerCase())
  return { task, wanted: rest.join(" "), model: find(rest.join(" "), models) }
}
export const find = (text: string, models: ReadonlyArray<Listed>) => {
  const [ref = "", variant] = text.trim().split("#")
  if (ref === "") return undefined
  const exact = models.find((model) => `${model.providerID}/${model.id}` === ref)
  const found = exact ?? fuzzysort.go(ref, [...models], { keys: [(model) => model.name, (model) => `${model.providerID}/${model.id}`], limit: 1 })[0]?.obj
  if (!found) return undefined
  return `${found.providerID}/${found.id}${variant && found.variants.some((item) => item.id === variant) ? `#${variant}` : ""}`
}

const listed = (context: Plugin.Context) =>
  context.client.model.list(context.location ? { location: { directory: context.location.directory } } : undefined).then((result) => result.data as ReadonlyArray<Listed>)

function ModelPicker(props: { context: Plugin.Context; title: string; current?: string; none?: string; onPick: (model: string | null) => void }) {
  const dialog = useDialog()
  const [models] = createResource(() => listed(props.context).catch(() => []))
  const variants = (model: Listed) => {
    const short = `${model.providerID}/${model.id}`
    if (model.variants.length === 0) return props.onPick(short)
    dialog.replace(() => (
      <DialogSelect
        title={`${model.name}: how hard it thinks`}
        options={[{ title: "Its default", value: short }, ...model.variants.map((item) => ({ title: String(item.id), value: `${short}#${item.id}` }))]}
        onSelect={(option) => props.onPick(option.value)}
        onCancel={() => dialog.clear()}
      />
    ))
  }
  return (
    <DialogSelect<string>
      title={props.title}
      placeholder={models.loading ? "Loading models…" : "Search models"}
      current={props.current?.split("#")[0]}
      options={[
        ...(props.none ? [{ title: props.none, value: "" }] : []),
        ...(models() ?? []).map((model) => ({ title: model.name, value: `${model.providerID}/${model.id}`, category: model.providerID })),
      ]}
      onSelect={(option) => {
        const model = (models() ?? []).find((item) => `${item.providerID}/${item.id}` === option.value)
        if (model) variants(model)
        else props.onPick(null)
      }}
      onCancel={() => dialog.clear()}
    />
  )
}

type Row = TaskID | "default" | "everything" | "automatic" | "reset"

export function TaskModelsDialog(props: { context: Plugin.Context; focus?: Row; onDefault?: (model: string) => void }) {
  const dialog = useDialog()
  const toast = useToast()
  onMount(() => dialog.setSize("large"))
  const [state] = createResource(async () => ({
    ...routing(await props.context.client.config.get()),
    models: await listed(props.context).catch(() => []),
  }))
  const back = (focus: Row) => dialog.replace(() => <TaskModelsDialog context={props.context} focus={focus} onDefault={props.onDefault} />)
  const save = (patch: ConfigPatch, focus: Row) =>
    props.context.client.experimental.config.update(patch).then(() => back(focus), (error: unknown) => toast.error(error))
  const pickDefault = (row: "default" | "everything") =>
    dialog.replace(() => (
      <ModelPicker
        context={props.context}
        title={row === "everything" ? "One model for every task" : "Default model"}
        current={state()?.default}
        onPick={(model) => {
          if (!model) return
          props.onDefault?.(model)
          void save(defaultPatch(model, row === "everything"), row)
        }}
      />
    ))
  const pickTask = (task: (typeof TASKS)[number]) =>
    dialog.replace(() => (
      <ModelPicker
        context={props.context}
        title={`Model for ${task.title.toLowerCase()}`}
        current={state()?.rules[task.id]}
        none="No rule: use the conversation's model"
        onPick={(model) => void save({ experimental: { task_models: { [task.id]: model } } }, task.id)}
      />
    ))
  const options = (): DialogSelectOption<Row>[] => {
    const now = state()
    if (!now) return []
    return [
      { title: "Default model", value: "default", category: "Every task", footer: nameOf(now.default, now.models) ?? "not set" },
      { title: "One model for everything", value: "everything", category: "Every task", footer: "sets the default, clears the rules" },
      ...TASKS.map((task) => ({
        title: task.title,
        value: task.id as Row,
        category: "By kind of work",
        description: task.about,
        footer: nameOf(now.rules[task.id], now.models) ?? "default",
      })),
      { title: "Switch models by itself", value: "automatic", category: "When a model fails", description: "Quota used up or errors: move to another model", footer: now.automatic ? "on" : "off" },
      { title: "Clear all rules", value: "reset", category: "When a model fails" },
    ]
  }
  return (
    <DialogSelect<Row>
      title="Which model does what"
      placeholder={state.loading ? "Loading…" : "A model you pick with /models inside a chat always wins"}
      options={options()}
      focusTarget={props.focus}
      onSelect={(option) => {
        const task = TASKS.find((item) => item.id === option.value)
        if (task) return pickTask(task)
        if (option.value === "default" || option.value === "everything") return pickDefault(option.value)
        if (option.value === "automatic") return void save({ experimental: { auto_model: !state()?.automatic } }, "automatic")
        void save({ experimental: { task_models: cleared() } }, "reset")
      }}
      onCancel={() => dialog.clear()}
    />
  )
}

function Commands(props: { context: Plugin.Context }) {
  const toast = useToast()
  const local = useLocal()
  const say = (message: string, variant: "success" | "warning" = "success") => toast.show({ variant, message })
  const use = (model: string) => {
    const [ref = "", variant] = model.split("#")
    const slash = ref.indexOf("/")
    local.model.set({ providerID: ref.slice(0, slash), modelID: ref.slice(slash + 1) }, { recent: true })
    if (variant) local.model.variant.set(variant)
  }
  const open = (focus?: Row) => props.context.ui.dialog.show(() => <TaskModelsDialog context={props.context} focus={focus} onDefault={use} />)
  const update = (patch: ConfigPatch, message: string) =>
    props.context.client.experimental.config.update(patch).then(() => say(message), (error: unknown) => toast.error(error))
  const tasks = async (input?: string) => {
    const text = (input ?? "").trim()
    if (text === "") return open()
    if (/^(?:reset|clear)$/i.test(text)) return update({ experimental: { task_models: cleared() } }, "Every task uses the conversation's model again")
    const models = await listed(props.context).catch(() => [])
    const { task, wanted, model } = parse(text, models)
    if (!task) return say(`No such task. Use one of: ${TASKS.map((item) => item.id).join(", ")}, or reset`, "warning")
    if (wanted === "") return open(task.id)
    if (/^(?:none|default|off)$/i.test(wanted)) return update({ experimental: { task_models: { [task.id]: null } } }, `${task.title} uses the conversation's model again`)
    if (!model) return say(`No model fits "${wanted}". /models lists them`, "warning")
    return update({ experimental: { task_models: { [task.id]: model } } }, `${task.title} now uses ${nameOf(model, models)}`)
  }
  const preset = async (input?: string) => {
    const text = (input ?? "").trim()
    if (text === "") return open("default")
    const models = await listed(props.context).catch(() => [])
    const model = find(text, models)
    if (!model) return say(`No model fits "${text}". /models lists them`, "warning")
    use(model)
    return update(defaultPatch(model, false), `${nameOf(model, models)} is the default now`)
  }
  const automatic = async (input?: string) => {
    const text = (input ?? "").trim().toLowerCase()
    if (text !== "" && text !== "on" && text !== "off") return say("Use /auto-model on or /auto-model off", "warning")
    const on = text === "" ? !routing(await props.context.client.config.get()).automatic : text === "on"
    return update({ experimental: { auto_model: on } }, on ? "It may now move to another model when one fails or runs out" : "It stays on the model you chose; a model that runs out says so")
  }
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      { id: "model.tasks", title: "Which model does what", group: "Agent", slash: { name: "task-models", aliases: ["routing"], arguments: true }, palette: true, run: (input?: string) => void tasks(input) },
      { id: "model.default", title: "Set the default model", group: "Agent", slash: { name: "default-model", arguments: true }, palette: true, run: (input?: string) => void preset(input) },
      { id: "model.automatic", title: "Switch models by itself: on or off", group: "Agent", slash: { name: "auto-model", arguments: true }, palette: true, run: (input?: string) => void automatic(input) },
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
