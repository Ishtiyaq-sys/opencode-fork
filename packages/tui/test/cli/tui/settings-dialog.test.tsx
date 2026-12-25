/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { onCleanup } from "solid-js"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../../src/config"
import { Keymap } from "../../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../../src/context/theme"
import "../../../src/plugin/context"
import { ClientProvider } from "../../../src/context/client"
import { DataProvider } from "../../../src/context/data"
import { LocationProvider } from "../../../src/context/location"
import { RouteProvider } from "../../../src/context/route"
import {
  SETTINGS_FIELDS,
  SettingsDialog,
  buildSettingPatch,
  formatDiffLines,
  validateSettingValue,
} from "../../../src/feature-plugins/system/settings"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { createAppFixture } from "../../fixture/app"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch, directory, json } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

async function renderSettings(root: string, doc: Record<string, unknown>) {
  const state = path.join(root, "state")
  await mkdir(state, { recursive: true })
  const patches: unknown[] = []
  const transport = createFetch(async (url, request) => {
    if (url.pathname === "/api/config") return json([{ type: "document", source: "global", info: doc }])
    if (url.pathname === "/api/experimental/config" && request.method === "PATCH") {
      const body = (await request.json()) as Record<string, unknown>
      patches.push(body)
      if (body.shell !== undefined) doc.shell = body.shell
      if (body.experimental && typeof body.experimental === "object") {
        doc.experimental = { ...(doc.experimental as Record<string, unknown> | undefined), ...body.experimental }
      }
      return new Response(null, { status: 204 })
    }
  })
  const api = createApi(transport.fetch)

  function Harness() {
    function Content() {
      onCleanup(Keymap.use().mode.push("modal"))
      const theme = useThemes().currentTokens()
      const context = {
        client: api,
        data: { location: { default: () => ({ directory: root }) }, on: () => () => {} },
        get theme() {
          return theme
        },
        ui: { toast: { show: (_toast: ToastOptions) => {} }, format: { path: (value: string) => value } },
      } as unknown as Context
      return <SettingsDialog context={context} />
    }
    return (
      <TestTuiContexts directory={root} paths={{ home: root, state, worktree: root }}>
        <ConfigProvider config={createTuiResolvedConfig()}>
          <RouteProvider initialRoute={{ type: "home" }}>
            <ClientProvider api={api}>
              <DataProvider directory={root}>
                <LocationProvider>
                  <Keymap.Provider>
                    <ThemeProvider mode="dark" source={emptyThemeSource}>
                      <ToastProvider>
                        <DialogProvider>
                          <Content />
                        </DialogProvider>
                      </ToastProvider>
                    </ThemeProvider>
                  </Keymap.Provider>
                </LocationProvider>
              </DataProvider>
            </ClientProvider>
          </RouteProvider>
        </ConfigProvider>
      </TestTuiContexts>
    )
  }

  const app = await testRender(() => <Harness />, { width: 100, height: 24, kittyKeyboard: true })
  app.renderer.start()
  return { app, patches }
}

test("validates shell paths and formats diff preview lines", () => {
  const shellField = SETTINGS_FIELDS[0]!
  expect(validateSettingValue(shellField, "/bin/zsh")).toBeUndefined()
  expect(validateSettingValue(shellField, "   ")).toContain("empty")
  expect(validateSettingValue(shellField, "/bin/sh\n")).toContain("control")

  const flagField = SETTINGS_FIELDS[1]!
  const patch = buildSettingPatch(flagField, true)
  expect(patch).toEqual({ experimental: { mission_state: true } })
  expect(formatDiffLines({ field: flagField, before: false, after: true, patch })).toEqual([
    "--- experimental.mission_state",
    "- false",
    "+ true",
  ])
})

test("lists config fields, MCP servers and permissions, previews diff, and writes via Config.Patch", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderSettings(tmp.path, {
    shell: "/bin/bash",
    experimental: { mcp_pin: false },
    mcp: { servers: { homeassistant: { type: "remote", url: "http://ha.local/mcp" } } },
    permissions: [{ action: "shell", resource: "*", effect: "ask" }],
  })
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("[/bin/bash] Default shell"))

    // Verify search finds MCP entries and permission rules.
    await fixture.app.mockInput.typeText("homeassistant")
    await fixture.app.waitForFrame((frame) => frame.includes("MCP: homeassistant"))
    for (let i = 0; i < "homeassistant".length; i++) fixture.app.mockInput.pressBackspace()

    await fixture.app.mockInput.typeText("Permission")
    await fixture.app.waitForFrame((frame) => frame.includes("Permission rules (1)"))
    for (let i = 0; i < "Permission".length; i++) fixture.app.mockInput.pressBackspace()

    // Search for Request tracking, select it to open diff preview, then press Enter to apply patch.
    await fixture.app.mockInput.typeText("Request tracking")
    await fixture.app.waitForFrame((frame) => frame.includes("[ ] Request tracking"))
    fixture.app.mockInput.pressEnter()

    await fixture.app.waitForFrame(
      (frame) => frame.includes("Diff preview: Request tracking") && frame.includes("+ true"),
    )
    fixture.app.mockInput.pressEnter()

    await fixture.app.waitFor(() => fixture.patches.length === 1)
    expect(fixture.patches).toEqual([{ experimental: { mission_state: true } }])
    await fixture.app.waitForFrame((frame) => frame.includes("[x] Request tracking"))
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("offers Activepieces and Home Assistant MCP presets and prints the config plan without writing", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderSettings(tmp.path, {})
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("Default shell"))
    await fixture.app.mockInput.typeText("Preset: Home Assistant")
    await fixture.app.waitForFrame((frame) => frame.includes("Preset: Home Assistant"))
    fixture.app.mockInput.pressEnter()

    await fixture.app.waitForFrame((frame) => frame.includes("Home Assistant URL"))
    await fixture.app.mockInput.typeText("http://ha.local:8123")
    fixture.app.mockInput.pressEnter()

    await fixture.app.waitForFrame(
      (frame) =>
        frame.includes("mcp.servers.homeassistant") &&
        frame.includes("http://ha.local:8123/mcp_server/sse") &&
        frame.includes("HOME_ASSISTANT_TOKEN"),
    )
    expect(fixture.patches).toEqual([])
  } finally {
    fixture.app.renderer.destroy()
  }
})

function countSlashEntries(frame: string, slash: string) {
  const pattern = new RegExp(`${slash.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s{2,}\\S`)
  return frame.split("\n").filter((line) => pattern.test(line)).length
}

test("registers a single /settings slash command on Home that opens SettingsDialog and keeps /config-raw for DialogConfig", async () => {
  await using setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false },
    fetch: async (url) => {
      if (url.pathname === "/api/config")
        return json([{ type: "document", source: "global", info: { shell: "/bin/zsh" } }])
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))

  await setup.mockInput.typeText("/settings")
  const autocomplete = await setup.waitForFrame(
    (frame) => frame.includes("/settings") && frame.includes("Open settings"),
  )
  expect(countSlashEntries(autocomplete, "/settings")).toBe(1)

  setup.mockInput.pressEnter()
  const dialogFrame = await setup.waitForFrame(
    (frame) => frame.includes("[/bin/zsh] Default shell") && frame.includes("Request tracking"),
  )
  expect(dialogFrame).not.toContain("Color mode")
  expect(dialogFrame).not.toContain("Animations")

  setup.mockInput.pressEscape()
  await setup.waitForFrame((frame) => !frame.includes("Default shell"))

  await setup.mockInput.typeText("/config-raw")
  await setup.waitForFrame((frame) => frame.includes("/config-raw"))
  setup.mockInput.pressEnter()
  const rawConfig = await setup.waitForFrame(
    (frame) => frame.includes("Color mode") && frame.includes("Animations"),
  )
  expect(rawConfig).not.toContain("Default shell")
})

test("registers a single /settings slash command inside a session and opens SettingsDialog", async () => {
  const location = { directory, project: { id: "project", directory, canonical: directory } }
  const session = {
    id: "ses_settings",
    title: "Settings check",
    projectID: "project",
    location: { directory },
    agent: "build",
    model: { providerID: "provider", id: "model" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  await using setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false, session: { sidebar: "hide" } },
    args: { sessionID: session.id },
    fetch: async (url) => {
      if (url.pathname === "/api/location") return json(location)
      if (url.pathname === "/api/agent")
        return json({ location, data: [{ id: "build", mode: "primary", hidden: false, permissions: [] }] })
      if (url.pathname === "/api/model")
        return json({ location, data: [{ id: "model", providerID: "provider", name: "Model", variants: [] }] })
      if (url.pathname === "/api/provider") return json({ location, data: [{ id: "provider", name: "Provider" }] })
      if (url.pathname === "/api/session") return json({ data: [], cursor: {} })
      if (url.pathname === "/api/session/ses_settings") return json({ data: session })
      if (/^\/api\/session\/ses_settings\/(message|inbox|permission)$/.test(url.pathname))
        return json({ data: [], cursor: {} })
      if (url.pathname === "/api/config")
        return json([{ type: "document", source: "global", info: { shell: "/bin/fish" } }])
    },
  })
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes(session.title))

  await setup.mockInput.typeText("/settings")
  const autocomplete = await setup.waitForFrame(
    (frame) => frame.includes("/settings") && frame.includes("Open settings"),
  )
  expect(countSlashEntries(autocomplete, "/settings")).toBe(1)

  setup.mockInput.pressEnter()
  const dialogFrame = await setup.waitForFrame(
    (frame) => frame.includes("[/bin/fish] Default shell") && frame.includes("Request tracking"),
  )
  expect(dialogFrame).not.toContain("Color mode")
})
