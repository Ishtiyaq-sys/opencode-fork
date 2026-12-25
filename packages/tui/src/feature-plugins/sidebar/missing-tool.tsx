import type { SessionMessageInfo } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { Option, Schema } from "effect"
import { createMemo, createSignal, Show } from "solid-js"
import { ButtonBar } from "../../ui/button"
import { FindDialog } from "../system/find"

const id = "opencode.sidebar.missing-tool"
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

export interface MissingToolGap {
  readonly id: string
  readonly query: string
  readonly source: "keel.find" | "tool.search" | "registry"
}

const KEEL_FIND_NAMES = new Set(["keel.find", "keel_find", "tools.keel.find"])
const TOOL_SEARCH_NAMES = new Set(["search_tools", "tools.search", "tool_search", "codemode.search"])
const REGISTRY_SEARCH_NAMES = new Set(["skill_find", "registry_search", "registry.find", "skill.find"])

function classifySearchTool(name: string): MissingToolGap["source"] | undefined {
  const normalized = name.trim().toLowerCase()
  if (KEEL_FIND_NAMES.has(normalized)) return "keel.find"
  if (TOOL_SEARCH_NAMES.has(normalized)) return "tool.search"
  if (REGISTRY_SEARCH_NAMES.has(normalized)) return "registry"
  return undefined
}

function readQuery(input: Readonly<Record<string, unknown>>): string | undefined {
  for (const key of ["query", "search", "need", "name"]) {
    const value = input[key]
    if (typeof value === "string" && value.trim().length >= 2) return value.trim()
  }
  return undefined
}

function parseOutputObject(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim()
  if (!trimmed.startsWith("{")) return undefined
  const parsed = decodeJson(trimmed)
  if (Option.isNone(parsed)) return undefined
  return parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value)
    ? (parsed.value as Record<string, unknown>)
    : undefined
}

function isEmptySearchOutput(text: string): boolean {
  const obj = parseOutputObject(text)
  if (obj) {
    if (Array.isArray(obj.results) && obj.results.length === 0) return true
    if (Array.isArray(obj.items) && obj.items.length === 0) return true
    if (typeof obj.total === "number" && obj.total === 0) return true
    if (obj.band === "none" || obj.band === "miss") return true
    return false
  }
  const lower = text.toLowerCase()
  return (
    lower.includes("no matching tools") ||
    lower.includes("no matching skills") ||
    lower.includes("no tools found") ||
    lower.includes("0 results")
  )
}

function readCompletedText(content: readonly { readonly type: string; readonly text?: string }[]): string {
  return content
    .flatMap((item) => (item.type === "text" && typeof item.text === "string" ? [item.text] : []))
    .join("\n")
}

/**
 * Inspect a session's completed search tool calls (`keel.find`, tool search, registry).
 * Returns the newest unresolved empty-search gap so the UI can offer `/find <query>`
 * without interrupting the run or installing anything automatically (`E6`).
 */
export function detectMissingTool(messages: readonly SessionMessageInfo[]): MissingToolGap | undefined {
  const resolvedQueries = new Set<string>()
  for (let m = messages.length - 1; m >= 0; m--) {
    const message = messages[m]
    if (!message || message.type !== "assistant") continue
    for (let p = message.content.length - 1; p >= 0; p--) {
      const part = message.content[p]
      if (!part || part.type !== "tool" || part.state.status !== "completed") continue
      const source = classifySearchTool(part.name)
      if (!source) continue
      const query = readQuery(part.state.input)
      if (!query) continue
      const key = query.toLowerCase()
      const output = readCompletedText(part.state.content)
      if (!isEmptySearchOutput(output)) {
        resolvedQueries.add(key)
        continue
      }
      if (resolvedQueries.has(key)) continue
      return { id: part.id, query, source }
    }
  }
  return undefined
}

export function MissingToolCard(props: {
  context: Plugin.Context
  sessionID: string
  onOpenFind?: (query: string) => void
}) {
  const theme = props.context.theme
  const [dismissed, setDismissed] = createSignal<string | undefined>()
  const gap = createMemo(() => {
    const messages = props.context.data.session.message.list(props.sessionID)
    const found = detectMissingTool(messages)
    if (!found || found.id === dismissed()) return undefined
    return found
  })

  const openFind = (query: string) => {
    if (props.onOpenFind) {
      props.onOpenFind(query)
      return
    }
    props.context.ui.dialog.show(() => <FindDialog context={props.context} query={query} />)
  }

  return (
    <Show when={gap()}>
      {(current) => (
        <box
          flexDirection="column"
          gap={1}
          border
          borderColor={theme.text.feedback.warning.base}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={theme.text.feedback.warning.base}>
            <b>Missing tool ({current().source})</b>
          </text>
          <text fg={theme.text.base} wrapMode="word">
            {`Nothing matched "${current().query}". Run continues unless you install.`}
          </text>
          <ButtonBar
            buttons={[
              {
                id: "find",
                label: "Open /find",
                shortcut: "f",
                variant: "primary",
                onPress: () => openFind(current().query),
              },
              {
                id: "dismiss",
                label: "Dismiss",
                shortcut: "d",
                onPress: () => setDismissed(current().id),
              },
            ]}
          />
        </box>
      )}
    </Show>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <MissingToolCard context={context} sessionID={props.sessionID} />,
    })
  },
})
