import { expect, test } from "bun:test"
import { mkdir, writeFile } from "fs/promises"
import path from "path"
import { RequestReaderPlugin } from "@opencode/core/plugin/request-reader"
import { SkillLibrary } from "@opencode/core/skill-pool/library"
import { Effect } from "effect"
import { tmpdir } from "./fixture/tmpdir"

test("the library offers the newest copy of what is not installed, near the request, by its file", async () => {
  await using dir = await tmpdir()
  const rows = [["seo", "h1", 1], ["seo", "h2", 2], ["xlsx", "h3", 1], ["empty", "h4", 1], ["go-ci", "h5", 1]] as const
  for (const [name, hash] of rows) {
    await mkdir(path.join(dir.path, name, hash), { recursive: true })
    await writeFile(path.join(dir.path, name, hash, "SKILL.md"), name === "empty" ? "no header" : `---\nname: ${name}\ndescription: ${name === "seo" ? "Improve how a shop ranks on google" : "Pipelines for go projects"} ${hash}.\n---\nText\n`)
  }
  const pool = { list: () => Effect.succeed(rows.map(([name, hash, imported_at]) => ({ name, hash, imported_at }))), directory: (name: string, hash: string) => path.join(dir.path, name, hash) } as never
  const held = await Effect.runPromise(SkillLibrary.held(pool, ["xlsx"]))
  expect(held.map((skill) => [skill.id, skill.file])).toEqual([["seo", path.join(dir.path, "seo/h2/SKILL.md")], ["go-ci", path.join(dir.path, "go-ci/h5/SKILL.md")]])
  expect(SkillLibrary.near("why is my shop not on google", held).map((skill) => skill.id)).toEqual(["seo"])
  expect(SkillLibrary.offer(held[0]!)).toContain(held[0]!.file)
  expect(['{"skill": "seo"}', 'Sure: {"skill":""}', "seo"].map(RequestReaderPlugin.parsePick)).toEqual(["seo", undefined, undefined])
})
