// What a session still knows after three compactions in a row, with the harness's own compaction prompt and a real model.
//   bun scripts/retention.ts [dev|heldout] [repeats] [--long] [--misses]      --long: nine compactions, six of them of other work
// Env: OMNIROUTE_API_KEY (required), RETENTION_MODEL (default cc/claude-haiku-5-5).
import { FILLER, SCENARIOS, type Turn } from "../packages/core/test/fixture/retention"
import { buildPrompt, withOriginalRequest } from "../packages/core/src/session/compaction"

const model = process.env.RETENTION_MODEL ?? "cc/claude-haiku-5-5"
const key = process.env.OMNIROUTE_API_KEY
if (!key) throw new Error("OMNIROUTE_API_KEY is not set")
const args = process.argv.slice(2)
const split = args.find((arg) => arg === "dev" || arg === "heldout")
const repeats = Number(args.find((arg) => /^\d+$/.test(arg)) ?? 2)

const ask = async (content: string): Promise<string> => {
  const response = await fetch("http://127.0.0.1:20128/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, stream: false, max_tokens: 6_000, messages: [{ role: "user", content }] }),
    signal: AbortSignal.timeout(180_000),
  })
  if (!response.ok) throw new Error(`${response.status} ${(await response.text()).slice(0, 200)}`)
  return ((await response.json()) as { choices: { message: { content: string } }[] }).choices[0]!.message.content
}
const shown = (turns: ReadonlyArray<Turn>) => turns.map((turn) => `[${turn.role}]\n${turn.text}`).join("\n\n")
const stored = (turns: ReadonlyArray<Turn>) =>
  turns.map((turn, index) => ({ id: `msg_${index}`, type: turn.role === "tool" ? "assistant" : turn.role, text: turn.text })) as unknown as Parameters<typeof withOriginalRequest>[1]

const jobs = SCENARIOS.filter((scenario) => !split || scenario.split === split).flatMap((scenario) => Array.from({ length: repeats }, () => scenario))
const results = await Promise.all(
  jobs.map(async (scenario) => {
    let summary = ""
    for (const round of args.includes("--long") ? [...scenario.rounds, ...FILLER] : scenario.rounds) {
      const before = summary && `<conversation-checkpoint>\n<summary>\n${summary}\n</summary>\n</conversation-checkpoint>\n\n`
      const text = await ask(`${before}${shown(round)}\n\n${buildPrompt(summary !== "")}`)
      summary = withOriginalRequest(text, stored(round), summary ? ({ summary } as Parameters<typeof withOriginalRequest>[2]) : undefined)
    }
    return { scenario, summary, lost: scenario.facts.filter((fact) => !fact.want.test(summary)) }
  }),
)
for (const name of split ? [split] : ["dev", "heldout"]) {
  const rows = results.filter((row) => row.scenario.split === name)
  const facts = rows.reduce((sum, row) => sum + row.scenario.facts.length, 0)
  const lost = rows.flatMap((row) => row.lost.map((fact) => ({ id: row.scenario.id, ...fact })))
  const size = Math.round(rows.reduce((sum, row) => sum + row.summary.length / 4, 0) / rows.length)
  console.log(`${name}: kept ${facts - lost.length}/${facts} (${((100 * (facts - lost.length)) / facts).toFixed(1)}%), about ${size} tokens per checkpoint`)
  const kinds = Object.entries(Object.groupBy(lost, (fact) => fact.kind)).map(([kind, items]) => `${kind} ${items!.length}`)
  if (kinds.length > 0) console.log(`  lost: ${kinds.join(", ")}`)
  if (args.includes("--misses")) for (const fact of lost) console.log(`  ${fact.id}\t${fact.kind}\t${fact.want}`)
}
if (process.env.RETENTION_OUT) await Bun.write(process.env.RETENTION_OUT, results.map((row) => `# ${row.scenario.id}\n${row.summary}`).join("\n\n=====\n\n"))
