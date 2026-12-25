import { expect, test } from "bun:test"
import { Glob } from "bun"
import path from "node:path"

const root = path.join(import.meta.dir, "..", "src")

/** Every slash name and alias the full terminal declares, with the file that declares it. */
const declared = async () => {
  const found: Array<{ readonly name: string; readonly file: string }> = []
  for await (const file of new Glob("**/*.{ts,tsx}").scan(root)) {
    if (file.startsWith("mini/")) continue
    const text = await Bun.file(path.join(root, file)).text()
    for (const match of text.matchAll(/slash:\s*\{\s*name:\s*"([^"]+)"(?:\s*,\s*aliases:\s*\[([^\]]*)\])?/g)) {
      found.push({ name: match[1]!, file })
      for (const alias of (match[2] ?? "").matchAll(/"([^"]+)"/g)) found.push({ name: alias[1]!, file })
    }
  }
  return found
}

// Collisions are guarded by slash-command-registry.test.tsx; this checks the §12.9 list is complete.
test("§12.9 every command the spec lists is reachable as a slash command (or a /evolve option)", async () => {
  const names = new Set((await declared()).map((entry) => entry.name))
  const listed = [
    "why",
    "needs",
    "doctor",
    "settings",
    "mode",
    "apps",
    "setup",
    "packs",
    "add-model",
    "memory",
    "skills",
    "knowledge",
    "patterns",
    "research",
    "learning",
    "learn",
    "recovery",
    "evolve",
    "versions",
    "security",
    "backup",
    "restore",
    "export",
    "import",
    "forget",
    "offline",
    "stop-all",
    "nexus",
    "companion",
  ]
  expect(listed.filter((name) => !names.has(name))).toEqual([])
})
