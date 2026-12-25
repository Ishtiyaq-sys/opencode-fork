#!/usr/bin/env bun
// Downloads skills from their own repositories, at commits that were looked at. They are not part of this repository.
//   bun scripts/get-skills.ts               the recommended ones
//   bun scripts/get-skills.ts --list        what there is
//   bun scripts/get-skills.ts --all         every collection
//   bun scripts/get-skills.ts <name ...>    chosen collections, or single skills as collection/skill
//   --to <folder>                           default: skills in your OpenCode settings folder
// A skill you already have is left as it is.
import { cp, mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises"
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import list from "./skills.json"

interface Source {
  readonly name: string
  readonly repo: string
  readonly commit: string
  readonly licence: string
  readonly about: string
  readonly folder: string
  readonly recommended?: boolean
  readonly only?: ReadonlyArray<string>
  readonly prefix?: string
  readonly as?: string
}
const sources: ReadonlyArray<Source> = list.sources
const args = process.argv.slice(2)
const at = args.indexOf("--to")
const settings = process.env.OPENCODE_CONFIG_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "opencode")
const target = path.resolve(at === -1 ? path.join(settings, "skills") : (args[at + 1] ?? ""))
const wanted = args.filter((arg, index) => !arg.startsWith("--") && (at === -1 || index !== at + 1))

if (args.includes("--list")) {
  for (const source of sources) console.log(`${source.name.padEnd(13)}${source.recommended ? "recommended  " : "             "}${source.licence.padEnd(12)}${source.about}`)
  process.exit(0)
}
const unknown = wanted.find((name) => !sources.some((source) => source.name === name.split("/")[0]))
if (unknown) {
  console.error(`"${unknown}" is not in the list. See: bun scripts/get-skills.ts --list`)
  process.exit(2)
}

const chosen = sources.filter((source) => args.includes("--all") || (wanted.length > 0 ? wanted.some((name) => name.split("/")[0] === source.name) : source.recommended))
await mkdir(target, { recursive: true })
const results = await Promise.allSettled(chosen.map(fetchSource))
results.forEach((result, index) => {
  if (result.status === "rejected") console.error(`FAIL  ${chosen[index]!.name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`)
})
console.log(`Skills are in ${target}`)
process.exit(results.some((result) => result.status === "rejected") ? 1 : 0)

async function fetchSource(source: Source) {
  const work = await mkdtemp(path.join(os.tmpdir(), "opencode-skills-"))
  try {
    await git(work, "init", "-q")
    await git(work, "fetch", "-q", "--depth=1", source.repo, source.commit)
    await git(work, "checkout", "-q", "FETCH_HEAD")
    const base = path.join(work, source.folder)
    const names = source.as ? [source.as] : (await readdir(base)).filter((name) => existsSync(path.join(base, name, "SKILL.md")) && (!source.only || source.only.includes(name)))
    const single = wanted.filter((name) => name.startsWith(`${source.name}/`)).map((name) => name.split("/")[1])
    const take = names.filter((name) => single.length === 0 || single.includes(name))
    if (take.length === 0) throw new Error("no such skill in it")
    const added = await Promise.all(take.map((name) => place(work, source.as ? base : path.join(base, name), `${source.prefix ?? ""}${name}`)))
    console.log(`ok    ${source.name}: ${added.filter(Boolean).length} added, ${added.filter((item) => !item).length} already there`)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

async function place(work: string, from: string, name: string) {
  const to = path.join(target, name)
  if (existsSync(to)) return false
  const partial = path.join(target, `.${name}.partial`)
  await rm(partial, { recursive: true, force: true })
  await cp(from, partial, { recursive: true, filter: (file) => path.basename(file) !== ".git" })
  const licence = (await readdir(work)).find((file) => /^licen[cs]e/i.test(file))
  if (licence && !(await readdir(partial)).some((file) => /^licen[cs]e/i.test(file))) await cp(path.join(work, licence), path.join(partial, licence))
  await rename(partial, to)
  return true
}

async function git(cwd: string, ...command: ReadonlyArray<string>) {
  const child = Bun.spawn(["git", "-c", "core.hooksPath=/dev/null", ...command], { cwd, stdout: "ignore", stderr: "pipe", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })
  if ((await child.exited) !== 0) throw new Error((await new Response(child.stderr).text()).trim().split("\n").at(-1) || `git ${command[0]} failed`)
}
