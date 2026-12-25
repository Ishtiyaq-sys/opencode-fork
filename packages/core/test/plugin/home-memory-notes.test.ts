import { expect, test } from "bun:test"
import path from "path"
import { Effect } from "effect"
import { FSUtil } from "@opencode/util/fs-util"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { HomeMemoryPlugin } from "@opencode/core/plugin/home-memory"

const note = (file: string, text: string) => ({ file, text })

test("wishes for every project and notes of this one are shown whole while they are short", () => {
  const text = HomeMemoryPlugin.remembered([note("/m/preferences.md", "Dates are ISO week dates")], [note("/m/projects/shop/tags.md", "Tags are rel-2026-07")])!
  expect(text).toContain("Dates are ISO week dates")
  expect(text.indexOf("for every project")).toBeLessThan(text.indexOf("Tags are rel-2026-07"))
  expect(HomeMemoryPlugin.remembered([], [])).toBeUndefined()
  expect(HomeMemoryPlugin.remembered([note("/m/a.md", "  \n")], [])).toBeUndefined()
})

test("many notes become one line each, with the file to read, and none goes missing without a word", () => {
  const many = Array.from({ length: 60 }, (_, index) => note(`/m/${index}.md`, `---\nname: x\n---\n# Topic ${index}\n${"long words ".repeat(60)}`))
  const text = HomeMemoryPlugin.remembered(many, [])!
  expect(text).toContain("- /m/0.md: Topic 0 long words")
  expect(text).toContain("and 20 more in the same folder")
  expect(text.length).toBeLessThan(12_000)
})

testEffect(AppNodeBuilder.build(FSUtil.node)).live("two projects whose folders share a name keep their notes apart, and each finds its own again", () =>
  Effect.gen(function* () {
    const root = (yield* tmpdirScoped()).path
    const fs = yield* FSUtil.Service
    const old = path.join(root, "shop")
    yield* fs.ensureDir(old)
    const first = yield* HomeMemoryPlugin.folderOf(fs, root, "/work/a/shop")
    const second = yield* HomeMemoryPlugin.folderOf(fs, root, "/work/b/shop")
    expect(first).toBe(old)
    expect(second).not.toBe(first)
    expect(yield* HomeMemoryPlugin.folderOf(fs, root, "/work/a/shop")).toBe(first)
    expect(yield* HomeMemoryPlugin.folderOf(fs, root, "/work/b/shop")).toBe(second)
  }),
)
