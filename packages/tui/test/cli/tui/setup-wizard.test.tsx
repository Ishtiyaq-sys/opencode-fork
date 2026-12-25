/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../../src/config"
import { ClientProvider } from "../../../src/context/client"
import { DataProvider } from "../../../src/context/data"
import { Keymap } from "../../../src/context/keymap"
import { LocationProvider } from "../../../src/context/location"
import { RouteProvider } from "../../../src/context/route"
import { ThemeProvider, useThemes } from "../../../src/context/theme"
import "../../../src/plugin/context"
import { SetupWizardDialog } from "../../../src/feature-plugins/system/setup-wizard"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

test("SetupWizardDialog steps through theme, safety Config.Patch, workload, and summary", async () => {
  await using tmp = await tmpdir()
  const state = path.join(tmp.path, "state")
  await mkdir(state, { recursive: true })
  const patches: unknown[] = []
  const summaries: unknown[] = []
  const transport = createFetch(async (url, request) => {
    if (url.pathname === "/api/experimental/config" && request.method === "PATCH") {
      patches.push(await request.json())
      return new Response(null, { status: 204 })
    }
  })
  const api = createApi(transport.fetch)

  function Harness() {
    const theme = useThemes().currentTokens()
    const context = {
      client: api,
      data: { location: { default: () => ({ directory: tmp.path }) }, on: () => () => {} },
      get theme() {
        return theme
      },
      ui: { toast: { show: (_toast: ToastOptions) => {} }, format: { path: (value: string) => value } },
    } as unknown as Context
    return <SetupWizardDialog context={context} onFinish={(summary) => summaries.push(summary)} />
  }

  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ home: tmp.path, state, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
          <RouteProvider initialRoute={{ type: "home" }}>
            <ClientProvider api={api}>
              <DataProvider directory={tmp.path}>
                <LocationProvider>
                  <Keymap.Provider>
                    <ThemeProvider mode="dark" source={emptyThemeSource}>
                      <ToastProvider>
                        <DialogProvider>
                          <Harness />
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
    ),
    { width: 96, height: 18 },
  )

  const clickLabel = async (label: string) => {
    const lines = app.captureCharFrame().split("\n")
    const row = lines.findIndex((line) => line.includes(label))
    expect(row).toBeGreaterThanOrEqual(0)
    await app.mockMouse.click(lines[row]!.indexOf(label) + 2, row)
    await app.renderOnce()
  }

  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("OpenCode Developer Setup (step 1/4)")
    await clickLabel("Harness Bots [1]")
    await clickLabel("Continue [n]")

    expect(app.captureCharFrame()).toContain("step 2/4")
    await clickLabel("Hardened (pins + tracking) [h]")
    await app.waitFor(() => patches.length === 1)
    expect(patches).toEqual([{ experimental: { mission_state: true, mcp_pin: true, skill_pin: true } }])

    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("step 3/4")
    await clickLabel("Developer [d]")

    expect(app.captureCharFrame()).toContain("Setup complete!")
    await clickLabel("Finish [f]")
    expect(summaries).toEqual([{ theme: "harness-bots", animations: true, safety: "hardened", workload: "developer" }])
  } finally {
    app.renderer.destroy()
  }
})
