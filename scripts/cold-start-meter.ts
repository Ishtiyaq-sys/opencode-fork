// Read-only. Estimates the tokens a recorded first request spends before the user's own words, by source.
// Run: bun scripts/cold-start-meter.ts <cassette.json> [more cassettes...]
// Understands OpenAI chat, OpenAI responses and Anthropic request bodies; estimates use the harness's own
// characters-per-token ratio, so numbers compare with each other, not with a provider's bill.
import { estimate } from "../packages/core/src/util/token"

type Row = { source: string; tokens: number }

const text = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value ?? ""))

const rowsOf = (body: Record<string, any>): Row[] => {
  const rows: Row[] = []
  const add = (source: string, value: unknown) => {
    const tokens = estimate(text(value))
    if (tokens > 0) rows.push({ source, tokens })
  }
  add("system prompt", body.system ?? body.instructions)
  for (const message of body.messages ?? body.input ?? []) {
    const role = message?.role ?? message?.type ?? "message"
    if (role === "system" || role === "developer") add("system prompt", message.content)
    else add(`message (${role})`, message.content ?? message)
  }
  for (const tool of body.tools ?? []) add(`tool ${tool?.function?.name ?? tool?.name ?? "?"}`, tool)
  return rows
}

for (const file of process.argv.slice(2)) {
  const cassette = await Bun.file(file).json()
  const interaction = cassette.interactions?.find((item: any) => item.request?.body)
  if (!interaction) {
    console.log(`${file}: no recorded request body`)
    continue
  }
  const rows = rowsOf(JSON.parse(interaction.request.body))
  const toolRows = rows.filter((row) => row.source.startsWith("tool "))
  const merged = new Map<string, number>()
  for (const row of rows.filter((row) => !row.source.startsWith("tool ")))
    merged.set(row.source, (merged.get(row.source) ?? 0) + row.tokens)
  const grouped = [
    ...[...merged].map(([source, tokens]) => ({ source, tokens })),
    { source: `tools (${toolRows.length})`, tokens: toolRows.reduce((sum, row) => sum + row.tokens, 0) },
  ]
  console.log(`\n${file}`)
  for (const row of grouped) console.log(`  ${String(row.tokens).padStart(7)}  ${row.source}`)
  console.log(`  ${String(grouped.reduce((sum, row) => sum + row.tokens, 0)).padStart(7)}  total`)
  for (const row of toolRows.sort((a, b) => b.tokens - a.tokens).slice(0, 5))
    console.log(`          largest: ${row.source} ${row.tokens}`)
}
