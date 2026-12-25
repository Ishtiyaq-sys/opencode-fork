// Scores the skill picker on everyday requests against the skills installed on this computer.
//   bun scripts/skill-choice.ts [dev|heldout] [--misses]             the fixed wordings alone, without a model
//   bun scripts/skill-choice.ts [dev|heldout] [--misses] --reader    as it works live: a small model reads what they do not know
// Env for --reader: OMNIROUTE_API_KEY, READER_MODEL (default cc/claude-haiku-5-5).
import { readdir } from "fs/promises"
import os from "os"
import path from "path"
import { CHOICES } from "../packages/core/test/fixture/skill-choice"
import { KeelService } from "../packages/core/src/orchestration/keel-service"
import { OrchestrationSkills } from "../packages/core/src/orchestration/skills"
import { RequestReaderPlugin } from "../packages/core/src/plugin/request-reader"
import type { Skill } from "../packages/core/src/skill"

const folders = process.env.SKILLS_DIR?.split(":") ?? [".config/opencode/skills", ".agents/skills", ".claude/skills"].map((dir) => path.join(os.homedir(), dir))
const synced = await Array.fromAsync(new Bun.Glob("*").scan({ cwd: path.join(os.homedir(), ".claude/skills/synced"), onlyFiles: false, absolute: true })).catch(() => [])
const field = (text: string, name: string) => {
  const raw = new RegExp(`^${name}:[ \\t]*(?:[|>][+-]?[ \\t]*\\n((?:[ \\t]+.*\\n?)+)|(.*(?:\\n[ \\t]+.*)*))`, "m").exec(text.split(/^---$/m)[1] ?? "")
  return (raw?.[1] ?? raw?.[2] ?? "").replace(/\s+/g, " ").trim().replace(/^["']|["']$/g, "")
}
export const catalog = (
  await Promise.all(
    [...folders, ...(process.env.SKILLS_DIR ? [] : synced)].map(async (folder) =>
      Promise.all(
        (await readdir(folder).catch(() => [])).map(async (id) => {
          const file = path.join(folder, id, "SKILL.md")
          const text = await Bun.file(file).text().catch(() => "")
          return text ? [{ id, name: field(text, "name") || id, description: field(text, "description"), content: text.replace(/^---\n[\s\S]*?\n---\n/, ""), path: file }] : []
        }),
      ),
    ),
  )
)
  .flat(2)
  .filter((skill, index, all) => all.findIndex((other) => other.id === skill.id) === index) as unknown as ReadonlyArray<Skill.Info>

export const score = (split: string | undefined, choose: (prompt: string) => ReadonlyArray<string>) => {
  const rows = CHOICES.filter((item) => !split || item.split === split).map((item) => {
    const got = choose(item.prompt)[0]
    return { ...item, got, right: item.accept.length === 0 ? got === undefined : got !== undefined && item.accept.includes(got) }
  })
  const wants = rows.filter((row) => row.accept.length > 0)
  const none = rows.filter((row) => row.accept.length === 0)
  return { rows, line: `right ${rows.filter((row) => row.right).length}/${rows.length}; needs a skill ${wants.filter((row) => row.right).length}/${wants.length} (wrong skill ${wants.filter((row) => row.got && !row.right).length}, none ${wants.filter((row) => !row.got).length}); needs none ${none.filter((row) => row.right).length}/${none.length}` }
}

const readAll = async () => {
  const waiting = CHOICES.map((item) => item.prompt).filter(RequestReaderPlugin.unsure)
  const times: number[] = []
  const worker = async (): Promise<void> => {
    const request = waiting.pop()
    if (request === undefined) return
    const began = performance.now()
    const response = await fetch("http://127.0.0.1:20128/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.OMNIROUTE_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ model: process.env.READER_MODEL ?? "cc/claude-haiku-5-5", stream: false, max_tokens: 2_000, messages: [{ role: "user", content: RequestReaderPlugin.question(request, catalog) }] }),
      signal: AbortSignal.timeout(40_000),
    })
    if (!response.ok) throw new Error(`${response.status} ${(await response.text()).slice(0, 200)}`)
    times.push(performance.now() - began)
    const reading = RequestReaderPlugin.parse(((await response.json()) as { choices: { message: { content: string } }[] }).choices[0]!.message.content)
    if (reading) OrchestrationSkills.learn(request, { ...reading, skills: reading.skills ?? [] })
    return worker()
  }
  const asked = waiting.length
  await Promise.all(Array.from({ length: 6 }, worker))
  console.log(`asked the reader about ${asked} of ${CHOICES.length} requests, ${(times.toSorted((a, b) => a - b)[times.length >> 1]! / 1000).toFixed(1)} s each (median)`)
}

if (import.meta.main) {
  if (process.argv.includes("--reader")) await readAll()
  const only = process.argv.slice(2).find((arg) => arg === "dev" || arg === "heldout")
  for (const split of only ? [only] : ["dev", "heldout"]) {
    const result = score(split, (task) => KeelService.pick({ task, catalog }).map((item) => item.id))
    console.log(`${split}: ${result.line}`)
    if (process.argv.includes("--misses")) for (const row of result.rows.filter((item) => !item.right)) console.log(`  ${row.got ?? "-"}\t<- ${row.prompt}`)
  }
  const missing = [...new Set(CHOICES.filter((item) => item.accept.length > 0 && !item.accept.some((id) => catalog.some((skill) => skill.id === id))).map((item) => item.accept.join("/")))]
  console.log(`${catalog.length} skills${missing.length > 0 ? `; not installed, so cannot be right: ${missing.join(", ")}` : ""}`)
}
