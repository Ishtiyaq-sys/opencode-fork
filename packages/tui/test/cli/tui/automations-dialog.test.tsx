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
import { AutomationsDialog, readTime, when } from "../../../src/feature-plugins/system/automations"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch, json } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"


async function renderDialog(root: string, sessionID?: string) {
  const state = path.join(root, "state")
  await mkdir(state, { recursive: true })
  const row = {
    id: "atm_1", name: "Morning check", projectID: "global", directory: root, tz: "UTC", status: "active", runCount: 1,
    trigger: { type: "cron", cron: "0 9 * * 1-5" }, action: { type: "prompt", prompt: "Look at the build" },
    lastRunAt: 0, lastOutcome: "failed", lastOutput: "The build broke", time: { created: 0, updated: 0 },
  }
  const updates: Array<{ readonly path: string; readonly method: string; readonly body: unknown }> = []
  const transport = createFetch(async (url, request) => {
    if (!url.pathname.startsWith("/api/experimental/automation")) return
    if (request.method === "GET") return json({ data: [row] })
    updates.push({ path: url.pathname, method: request.method, body: await request.json().catch(() => undefined) })
    return json({ data: row })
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
      return <AutomationsDialog context={context} sessionID={sessionID} />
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

const until = async (app: Awaited<ReturnType<typeof renderDialog>>["app"], text: string) => {
  for (let i = 0; i < 100; i++) {
    await app.renderOnce()
    if (app.captureCharFrame().includes(text)) return
    await Bun.sleep(20)
  }
  throw new Error(`"${text}" never showed:\n${app.captureCharFrame()}`)
}

test("a time is read as a person writes it, and said in words", () => {
  expect(readTime("every 2 hours")).toEqual({ type: "every", every: "2 hours" })
  expect(readTime("2027-01-05T09:00")).toEqual({ type: "at", at: "2027-01-05T09:00" })
  expect(readTime("30 8 * * 1-5")).toEqual({ type: "cron", cron: "30 8 * * 1-5" })
  expect(when({ type: "cron", cron: "0 9 * * 1-5" })).toBe("weekdays at 9:00")
})

test("shows what runs and how it went, and turns one off", async () => {
  await using tmp = await tmpdir()
  const { app, updates } = await renderDialog(tmp.path)
  try {
    await until(app, "Morning check")
    await until(app, "weekdays at 9:00")
    app.mockInput.pressArrow("down")
    app.mockInput.pressEnter()
    await until(app, "Turn off")
    expect(app.captureCharFrame()).toContain("The build broke")
    app.mockInput.pressArrow("down")
    app.mockInput.pressEnter()
    for (let i = 0; i < 100 && updates.length === 0; i++) await Bun.sleep(20)
    expect(updates).toMatchObject([{ method: "POST", path: "/api/experimental/automation/atm_1/pause" }])
  } finally {
    app.renderer.destroy()
  }
})

test("makes one from a sentence and a time, for the open chat", async () => {
  await using tmp = await tmpdir()
  const { app, updates } = await renderDialog(tmp.path, "ses_open")
  try {
    await until(app, "New automation")
    app.mockInput.pressEnter()
    await until(app, "What should it do?")
    await app.mockInput.typeText("Run the tests")
    app.mockInput.pressEnter()
    await until(app, "How often?")
    app.mockInput.pressEnter()
    for (let i = 0; i < 100 && updates.length === 0; i++) await Bun.sleep(20)
    expect(updates).toEqual([
      {
        method: "POST",
        path: "/api/experimental/automation",
        body: {
          sessionID: "ses_open",
          name: "Run the tests",
          trigger: { type: "every", every: "1 hour" },
          action: { type: "prompt", prompt: "Run the tests" },
        },
      },
    ])
  } finally {
    app.renderer.destroy()
  }
})
