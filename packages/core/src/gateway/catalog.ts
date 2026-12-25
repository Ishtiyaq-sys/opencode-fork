export * as GatewayCatalog from "./catalog.js"

import { Schema } from "effect"

const Count = Schema.optional(Schema.NullOr(Schema.Number))
const Flag = Schema.optional(Schema.NullOr(Schema.Boolean))

export const Item = Schema.Struct({
  id: Schema.String,
  owned_by: Schema.optional(Schema.NullOr(Schema.String)),
  name: Schema.optional(Schema.NullOr(Schema.String)),
  parent: Schema.optional(Schema.NullOr(Schema.String)),
  type: Schema.optional(Schema.NullOr(Schema.String)),
  visibility: Schema.optional(Schema.NullOr(Schema.String)),
  context_length: Count,
  max_input_tokens: Count,
  max_output_tokens: Count,
  output_modalities: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
  capabilities: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        vision: Flag,
        tool_calling: Flag,
        reasoning: Flag,
        effort_tiers: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
      }),
    ),
  ),
  pricing: Schema.optional(
    Schema.NullOr(Schema.Struct({ input: Count, output: Count, cached: Count, cache_creation: Count })),
  ),
})
export type Item = typeof Item.Type

const EFFORT = /^(.+)-(none|minimal|low|medium|high|xhigh|max|ultra)$/
const NOT_CHAT = /(^|[/-])(tts|embedding|nano-banana|image)(-|$)/

/**
 * The models worth listing. OmniRoute lists every model several times (one id per provider alias, one per effort level, a
 * "no-think" copy) and models of providers without an account. A model the config names is kept while its account works.
 */
export function select(items: readonly Item[], input: { readonly accounts?: ReadonlySet<string>; readonly named: ReadonlySet<string> }) {
  const ids = new Set(items.map((item) => item.id))
  return items.filter((item) => {
    if (input.named.has(item.id)) return item.owned_by === "combo" || !input.accounts || input.accounts.has(item.owned_by ?? "")
    if (item.type && item.type !== "chat") return false
    if (item.visibility === "hide" || item.parent || item.id.startsWith("no-think/")) return false
    if (NOT_CHAT.test(item.id) || item.output_modalities?.includes("text") === false) return false
    if (item.owned_by === "combo") return !item.id.startsWith("auto/") && input.accounts?.size !== 0
    if (!item.id.includes("/")) return false
    if (input.accounts && !input.accounts.has(item.owned_by ?? "")) return false
    return !ids.has(EFFORT.exec(item.id)?.[1] ?? "")
  })
}

const PREFIX: Record<string, string> = {
  claude: "Claude",
  codex: "ChatGPT",
  antigravity: "Antigravity",
  gemini: "Gemini API",
  github: "Copilot",
  kilocode: "Kilo",
}

export function displayName(item: Item) {
  if (item.id === "auto") return "OmniRoute Auto (picks a connected model)"
  const plain = (item.name ?? item.id).replace(/^[a-z0-9-]+\//, "")
  return item.owned_by && item.owned_by !== "combo" ? `${plain} · ${PREFIX[item.owned_by] ?? item.owned_by}` : plain
}
