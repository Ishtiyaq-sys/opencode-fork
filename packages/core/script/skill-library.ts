// Widens the skill library from folders of downloaded skills, without duplicates.
//   bun packages/core/script/skill-library.ts <folder>...          shows what is new, what is left out and why
//   bun packages/core/script/skill-library.ts <folder>... --only=a,b    looks at these alone: a library is for work that comes up, not a collection
//   bun packages/core/script/skill-library.ts <folder>... --yes    adds the new ones to the skill pool as library skills
// Library skills are never listed in a chat; the harness looks through them when no installed skill covers the work.
// Left out: a name already held, a skill that does the job of one already held, one that does not say what it is for, and one
// in which the extension scan finds something blocking (`harness-admit`, `skill-hub` use the same scan).
import { Effect } from "effect"
import { readdir } from "fs/promises"
import os from "os"
import path from "path"
import { SkillFile } from "../src/config/plugin/skill-file"
import { Database } from "../src/database/database"
import { AppNodeBuilder } from "../src/effect/app-node-builder"
import { ExtensionScan } from "../src/extension-scan"
import { OrchestrationSkills } from "../src/orchestration/skills"
import { SkillLibrary } from "../src/skill-pool/library"
import { SkillPool } from "../src/skill-pool/pool"
import type { Skill } from "../src/skill"

const database = path.resolve(os.homedir(), ".local/share/opencode", process.env.OPENCODE_DB ?? "opencode-local.db")
if (!(await Bun.file(database).exists())) throw new Error(`no database at ${database}; name it with OPENCODE_DB`)
const yes = process.argv.includes("--yes")
const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length).split(",")
const roots = process.argv.slice(2).filter((arg) => !arg.startsWith("--")).map((dir) => path.resolve(dir))
if (roots.length === 0) throw new Error("usage: bun packages/core/script/skill-library.ts <folder>... [--yes]")

type Found = { readonly id: string; readonly name: string; readonly description: string; readonly folder: string }
const read = async (folder: string): Promise<Found | undefined> => {
  const file = path.join(folder, "SKILL.md")
  const text = await Bun.file(file).text().catch(() => "")
  const parsed = text === "" ? undefined : SkillFile.parse(folder, file, text)
  if (parsed?._tag !== "Parsed") return undefined
  const id = path.basename(folder)
  return { id, name: id, description: (parsed.skill.description ?? "").replace(/\s+/g, " ").trim(), folder }
}
const scan = async (folder: string) => {
  const found = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: folder, absolute: true }))
  const bytes = await Promise.all(found.map((file) => Bun.file(file).bytes()))
  return bytes.flatMap((data) => (data.includes(0) ? [] : ExtensionScan.scan(new TextDecoder().decode(data))))
}
const installed = (
  await Promise.all(
    [".config/opencode/skills", ".agents/skills", ".claude/skills"].map((dir) => path.join(os.homedir(), dir)).concat(path.join(import.meta.dir, "../../../.opencode/skills")).map(async (dir) =>
      Promise.all((await readdir(dir).catch(() => [])).map((name) => read(path.join(dir, name)))),
    ),
  )
).flat().filter((skill) => skill !== undefined)
const files = (await Promise.all(roots.map((root) => Array.fromAsync(new Bun.Glob("**/SKILL.md").scan({ cwd: root, absolute: true }))))).flat().toSorted()

const program = Effect.gen(function* () {
  const pool = yield* SkillPool.Service
  const held: Array<{ id: string; name: string; description: string }> = [...installed, ...(yield* SkillLibrary.held(pool, installed.map((skill) => skill.id))).map((skill) => ({ ...skill, name: skill.id }))]
  const left = new Map<string, Array<string>>()
  const out = (why: string, what: string) => void left.set(why, [...(left.get(why) ?? []), what])
  let added = 0
  console.log(`${held.length} skills held already`)
  for (const file of files.filter((item) => !only || only.includes(path.basename(path.dirname(item))))) {
    const skill = yield* Effect.promise(() => read(path.dirname(file)))
    if (!skill || skill.description.length < 40) { out("does not say what it is for", path.basename(path.dirname(file))); continue }
    if (held.some((other) => other.id === skill.id)) { out("name already held", skill.id); continue }
    const twin = held.find((other) => OrchestrationSkills.similarity(other as unknown as Skill.Info, skill as unknown as Skill.Info) >= OrchestrationSkills.SIMILAR)
    if (twin) { out("same job as one held", `${skill.id} = ${twin.id}`); continue }
    const blocking = (yield* Effect.promise(() => scan(skill.folder))).filter((finding) => finding.severity === "block")
    if (blocking.length > 0) { out("scan found something blocking", `${skill.id}: ${blocking[0]!.kind}`); continue }
    held.push(skill)
    added++
    if (yes) yield* pool.add(skill.folder, "library")
    console.log(`+ ${skill.id}: ${skill.description.slice(0, 90)}`)
  }
  for (const [why, names] of left) console.log(`\nleft out, ${why} (${names.length}): ${names.join(", ")}`)
  console.log(`\n${added} new of ${files.length}${yes ? ", added to the library" : "; nothing was changed, add --yes"}`)
})
await Effect.runPromise(program.pipe(Effect.provide(AppNodeBuilder.build(SkillPool.node, [Database.node.replace(Database.configured({ path: database }))]))) as Effect.Effect<void>)
