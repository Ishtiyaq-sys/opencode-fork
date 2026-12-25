import { expect, test } from "bun:test"
import { TuiKeybind } from "../src/config/keybind"

type Entry = { name: string; scope: string; keys: string[] }

const entries: Entry[] = Object.entries(TuiKeybind.Definitions).map(([name, item]) => {
  const list = Array.isArray(item.default) ? item.default : [item.default]
  const keys = list.flatMap((value) => {
    if (value === false || value === "none") return []
    if (typeof value === "string") return value.split(",").map((key) => key.trim())
    return typeof value.key === "string" ? [value.key] : []
  })
  return { name, scope: name.split(".").slice(0, -1).join(".") || name, keys: keys.filter((key) => key !== "none") }
})

test("every binding has a description, so it can be listed and rebound", () => {
  for (const [name, item] of Object.entries(TuiKeybind.Definitions)) expect(item.description.length, name).toBeGreaterThan(0)
})

test("no two bindings in one scope use the same key", () => {
  const seen = new Map<string, string>()
  const clashes = entries.flatMap((entry) =>
    entry.keys.flatMap((key) => {
      const id = `${entry.scope}\u0000${key}`
      const other = seen.get(id)
      seen.set(id, entry.name)
      return other ? [`${other} and ${entry.name} both use ${key}`] : []
    }),
  )
  expect(clashes).toEqual([])
})

// A bare letter, digit or symbol types into the prompt, so only a page that has no prompt may bind one.
// composer.terminal is the terminal picker, whose keys apply only while that list is open and holds focus.
const pagesWithoutPrompt = new Set(["diff", "nexus", "lab", "which-key", "dialog", "select", "tree", "menu", "storybook", "scrap", "composer.terminal"])

test("a bare printable key is bound only on a page that has no prompt", () => {
  const bare = entries.flatMap((entry) =>
    pagesWithoutPrompt.has(entry.scope) || pagesWithoutPrompt.has(entry.name.split(".")[0]!)
      ? []
      : entry.keys.filter((key) => /^[\x21-\x7e]$/.test(key) || /^\d$/.test(key)).map((key) => `${entry.name}: ${key}`),
  )
  expect(bare).toEqual([])
})
