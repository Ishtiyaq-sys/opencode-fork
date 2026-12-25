import { describe, expect, test } from "bun:test"
import { Glob } from "bun"
import path from "node:path"
import {
  assertUniqueCommandRegistry,
  normalizeSlashToken,
  validateCommandRegistry,
  type CommandScope,
  type RegistryCommandEntry,
} from "../src/context/command-registry"
import { Keymap } from "../src/context/keymap"
import { MINI_BUILTIN_SLASH_OPTIONS } from "../src/mini/footer.prompt"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"

const srcRoot = path.resolve(import.meta.dir, "../src")

function extractSlashRegistrations(filePath: string, source: string): RegistryCommandEntry[] {
  const relative = path.relative(srcRoot, filePath).replaceAll("\\", "/")
  // Skip storybook fixtures and non-registration helpers.
  if (relative.includes("/storybook/") || relative === "context/keymap.tsx") return []

  const results: RegistryCommandEntry[] = []
  // Match object literals containing `slash: { name: "...", aliases?: [...] }` with surrounding command id/name.
  const slashPattern = /slash\s*:\s*\{([^}]*)\}/g
  for (const match of source.matchAll(slashPattern)) {
    const block = match[1] ?? ""
    const nameMatch = /\bname\s*:\s*["']([^"']+)["']/.exec(block)
    if (!nameMatch) continue
    const slashName = nameMatch[1]!
    const aliasesMatch = /\baliases\s*:\s*\[([^\]]*)\]/.exec(block)
    const aliases = aliasesMatch
      ? Array.from(aliasesMatch[1]!.matchAll(/["']([^"']+)["']/g), (item) => item[1]!)
      : []

    // Look back a short window before `slash:` to extract the command id/name and route-scoped `enabled` guard.
    const start = Math.max(0, (match.index ?? 0) - 320)
    const context = source.slice(start, match.index ?? 0)
    const idMatches = Array.from(context.matchAll(/\b(?:id|name)\s*:\s*["']([^"']+)["']/g))
    const commandID = idMatches.at(-1)?.[1] ?? `${relative}:${slashName}`

    const scope: CommandScope = /router\.current\(\)\.type\s*!==\s*["']session["']/.test(context)
      ? "home"
      : relative.startsWith("routes/session/") || relative === "component/session-frame.tsx"
        ? "session"
        : "global"

    results.push({
      id: commandID,
      source: relative,
      scope,
      slash: { name: slashName, aliases },
      hasHandler: true,
    })
  }
  // Commands built from a table (`center.tsx`) name their slash as a plain string.
  for (const match of source.matchAll(/\{\s*slash\s*:\s*["']([^"']+)["']/g))
    results.push({ id: `${relative}:${match[1]}`, source: relative, scope: "global", slash: { name: match[1]! }, hasHandler: true })
  return results
}

describe("command registry collision guard", () => {
  test("detects name-vs-name, name-vs-alias, alias-vs-alias, normalization, duplicate-id, extension conflict, invalid-handler, and keyboard collisions", () => {
    const noop = () => {}

    // Name vs name
    const nameVsName = validateCommandRegistry([
      { id: "core.settings", slash: { name: "settings" }, run: noop },
      { id: "plugin.settings", slash: { name: "settings" }, run: noop },
    ])
    expect(nameVsName.map((issue) => issue.kind)).toEqual(["name-vs-name"])

    // Name vs alias
    const nameVsAlias = validateCommandRegistry([
      { id: "system.doctor", slash: { name: "doctor" }, run: noop },
      { id: "ext.health", slash: { name: "health", aliases: ["doctor"] }, run: noop },
    ])
    expect(nameVsAlias.map((issue) => issue.kind)).toEqual(["name-vs-alias"])

    // Alias vs alias
    const aliasVsAlias = validateCommandRegistry([
      { id: "cmd.one", slash: { name: "one", aliases: ["s"] }, run: noop },
      { id: "cmd.two", slash: { name: "two", aliases: ["s"] }, run: noop },
    ])
    expect(aliasVsAlias.map((issue) => issue.kind)).toEqual(["alias-vs-alias"])

    // Normalization collision (/Mode vs mode)
    const normalized = validateCommandRegistry([
      { id: "cmd.modeA", slash: { name: "/Mode" }, run: noop },
      { id: "cmd.modeB", slash: { name: " mode " }, run: noop },
    ])
    expect(normalized.map((issue) => [issue.kind, issue.token])).toEqual([["name-vs-name", "/mode"]])
    expect(normalizeSlashToken(" /Mode ")).toBe("mode")

    // Duplicate registration of same command ID in same scope
    const duplicateID = validateCommandRegistry([
      { id: "plugin.dup", scope: "global", slash: { name: "dup" }, run: noop },
      { id: "plugin.dup", scope: "global", slash: { name: "dup" }, run: noop },
    ])
    expect(duplicateID.some((issue) => issue.kind === "duplicate-id")).toBe(true)

    // Invalid handler
    const invalidHandler = validateCommandRegistry([
      { id: "broken.cmd", slash: { name: "broken" }, run: undefined },
    ])
    expect(invalidHandler.map((issue) => issue.kind)).toEqual(["invalid-handler"])

    // Keyboard collision in the same focus scope fails; mutually exclusive focus scopes pass.
    const keyCollision = validateCommandRegistry([
      { id: "action.a", focusScope: "session", keybinds: ["Ctrl+K"], run: noop },
      { id: "action.b", focusScope: "session", keybinds: ["ctrl+k"], run: noop },
      { id: "action.c", focusScope: "dialog", keybinds: ["ctrl+k"], run: noop },
    ])
    expect(keyCollision.map((issue) => [issue.kind, issue.scope])).toEqual([["keyboard-collision", "session"]])

    // Production Keymap.validateCommands rejects colliding slash names/aliases.
    expect(() =>
      Keymap.validateCommands([
        { id: "plugin.one", slash: { name: "dup" }, run: noop },
        { id: "plugin.two", slash: { name: "other", aliases: ["DUP"] }, run: noop },
      ]),
    ).toThrow(/Slash collision/)
  })

  test("permits one logical command exposed across multiple interfaces and mutually exclusive route scopes", () => {
    const noop = () => {}
    expect(() =>
      assertUniqueCommandRegistry([
        { id: "settings.open", scope: "global", interface: "home", slash: { name: "settings" }, run: noop },
        { id: "settings.open", scope: "global", interface: "mini", slash: { name: "settings" }, run: noop },
        { id: "settings.open", scope: "global", interface: "palette", slash: { name: "settings" }, run: noop },
        { id: "find.search.home", scope: "home", slash: { name: "search" }, run: noop },
        { id: "session.find", scope: "session", slash: { name: "search" }, run: noop },
      ]),
    ).not.toThrow()
  })

  test("every registered slash name and alias across packages/tui/src is 100% unique per active scope", async () => {
    const glob = new Glob("**/*.{ts,tsx}")
    const entries: RegistryCommandEntry[] = []
    for await (const file of glob.scan(srcRoot)) {
      const fullPath = path.join(srcRoot, file)
      const source = await Bun.file(fullPath).text()
      if (!source.includes("slash:")) continue
      entries.push(...extractSlashRegistrations(fullPath, source))
    }

    // Sanity check: we discovered the real TUI slash registry (app + session + system plugins).
    expect(entries.length).toBeGreaterThanOrEqual(40)
    expect(entries.some((entry) => entry.slash?.name === "settings")).toBe(true)
    expect(entries.some((entry) => entry.slash?.name === "find")).toBe(true)
    expect(entries.some((entry) => entry.slash?.name === "clear")).toBe(true)
    expect(entries.some((entry) => entry.slash?.name === "doctor")).toBe(true)
    expect(entries.some((entry) => entry.slash?.name === "apps")).toBe(true)
    expect(entries.some((entry) => entry.slash?.name === "companion")).toBe(true)
    expect(entries.some((entry) => entry.slash?.name === "nexus")).toBe(true)
    expect(entries.some((entry) => entry.slash?.name === "web")).toBe(true)

    const issues = validateCommandRegistry(entries)
    expect(issues).toEqual([])
  })

  test("every mini TUI built-in slash command is unique and exposes required system commands", () => {
    const miniEntries: RegistryCommandEntry[] = MINI_BUILTIN_SLASH_OPTIONS.map((option) => ({
      id: `mini.${option.name}`,
      source: "mini/footer.prompt.tsx",
      scope: "mini",
      interface: "mini",
      slash: { name: option.name },
      hasHandler: true,
    }))

    expect(validateCommandRegistry(miniEntries)).toEqual([])
    const names = new Set(MINI_BUILTIN_SLASH_OPTIONS.map((option) => option.name))
    for (const required of ["settings", "apps", "doctor", "mode", "needs", "clear", "new", "exit"]) {
      expect(names.has(required)).toBe(true)
    }
  })
})

function countSlashRows(frame: string, slash: string) {
  const escaped = slash.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const pattern = new RegExp(`${escaped}\\s{2,}\\S`)
  return frame.split("\n").filter((line) => pattern.test(line)).length
}

test("live TUI autocomplete renders zero duplicate entries for Phase 0 slash commands on Session and Home", async () => {
  const sessionID = "ses_registry_guard"
  const location = { directory, project: { id: "project", directory, canonical: directory } }
  const model = { providerID: "provider", id: "model" }
  await using app = await createAppFixture({
    width: 100,
    height: 30,
    args: { sessionID },
    config: { animations: false, tabs: { mode: "off" }, experimental: { "session-find": true } },
    fetch: (url) => {
      if (url.pathname === `/api/session/${sessionID}`)
        return json({
          data: {
            id: sessionID,
            projectID: "project",
            title: "Registry check",
            agent: "build",
            model,
            location: { directory },
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            time: { created: 0, updated: 0 },
          },
        })
      if (url.pathname === `/api/session/${sessionID}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${sessionID}/inbox`) return json({ data: [] })
      if (url.pathname === "/api/agent")
        return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/model")
        return json({ location, data: [{ id: "model", providerID: "provider", name: "Model", variants: [] }] })
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("Model"))

  const verifySlashes = async (slashes: readonly string[]) => {
    for (const slash of slashes) {
      await app.mockInput.typeText(slash)
      const frame = await app.waitForFrame((f) => countSlashRows(f, slash) >= 1)
      expect(countSlashRows(frame, slash)).toBe(1)
      app.mockInput.pressEscape()
      await app.waitForFrame((f) => countSlashRows(f, slash) === 0)
      app.mockInput.pressKey("u", { ctrl: true })
      await app.flush()
    }
  }

  // Session route
  await verifySlashes(["/settings", "/find", "/search", "/clear", "/companion", "/nexus", "/doctor", "/apps"])

  // Navigate to Home via /clear and verify Home route too
  await app.mockInput.typeText("/clear")
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("commands") && !frame.includes("Registry check"))

  await verifySlashes(["/settings", "/find", "/search", "/companion", "/nexus", "/doctor", "/apps"])
})
