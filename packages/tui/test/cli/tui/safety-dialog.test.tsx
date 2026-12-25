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
import { SafetyDialog } from "../../../src/feature-plugins/system/safety-switches"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch, json } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

async function renderSafety(root: string, flags: Record<string, boolean>, failPatch = false) {
  const state = path.join(root, "state")
  await mkdir(state, { recursive: true })
  const patches: unknown[] = []
  const transport = createFetch(async (url, request) => {
    if (url.pathname === "/api/config")
      return json([{ type: "document", source: "global", info: { experimental: flags } }])
    if (url.pathname === "/api/experimental/config" && request.method === "PATCH") {
      if (failPatch) return json({ _tag: "UnknownError", message: "disk full" }, { status: 500 })
      const body = (await request.json()) as { experimental: Record<string, boolean> }
      patches.push(body)
      Object.assign(flags, body.experimental)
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
      return <SafetyDialog context={context} />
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

test("shows every switch with its current state, all off when the config says nothing", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderSafety(tmp.path, { mcp_pin: true })
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("[x] MCP tool pinning"))
    const frame = fixture.app.captureCharFrame()
    expect(frame).toContain("[ ] Request tracking")
    expect(frame).toContain("[ ] Skill hash check")
    expect(frame).toContain("[ ] Extension allow-list")
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("flips the chosen switch through the config patch and shows the new state", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderSafety(tmp.path, {})
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("[ ] Request tracking"))
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.patches.length === 1)
    expect(fixture.patches).toEqual([{ experimental: { mission_state: true } }])
    await fixture.app.waitForFrame((frame) => frame.includes("[x] Request tracking"))
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("leaves the switch as it was when the patch fails", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderSafety(tmp.path, {}, true)
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("[ ] Request tracking"))
    fixture.app.mockInput.pressEnter()
    await Bun.sleep(300)
    await fixture.app.renderOnce()
    expect(fixture.app.captureCharFrame()).toContain("[ ] Request tracking")
    expect(fixture.patches).toEqual([])
  } finally {
    fixture.app.renderer.destroy()
  }
})
