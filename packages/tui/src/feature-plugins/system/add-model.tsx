import { Plugin } from "@opencode/plugin/tui"
import { openCenter } from "./center-model"
import { createResource, onMount } from "solid-js"
import { useDialog } from "../../ui/dialog"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"
import { CONFIG_NAME, ask, configName, saveConfig } from "./config-write"

const id = "opencode.add-model"
const COMPATIBLE = "aisdk:@ai-sdk/openai-compatible"

type Endpoint = { readonly id: string; readonly name: string; readonly baseURL?: string; readonly models: readonly string[] }
type Choice = { readonly kind: "endpoint"; readonly endpoint: Endpoint } | { readonly kind: "add" | "catalog" | "gateway" }

/** The providers your config files define, merged across documents as the server reads them. */
export function configuredEndpoints(entries: Awaited<ReturnType<Plugin.Context["client"]["config"]["get"]>>): Endpoint[] {
  const found = new Map<string, Endpoint>()
  for (const entry of entries) {
    if (entry.type !== "document") continue
    for (const [key, provider] of Object.entries(entry.info.providers ?? {})) {
      const previous = found.get(key)
      const baseURL = provider.settings?.baseURL
      found.set(key, {
        id: key,
        name: provider.name ?? previous?.name ?? key,
        baseURL: typeof baseURL === "string" ? baseURL : previous?.baseURL,
        models: [...new Set([...(previous?.models ?? []), ...Object.keys(provider.models ?? {})])],
      })
    }
  }
  return [...found.values()]
}

/** The config entry for an OpenAI-compatible endpoint. Its key is kept in the credential store, never here. */
export function endpointPatch(input: { id: string; name: string; baseURL: string; models: readonly string[] }) {
  return {
    providers: {
      [input.id]: {
        name: input.name,
        package: COMPATIBLE,
        settings: { baseURL: input.baseURL },
        models: Object.fromEntries(input.models.map((model) => [model, {}])),
      },
    },
  }
}

export function AddModelDialog(props: { context: Plugin.Context }) {
  const dialog = useDialog()
  const toast = useToast()
  onMount(() => dialog.setSize("large"))
  const [endpoints] = createResource(() => props.context.client.config.get().then(configuredEndpoints, () => []))
  const options = (): DialogSelectOption<Choice>[] => [
    { title: "Sign in to AI accounts (OmniRoute)", category: "Add", value: { kind: "gateway" }, description: "set up for you; models appear by themselves" },
    { title: "Add your own API endpoint", category: "Add", value: { kind: "add" }, description: "any OpenAI-compatible URL: LiteLLM, vLLM, a proxy…" },
    { title: "Add a key for a known provider", category: "Add", value: { kind: "catalog" }, description: "OpenAI, Anthropic, OpenRouter, Google… (opens /connect)" },
    ...(endpoints() ?? []).map((endpoint) => ({
      title: endpoint.name,
      category: "Your endpoints",
      value: { kind: "endpoint" as const, endpoint },
      description: [endpoint.baseURL, `${endpoint.models.length} model${endpoint.models.length === 1 ? "" : "s"}`].filter(Boolean).join(" · "),
    })),
  ]
  const run = async (choice: Choice) => {
    if (choice.kind === "catalog") {
      dialog.clear()
      return props.context.keymap.dispatch("provider.connect")
    }
    if (choice.kind === "gateway") {
      dialog.clear()
      return openCenter(props.context, "gateway")
    }
    if (choice.kind === "add") return addEndpoint(props.context, dialog, toast)
    if (choice.kind === "endpoint") return manageEndpoint(props.context, dialog, toast, choice.endpoint)
  }
  return (
    <DialogSelect<Choice>
      title="Models and API keys"
      placeholder="Filter your endpoints, or add one"
      options={options()}
      onSelect={(option) => void run(option.value)}
      onCancel={() => dialog.clear()}
    />
  )
}

async function addEndpoint(context: Plugin.Context, dialog: ReturnType<typeof useDialog>, toast: ReturnType<typeof useToast>) {
  const name = await ask(dialog, { title: "Name for this endpoint", placeholder: "e.g. OmniRoute" })
  const key = name ? configName(name) : ""
  if (!name || !CONFIG_NAME.test(key)) return dialog.clear()
  const baseURL = await ask(dialog, { title: `${name}: base URL`, placeholder: "https://host/v1 (the part before /chat/completions)" })
  if (!baseURL || !URL.canParse(baseURL)) {
    dialog.clear()
    return toast.show({ variant: "error", message: "That is not a URL; nothing was saved" })
  }
  const models = await askModels(dialog, name)
  if (!models) return dialog.clear()
  const apiKey = await ask(dialog, { title: `${name}: API key`, placeholder: "leave empty if it needs none" })
  const saved = await saveConfig(context, dialog, toast, {
    title: `Add ${name}`,
    patch: endpointPatch({ id: key, name, baseURL, models }),
    done: `Added ${name} with ${models.length} model${models.length === 1 ? "" : "s"}. Pick it with /models.`,
  })
  if (saved && apiKey) await storeKey(context, toast, key, apiKey)
}

export async function manageEndpoint(
  context: Plugin.Context,
  dialog: ReturnType<typeof useDialog>,
  toast: ReturnType<typeof useToast>,
  endpoint: Endpoint,
) {
  const choice = await new Promise<"key" | "models" | "price" | "remove" | undefined>((resolve) =>
    dialog.replace(
      () => (
        <DialogSelect<"key" | "models" | "price" | "remove">
          title={endpoint.name}
          options={[
            { title: "Set or change the API key", value: "key", description: "in the credential store" },
            { title: "Change the model list", value: "models", description: `${endpoint.models.length} now` },
            { title: "Set a model's price", value: "price", description: "so its spend shows in dollars" },
            { title: "Remove this endpoint", value: "remove", description: "from your global config" },
          ]}
          onSelect={(option) => resolve(option.value)}
          onCancel={() => resolve(undefined)}
        />
      ),
      () => resolve(undefined),
      { size: "large" },
    ),
  )
  if (choice === "key") {
    const apiKey = await ask(dialog, { title: `${endpoint.name}: API key`, placeholder: "paste the key" })
    dialog.clear()
    if (apiKey) await storeKey(context, toast, endpoint.id, apiKey)
    return
  }
  if (choice === "models") {
    const models = await askModels(dialog, endpoint.name, endpoint.models)
    if (!models || !endpoint.baseURL) return dialog.clear()
    return saveConfig(context, dialog, toast, {
      title: `Update ${endpoint.name}`,
      patch: endpointPatch({ id: endpoint.id, name: endpoint.name, baseURL: endpoint.baseURL, models }),
      done: `Updated ${endpoint.name}`,
    })
  }
  if (choice === "price") return setPrice(context, dialog, toast, endpoint)
  if (choice === "remove")
    return saveConfig(context, dialog, toast, {
      title: `Remove ${endpoint.name}`,
      patch: { providers: { [endpoint.id]: null } },
      done: `Removed ${endpoint.name}. Its stored key stays until you delete it in /connect.`,
    })
  dialog.clear()
}

async function setPrice(
  context: Plugin.Context,
  dialog: ReturnType<typeof useDialog>,
  toast: ReturnType<typeof useToast>,
  endpoint: Endpoint,
) {
  const model = await new Promise<string | undefined>((resolve) =>
    dialog.replace(
      () => (
        <DialogSelect<string>
          title={`${endpoint.name}: which model?`}
          options={endpoint.models.map((model) => ({ title: model, value: model }))}
          onSelect={(option) => resolve(option.value)}
          onCancel={() => resolve(undefined)}
        />
      ),
      () => resolve(undefined),
    ),
  )
  if (!model) return dialog.clear()
  const text = await ask(dialog, {
    title: `${model}: dollars per million tokens`,
    placeholder: "input, output[, cache read] — e.g. 0.30, 1.20, 0.03",
  })
  const cost = parsePrice(text ?? "")
  if (!cost) {
    dialog.clear()
    return toast.show({ variant: "error", message: "Give two or three numbers: input, output, cache read; nothing was saved" })
  }
  return saveConfig(context, dialog, toast, {
    title: `Price ${model}`,
    patch: { providers: { [endpoint.id]: { models: { [model]: { cost } } } } },
    done: `${model} now costs $${cost.input} in, $${cost.output} out per million tokens. New steps use this price.`,
  })
}

/** `input, output[, cache read]` in dollars per million tokens, as a config price; undefined unless every part is a number ≥ 0. */
export function parsePrice(text: string) {
  const parts = text.split(",").map((part) => part.trim())
  const numbers = parts.map(Number)
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => part === "") || numbers.some((value) => !Number.isFinite(value) || value < 0))
    return undefined
  return { input: numbers[0], output: numbers[1], ...(parts.length === 3 ? { cache: { read: numbers[2] } } : {}) }
}

async function askModels(dialog: ReturnType<typeof useDialog>, name: string, current: readonly string[] = []) {
  const text = await ask(dialog, {
    title: `${name}: model ids, separated by commas`,
    placeholder: "e.g. gpt-4.1-mini, deepseek-chat",
    value: current.join(", "),
  })
  const models = (text ?? "")
    .split(",")
    .map((model) => model.trim())
    .filter((model) => model.length > 0)
  return models.length > 0 ? models : undefined
}

/** Saves the key through the provider's own sign-in. The provider appears a moment after its config reloads. */
async function storeKey(context: Plugin.Context, toast: ReturnType<typeof useToast>, integrationID: string, key: string) {
  for (const delay of [0, 300, 700, 1500, 3000]) {
    await Bun.sleep(delay)
    const stored = await context.client.integration.connect.key({ integrationID, key }).then(
      () => true,
      () => false,
    )
    if (stored) return toast.show({ variant: "success", message: `Saved the API key for ${integrationID}` })
  }
  toast.show({ variant: "error", message: `Could not save the API key; add it later from /add-model or /connect` })
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "model.add",
        title: "Models: local servers, endpoints and keys (/add-model)",
        group: "System",
        slash: { name: "add-model", aliases: ["endpoints"] },
        palette: true,
        run() {
          openCenter(props.context, "models")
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
