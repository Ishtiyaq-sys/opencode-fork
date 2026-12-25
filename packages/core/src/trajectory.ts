export * as Trajectory from "./trajectory.js"

/**
 * Turns a session's stored messages into one chat-format training record (`{ messages: [...] }` with tool calls and tool
 * results), the shape fine-tuning and evaluation tools read as JSONL. Only user and assistant rows are kept; reasoning text is
 * dropped. Common credential shapes are masked, but the file still holds the session's own words: read it before sharing it.
 */
export interface Row {
  readonly type: string
  readonly data: unknown
}

export type Message =
  | { readonly role: "user"; readonly content: string }
  | {
      readonly role: "assistant"
      readonly content: string
      readonly tool_calls?: ReadonlyArray<{ readonly id: string; readonly name: string; readonly arguments: unknown }>
    }
  | { readonly role: "tool"; readonly tool_call_id: string; readonly content: string }

const SECRET = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|bearer\s+[A-Za-z0-9._~+/-]{20,})/gi

export const mask = (text: string) => text.replace(SECRET, "[redacted]")

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}
const list = (value: unknown): ReadonlyArray<Record<string, unknown>> => (Array.isArray(value) ? value.map(object) : [])
const str = (value: unknown) => (typeof value === "string" ? value : "")

export function convert(rows: ReadonlyArray<Row>): ReadonlyArray<Message> {
  return rows.flatMap((row): ReadonlyArray<Message> => {
    const data = object(row.data)
    if (row.type === "user") return str(data.text) ? [{ role: "user", content: mask(str(data.text)) }] : []
    if (row.type !== "assistant") return []
    const parts = list(data.content)
    const tools = parts.filter((part) => part.type === "tool")
    const content = parts
      .filter((part) => part.type === "text")
      .map((part) => str(part.text).trim())
      .join("\n")
    if (!content && tools.length === 0) return []
    return [
      {
        role: "assistant",
        content: mask(content),
        ...(tools.length > 0
          ? { tool_calls: tools.map((tool) => ({ id: str(tool.id), name: str(tool.name), arguments: object(object(tool.state).input) })) }
          : {}),
      },
      ...tools.map((tool): Message => ({
        role: "tool",
        tool_call_id: str(tool.id),
        content: mask(
          list(object(tool.state).content)
            .map((item) => str(item.text))
            .join("\n"),
        ),
      })),
    ]
  })
}
