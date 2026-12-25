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
import { ProjectPluginsDialog } from "../../../src/feature-plugins/system/project-plugins"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch, json } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"


const target = "/tmp/opencode/.opencode/plugins/demo"

async function renderDialog(root: string) {
  const state = path.join(root, "state")
  await mkdir(state, { recursive: true })
  process.env.OPENCODE_HARNESS_HOME = path.join(root, "harness")
  const server = { ask: true, waiting: [{ target, digest: "d".repeat(64) }] }
  const updates: unknown[] = []
  const transport = createFetch(async (url, request) => {
    if (url.pathname !== "/api/experimental/admission/project") return
    if (request.method === "GET") return json(server)
    const body = (await request.json()) as { ask?: boolean; approve?: string }
    updates.push(body)
    if (body.ask !== undefined) server.ask = body.ask
    if (body.approve) server.waiting = []
    return json({ ask: server.ask, approved: body.approve !== undefined })
  })
  const api = createApi(transport.fetch)

  function Harness() {
    function Content() {
      onCleanup(Keymap.use().mode.push("modal"))
      const theme = useThemes().currentTokens()
      const context = {
        client: api,
        location: { directory: "/tmp/opencode" },
        data: { location: { default: () => ({ directory: root }) }, on: () => () => {} },
        get theme() {
          return theme
        },
        ui: { toast: { show: (_toast: ToastOptions) => {} }, format: { path: (value: string) => value } },
      } as unknown as Context
      return <ProjectPluginsDialog context={context} />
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
  return { app, updates }
}

test("a stray Enter approves nothing; approving sends the digest that was shown; the switch turns asking off", async () => {
  await using tmp = await tmpdir()
  const previous = process.env.OPENCODE_HARNESS_HOME
  const { app, updates } = await renderDialog(tmp.path)
  try {
    await app.waitForFrame((frame) => frame.includes(".opencode/plugins/demo") && frame.includes("[x] Ask before loading"))
    app.mockInput.pressEnter()
    await app.waitForFrame((frame) => frame.includes("Not now") && frame.includes("Approve"))
    app.mockInput.pressEnter()
    await app.waitForFrame((frame) => frame.includes("[x] Ask before loading"))
    expect(updates).toEqual([])

    app.mockInput.pressEnter()
    await app.waitForFrame((frame) => frame.includes("Not now"))
    app.mockInput.pressArrow("down")
    app.mockInput.pressEnter()
    await app.waitForFrame((frame) => !frame.includes("plugins/demo") && frame.includes("[x] Ask before loading"))
    expect(updates).toEqual([{ approve: "d".repeat(64) }])

    app.mockInput.pressEnter()
    await app.waitForFrame((frame) => frame.includes("[ ] Ask before loading"))
    expect(updates.at(-1)).toEqual({ ask: false })
  } finally {
    app.renderer.destroy()
    if (previous === undefined) delete process.env.OPENCODE_HARNESS_HOME
    else process.env.OPENCODE_HARNESS_HOME = previous
  }
})
