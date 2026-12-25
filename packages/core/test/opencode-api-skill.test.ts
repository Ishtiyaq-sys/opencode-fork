import { expect, test } from "bun:test"
import path from "node:path"
import { SkillPlugin } from "@opencode/core/plugin/skill"
import { directory, render } from "../script/generate-api-skill"

test("the opencode skill's API reference matches openapi.json", async () => {
  const files = await render()
  // Bun.Glob yields native separators, so Windows lists `api\session.md` where render() keys `api/session.md`.
  const current = (await Array.fromAsync(new Bun.Glob("**/*.md").scan({ cwd: directory }))).map((file) =>
    file.split(path.sep).join("/"),
  )
  expect(current.toSorted()).toEqual(Object.keys(files).toSorted())
  for (const [file, content] of Object.entries(files)) {
    // Run `bun run generate` from packages/protocol (or `bun run generate:api-skill` from packages/core) when this fails.
    expect(await Bun.file(path.join(directory, file)).text()).toBe(content)
    // Keep individual group files small enough for progressive disclosure.
    if (file.startsWith("api/")) expect(Buffer.byteLength(content)).toBeLessThanOrEqual(8192)
  }
})

test("every command and tool the harness section names exists", async () => {
  const text = SkillPlugin.OpencodeContent.split("## Harness\n")[1]!.split("\n## ")[0]!
  const read = async (cwd: string) =>
    (await Promise.all([...new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd, absolute: true })].map((file) => Bun.file(file).text()))).join("\n")
  const [tui, core] = await Promise.all([read(`${import.meta.dir}/../../tui/src`), read(`${import.meta.dir}/../src`)])
  const commands = [...new Set([...text.matchAll(/`\/([a-z][a-z-]*)/g)].map((match) => match[1]!))]
  expect(commands.length).toBeGreaterThan(40)
  expect(commands.filter((name) => !new RegExp(`(slash: |name: |aliases: \\[[^\\]]*)"${name}"`).test(tui))).toEqual([])
  const tools = [...new Set([...text.matchAll(/`([a-z]+_[a-z_]+)`/g)].map((match) => match[1]!))]
  expect(tools).toContain("orchestration_run")
  expect(tools.filter((name) => !core.includes(name))).toEqual([])
})
