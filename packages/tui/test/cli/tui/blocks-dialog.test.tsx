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
import { BlocksDialog } from "../../../src/feature-plugins/system/blocks"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch, json } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

const block = {
  id: "blk_1",
  sessionID: "ses_1",
  kind: "approval",
  tool: "shell",
  summary: "shell needs approval: git push",
  created: 1,
}

async function renderBlocks(root: string, open: unknown[]) {
  const state = path.join(root, "state")
  await mkdir(state, { recursive: true })
  const answers: { path: string; body: unknown }[] = []
  const transport = createFetch(async (url, request) => {
    if (url.pathname === "/api/experimental/block") return json(open)
    if (url.pathname.endsWith("/answer")) {
      answers.push({ path: url.pathname, body: await request.json() })
      open.length = 0
      return json({ block: { ...block, outcome: "granted", resolved: 2 }, settled: true })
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
      return <BlocksDialog context={context} />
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

  const app = await testRender(() => <Harness />, { width: 80, height: 20, kittyKeyboard: true })
  app.renderer.start()
  return { app, answers }
}

test("lists a waiting call and answers it once with the chosen outcome", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderBlocks(tmp.path, [block])
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("shell needs approval: git push"))
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitForFrame((frame) => frame.includes("Allow") && frame.includes("Deny"))
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.answers.length === 1)
    expect(fixture.answers).toEqual([{ path: "/api/experimental/block/blk_1/answer", body: { outcome: "granted" } }])
    await fixture.app.waitForFrame((frame) => frame.includes("Nothing is waiting for you."))
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("says so when nothing is waiting", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderBlocks(tmp.path, [])
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("Nothing is waiting for you."))
  } finally {
    fixture.app.renderer.destroy()
  }
})
