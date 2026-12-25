import type { ConfigEntry } from "@opencode/client"
import { McpPresets } from "@opencode/core/mcp/presets"
import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createResource, createSignal, For, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { ButtonBar } from "../../ui/button"
import { useDialog } from "../../ui/dialog"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"

type ConfigPatch = Parameters<Plugin.Context["client"]["experimental"]["config"]["update"]>[0]

type SettingsOptionValue =
  | { readonly kind: "field"; readonly field: SettingsFieldSpec }
  | { readonly kind: "preset"; readonly preset: McpPresets.PresetInfo }
  | { readonly kind: "info"; readonly detail: string }

const id = "opencode.settings"

export type SettingsFieldKey =
  | "shell"
  | "experimental.mission_state"
  | "experimental.mcp_pin"
  | "experimental.skill_pin"
  | "experimental.admission"

export interface SettingsFieldSpec {
  readonly key: SettingsFieldKey
  readonly title: string
  readonly category: "General" | "Safety"
  readonly kind: "string" | "boolean"
  readonly description: string
}

export const SETTINGS_FIELDS: readonly SettingsFieldSpec[] = [
  {
    key: "shell",
    title: "Default shell",
    category: "General",
    kind: "string",
    description: "Shell binary used for terminal and shell tool execution",
  },
  {
    key: "experimental.mission_state",
    title: "Request tracking",
    category: "Safety",
    kind: "boolean",
    description: "Track each part of a multi-part request and remind when one is left open",
  },
  {
    key: "experimental.mcp_pin",
    title: "MCP tool pinning",
    category: "Safety",
    kind: "boolean",
    description: "Ask again when an MCP server changes a tool definition",
  },
  {
    key: "experimental.skill_pin",
    title: "Skill hash check",
    category: "Safety",
    kind: "boolean",
    description: "Only accept skills whose files match a published SHA-256",
  },
  {
    key: "experimental.admission",
    title: "Extension allow-list",
    category: "Safety",
    kind: "boolean",
    description: "Deny MCP servers, skills and plugins not listed in the manifest",
  },
]

export interface SettingsSnapshot {
  readonly shell: string | undefined
  readonly experimental: {
    readonly mission_state: boolean
    readonly mcp_pin: boolean
    readonly skill_pin: boolean
    readonly admission: boolean
  }
  readonly mcpNames: readonly string[]
  readonly permissionCount: number
}

export interface PendingChange {
  readonly field: SettingsFieldSpec
  readonly before: unknown
  readonly after: unknown
  readonly patch: ConfigPatch
}

export function extractSettingsSnapshot(entries: readonly ConfigEntry[]): SettingsSnapshot {
  const docs = entries.flatMap((entry) => (entry.type === "document" ? [entry.info] : []))
  const shell = docs.findLast((doc) => doc.shell !== undefined)?.shell
  const flag = (name: keyof SettingsSnapshot["experimental"]) =>
    docs.findLast((doc) => doc.experimental?.[name] !== undefined)?.experimental?.[name] === true
  const mcpSet = new Set<string>()
  let permissionCount = 0
  for (const doc of docs) {
    for (const name of Object.keys(doc.mcp?.servers ?? {})) mcpSet.add(name)
    if (doc.permissions) permissionCount += doc.permissions.length
  }
  return {
    shell,
    experimental: {
      mission_state: flag("mission_state"),
      mcp_pin: flag("mcp_pin"),
      skill_pin: flag("skill_pin"),
      admission: flag("admission"),
    },
    mcpNames: [...mcpSet].sort(),
    permissionCount,
  }
}

export function validateSettingValue(field: SettingsFieldSpec, raw: unknown): string | undefined {
  if (field.kind === "boolean") {
    return typeof raw === "boolean" ? undefined : "Expected a boolean value (true or false)."
  }
  if (typeof raw !== "string") return "Expected a string path."
  if (/[\u0000-\u001f\u007f]/.test(raw)) return "Shell path cannot contain control characters."
  const trimmed = raw.trim()
  if (!trimmed) return "Shell path cannot be empty."
  return undefined
}

export function buildSettingPatch(field: SettingsFieldSpec, value: string | boolean): ConfigPatch {
  if (field.key === "shell") return { shell: String(value).trim() }
  const flag = field.key.slice("experimental.".length) as keyof SettingsSnapshot["experimental"]
  return { experimental: { [flag]: Boolean(value) } }
}

export function formatDiffLines(change: PendingChange): readonly string[] {
  return [
    `--- ${change.field.key}`,
    `- ${JSON.stringify(change.before ?? null)}`,
    `+ ${JSON.stringify(change.after)}`,
  ]
}

export function formatPresetConfigPlan(preset: McpPresets.PresetInfo, baseUrl: string): string {
  return JSON.stringify({ mcp: { servers: { [preset.id]: McpPresets.presetConfig(preset.id, baseUrl) } } }, null, 2)
}

export function SettingsDialog(props: { context: Plugin.Context }) {
  const dialog = useDialog()
  const toast = useToast()
  const [pending, setPending] = createSignal<PendingChange | undefined>()
  const [editing, setEditing] = createSignal<SettingsFieldSpec | undefined>()
  const [presetTarget, setPresetTarget] = createSignal<McpPresets.PresetInfo | undefined>()
  const [presetPlan, setPresetPlan] = createSignal<{ preset: McpPresets.PresetInfo; json: string } | undefined>()
  const [errorText, setErrorText] = createSignal<string | undefined>()
  const [snapshot, { refetch }] = createResource(async () => {
    const entries = await props.context.client.config.get()
    return extractSettingsSnapshot(entries)
  })

  const currentValue = (field: SettingsFieldSpec): string | boolean | undefined => {
    const data = snapshot()
    if (!data) return undefined
    if (field.key === "shell") return data.shell
    const flag = field.key.slice("experimental.".length) as keyof SettingsSnapshot["experimental"]
    return data.experimental[flag]
  }

  const applyPending = async () => {
    const change = pending()
    if (!change) return
    const validation = validateSettingValue(change.field, change.after)
    if (validation) {
      setErrorText(validation)
      return
    }
    await props.context.client.experimental.config
      .update(change.patch)
      .then(() => {
        setPending(undefined)
        setErrorText(undefined)
        toast.show({ variant: "success", message: `Saved ${change.field.title}` })
        return refetch()
      })
      .catch((error: unknown) => toast.error(error))
  }

  const options = createMemo<DialogSelectOption<SettingsOptionValue>[]>(() => {
    const data = snapshot()
    const fieldOptions: DialogSelectOption<SettingsOptionValue>[] = SETTINGS_FIELDS.map((field) => {
      const value = currentValue(field)
      const badge =
        field.kind === "boolean" ? (value ? "[x]" : "[ ]") : `[${typeof value === "string" && value ? value : "default"}]`
      return {
        title: `${badge} ${field.title}`,
        category: field.category,
        value: { kind: "field", field },
        description: `${field.key} · ${field.description}`,
      }
    })
    const mcpOptions: DialogSelectOption<SettingsOptionValue>[] = (data?.mcpNames ?? []).map((name) => ({
      title: `MCP: ${name}`,
      category: "MCP",
      value: { kind: "info", detail: `Configured MCP server "${name}" (use /mcp to connect or edit)` },
      description: "Configured MCP entry in active config",
    }))
    const presetOptions: DialogSelectOption<SettingsOptionValue>[] = McpPresets.CATALOG.map((preset) => ({
      title: `Preset: ${preset.name}`,
      category: "MCP Presets",
      value: { kind: "preset", preset },
      description: preset.description,
    }))
    const permOption: DialogSelectOption<SettingsOptionValue> = {
      title: `Permission rules (${data?.permissionCount ?? 0})`,
      category: "Permissions",
      value: {
        kind: "info",
        detail: `${data?.permissionCount ?? 0} permission rule(s) active across loaded config documents`,
      },
      description: "Ordered allow / ask / deny rules from config",
    }
    return [...fieldOptions, ...mcpOptions, ...presetOptions, permOption]
  })

  return (
    <Show
      when={presetPlan()}
      fallback={
        <Show
          when={presetTarget()}
          fallback={
            <Show
              when={pending()}
              fallback={
                <Show
                  when={editing()}
                  fallback={
                    <DialogSelect<SettingsOptionValue>
                      title="Settings"
                      placeholder="Search settings, MCP servers, or permissions..."
                      options={options()}
                      onSelect={(option) => {
                        if (option.value.kind === "info") {
                          toast.show({ variant: "info", message: option.value.detail })
                          return
                        }
                        if (option.value.kind === "preset") {
                          setPresetTarget(option.value.preset)
                          return
                        }
                        const field = option.value.field
                        const before = currentValue(field)
                        if (field.kind === "boolean") {
                          const after = !Boolean(before)
                          setErrorText(undefined)
                          setPending({ field, before, after, patch: buildSettingPatch(field, after) })
                          return
                        }
                        setEditing(field)
                      }}
                      onCancel={() => dialog.clear()}
                    />
                  }
                >
                  {(field) => {
                    const before = currentValue(field())
                    return (
                      <DialogPrompt
                        title={field().title}
                        placeholder="/bin/zsh"
                        value={typeof before === "string" ? before : ""}
                        onConfirm={(next) => {
                          const invalid = validateSettingValue(field(), next)
                          if (invalid) {
                            toast.show({ variant: "error", message: invalid })
                            return
                          }
                          setEditing(undefined)
                          setErrorText(undefined)
                          setPending({
                            field: field(),
                            before,
                            after: next.trim(),
                            patch: buildSettingPatch(field(), next),
                          })
                        }}
                        onCancel={() => setEditing(undefined)}
                      />
                    )
                  }}
                </Show>
              }
            >
              {(change) => (
                <DiffPreview
                  theme={props.context.theme}
                  change={change()}
                  errorText={errorText()}
                  onApply={() => void applyPending()}
                  onCancel={() => setPending(undefined)}
                />
              )}
            </Show>
          }
        >
          {(preset) => (
            <DialogPrompt
              title={`${preset().name} URL`}
              placeholder={
                preset().id === "activepieces" ? "https://flows.example.com" : "http://homeassistant.local:8123"
              }
              onConfirm={(url) => {
                if (!URL.canParse(url.trim())) {
                  toast.show({ variant: "error", message: "Enter a valid http:// or https:// URL" })
                  return
                }
                const parsed = new URL(url.trim())
                if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
                  toast.show({ variant: "error", message: "URL must use http:// or https://" })
                  return
                }
                setPresetPlan({ preset: preset(), json: formatPresetConfigPlan(preset(), url.trim()) })
                setPresetTarget(undefined)
              }}
              onCancel={() => setPresetTarget(undefined)}
            />
          )}
        </Show>
      }
    >
      {(plan) => (
        <PresetPlanView
          theme={props.context.theme}
          preset={plan().preset}
          json={plan().json}
          onBack={() => setPresetPlan(undefined)}
        />
      )}
    </Show>
  )
}

function PresetPlanView(props: {
  theme: Plugin.Context["theme"]
  preset: McpPresets.PresetInfo
  json: string
  onBack: () => void
}) {
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "escape", title: "Back to settings", group: "Settings", run: props.onBack },
      { bind: "return", title: "Back to settings", group: "Settings", run: props.onBack },
    ],
  }))
  return (
    <box flexDirection="column" gap={1} padding={1}>
      <text fg={props.theme.text.base}>
        <b>{`${props.preset.name} MCP plan (put this under mcp.servers.${props.preset.id})`}</b>
      </text>
      <text fg={props.theme.text.muted} wrapMode="word">
        {props.json}
      </text>
      <For each={props.preset.notes}>
        {(note) => (
          <text fg={props.theme.text.muted} wrapMode="word">
            {`· ${note}`}
          </text>
        )}
      </For>
      <ButtonBar buttons={[{ id: "back", label: "Back", shortcut: "b", variant: "primary", onPress: props.onBack }]} />
    </box>
  )
}

function DiffPreview(props: {
  theme: Plugin.Context["theme"]
  change: PendingChange
  errorText: string | undefined
  onApply: () => void
  onCancel: () => void
}) {
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "return", title: "Apply settings patch", group: "Settings", run: props.onApply },
      { bind: "a", title: "Apply settings patch", group: "Settings", run: props.onApply },
      { bind: "c", title: "Cancel settings patch", group: "Settings", run: props.onCancel },
      { bind: "escape", title: "Cancel settings patch", group: "Settings", run: props.onCancel },
    ],
  }))
  return (
    <box flexDirection="column" gap={1} padding={1}>
      <text fg={props.theme.text.base}>
        <b>Diff preview: {props.change.field.title}</b>
      </text>
      <For each={formatDiffLines(props.change)}>
        {(line) => (
          <text
            fg={
              line.startsWith("+")
                ? props.theme.text.feedback.success.base
                : line.startsWith("-") && !line.startsWith("---")
                  ? props.theme.text.feedback.error.base
                  : props.theme.text.muted
            }
          >
            {line}
          </text>
        )}
      </For>
      <Show when={props.errorText}>
        {(msg) => <text fg={props.theme.text.feedback.error.base}>{msg()}</text>}
      </Show>
      <ButtonBar
        buttons={[
          {
            id: "apply",
            label: "Apply patch",
            shortcut: "a",
            variant: "primary",
            onPress: props.onApply,
          },
          {
            id: "cancel",
            label: "Cancel",
            shortcut: "c",
            onPress: props.onCancel,
          },
        ]}
      />
    </box>
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "settings.open",
        title: "Open settings",
        group: "System",
        suggested: true,
        slash: { name: "settings" },
        palette: true,
        run() {
          props.context.ui.dialog.show(() => <SettingsDialog context={props.context} />)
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
