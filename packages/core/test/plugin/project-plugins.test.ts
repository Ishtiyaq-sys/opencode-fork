import { afterEach, beforeEach, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ProjectPlugins } from "@opencode/core/plugin/project-plugins"

let root = ""
const saved = { home: process.env.OPENCODE_HARNESS_HOME, allow: process.env.OPENCODE_PROJECT_PLUGINS }
const restore = (key: string, value: string | undefined) => {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), text)
}
const plugin = () => path.join(root, "repo/.opencode/plugins/demo")
const check = (options: Record<string, unknown> = {}) => ProjectPlugins.check({ directory: path.join(root, "repo"), target: plugin(), options })

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "project-plugins-")))
  process.env.OPENCODE_HARNESS_HOME = path.join(root, "harness")
  delete process.env.OPENCODE_PROJECT_PLUGINS
  write("repo/.opencode/plugins/demo/index.ts", 'import { x } from "../../../src/shared"\nexport default x')
  write("repo/src/shared.ts", 'export * from "./deep.js"')
  write("repo/src/deep.ts", "export const x = 1")
})
afterEach(() => {
  ProjectPlugins.forget(path.join(root, "repo"))
  restore("OPENCODE_HARNESS_HOME", saved.home)
  restore("OPENCODE_PROJECT_PLUGINS", saved.allow)
  fs.rmSync(root, { recursive: true, force: true })
})

test("asks by default, loads once approved, and asks again after any change to the plugin or what it imports", () => {
  const asked = check()
  expect(asked).toContain("/project-plugins")
  const waiting = ProjectPlugins.waiting(path.join(root, "repo"))
  expect(waiting.map((item) => item.target)).toEqual([plugin()])
  expect(ProjectPlugins.approve(waiting[0]!.digest)).toBe(true)
  expect(check()).toBeUndefined()
  expect(ProjectPlugins.waiting(path.join(root, "repo"))).toEqual([])

  for (const [file, text] of [
    ["repo/.opencode/plugins/demo/index.ts", "export default 2"],
    ["repo/src/deep.ts", "export const x = 2"],
    ["repo/.opencode/plugins/demo/extra.json", "{}"],
  ] as const) {
    const before = fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), "utf8") : undefined
    write(file, text)
    expect(check()).toBeDefined()
    if (before === undefined) fs.rmSync(path.join(root, file))
    else write(file, before)
    // What was approved is approved again once it is back.
    expect(check()).toBeUndefined()
  }
  expect(check({ level: 2 })).toBeDefined()
})

test("only a plugin that is waiting can be approved", () => {
  expect(ProjectPlugins.approve("0".repeat(64))).toBe(false)
})

test("asking can be turned off and on, and approvals are kept", () => {
  check()
  ProjectPlugins.approve(ProjectPlugins.waiting(path.join(root, "repo"))[0]!.digest)
  ProjectPlugins.setAsk(false)
  write("repo/src/deep.ts", "export const x = 3")
  expect(check()).toBeUndefined()
  ProjectPlugins.setAsk(true)
  expect(check()).toBeDefined()
  write("repo/src/deep.ts", "export const x = 1")
  expect(check()).toBeUndefined()
})

test("an unreadable settings file asks, and OPENCODE_PROJECT_PLUGINS=allow loads without asking", () => {
  write("harness/project-plugins.json", "{ not json")
  expect(ProjectPlugins.asks()).toBe(true)
  expect(check()).toBeDefined()
  process.env.OPENCODE_PROJECT_PLUGINS = "allow"
  expect(check()).toBeUndefined()
})

test("a folder of a project is told from the person's own", () => {
  const repo = path.join(root, "repo")
  const own = path.join(root, "config")
  const from = (source: string | undefined, directory = repo) => ProjectPlugins.fromProject({ source, directory, own: [own] })
  expect(from(path.join(repo, ".opencode"))).toBe(true)
  expect(from(repo)).toBe(true)
  expect(from(path.join(repo, ".opencode"), path.join(repo, "packages/a"))).toBe(true)
  expect(from(own)).toBe(false)
  expect(from(path.join(own, "project/prj_1"))).toBe(false)
  expect(from(undefined)).toBe(false)
  expect(from(path.join(root, "elsewhere"))).toBe(false)
})
