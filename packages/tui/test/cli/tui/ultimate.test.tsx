/** @jsxImportSource @opentui/solid */
import { describe, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../../src/config"
import { ClientProvider } from "../../../src/context/client"
import { DataProvider } from "../../../src/context/data"
import { Keymap } from "../../../src/context/keymap"
import { LocationProvider } from "../../../src/context/location"
import { RouteProvider } from "../../../src/context/route"
import { ThemeProvider, useThemes } from "../../../src/context/theme"
import "../../../src/plugin/context"
import { buildUltimatePrompt, planSteps, UltimateDialog } from "../../../src/feature-plugins/system/ultimate"
import { UltimatePanel, type UltimatePanelState } from "../../../src/feature-plugins/system/ultimate-panel"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch, json } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

const sampleState = (overrides: Partial<UltimatePanelState> = {}): UltimatePanelState => ({
  task: "File October vendor invoices",
  mode: "agent",
  profile: "workspace",
  watchMode: "windowed",
  workspaceId: "ws_oct",
  steps: [
    { id: "s1", goal: "Scan Downloads folder", expectedResult: "3 PDFs", status: "completed", layer: "L1" },
    { id: "s2", goal: "Verify totals in Calc", expectedResult: "$1,420.00", status: "in_progress", layer: "L2" },
  ],
  actionFeed: [{ at: "12:01:05", tool: "laptop_desktop", summary: "snapshot Calc", ok: true }],
  latestFrame: { path: "evidence/step-2.png", maskedRegions: 1, at: "12:01:05" },
  budget: { stepsUsed: 12, maxSteps: 40, costUsd: 0.42, maxCostUsd: 1.5, elapsedLabel: "3m10s", status: "ok" },
  queue: { pending: 2, running: 1, inQuietHours: false },
  sleepInhibitorActive: true,
  pendingApprovals: 1,
  lastHeartbeatAgeLabel: "150ms",
  heartbeatStale: false,
  telemetry: [
    { taskType: "data-entry-forms", successRate: 0.65, avgSteps: 14.2, avgCostUsd: 0.24 },
    { taskType: "file-organization", successRate: 0.98, avgSteps: 3.1, avgCostUsd: 0.04 },
  ],
  appNotes: [{ app: "libreoffice", key: "export-pdf", value: "headless --convert-to pdf" }],
  ...overrides,
})

describe("Phase 4 — H2: UltimatePanel renders cleanly in narrow and wide terminals", () => {
  test.each([
    ["wide", 110, 36],
    ["narrow", 48, 38],
  ] as const)("renders banner, plan, action feed, budget, queue, inhibitor, frame and approvals at %s size", async (_label, width, height) => {
    await using tmp = await tmpdir()
    const state = path.join(tmp.path, "state")
    await mkdir(state, { recursive: true })
    const transport = createFetch(async () => undefined)
    const api = createApi(transport.fetch)

    function Harness(props: { panelState: UltimatePanelState }) {
      function Body() {
        const theme = useThemes().currentTokens()
        return <UltimatePanel theme={theme} state={props.panelState} width={width} />
      }
      return (
        <TestTuiContexts directory={tmp.path} paths={{ home: tmp.path, state, worktree: tmp.path }}>
          <ConfigProvider config={createTuiResolvedConfig()}>
            <RouteProvider initialRoute={{ type: "home" }}>
              <ClientProvider api={api}>
                <DataProvider directory={tmp.path}>
                  <LocationProvider>
                    <Keymap.Provider>
                      <ThemeProvider mode="dark" source={emptyThemeSource}>
                        <Body />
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

    const app = await testRender(() => <Harness panelState={sampleState()} />, { width, height, kittyKeyboard: true })
    try {
      await app.renderOnce()
      const frame = app.captureCharFrame()
      expect(frame).toContain("AGENT IN CONTROL")
      expect(frame).toContain("Plan")
      expect(frame).toContain("Action feed")
      expect(frame).toContain("Budget")
      expect(frame).toContain("12/40")
      expect(frame).toContain("sleep inhibitor")
      expect(frame).toContain("1 approval")
      expect(frame).toContain("Local Telemetry")
      expect(frame).toContain("data-entry-forms")
      expect(frame).toContain("App Notes")
      expect(frame).toContain("libreoffice")
    } finally {
      app.renderer.destroy()
    }
  })

  test("switches banner cleanly on human takeover and budget hard stop", async () => {
    await using tmp = await tmpdir()
    const state = path.join(tmp.path, "state")
    await mkdir(state, { recursive: true })
    const api = createApi(createFetch(async () => undefined).fetch)

    const takeoverState = sampleState({
      mode: "human_takeover",
      budget: { stepsUsed: 40, maxSteps: 40, costUsd: 1.5, maxCostUsd: 1.5, elapsedLabel: "9m00s", status: "stopped", exceededLimit: "steps" },
    })

    function Harness() {
      function Body() {
        const theme = useThemes().currentTokens()
        return <UltimatePanel theme={theme} state={takeoverState} width={100} />
      }
      return (
        <TestTuiContexts directory={tmp.path} paths={{ home: tmp.path, state, worktree: tmp.path }}>
          <ConfigProvider config={createTuiResolvedConfig()}>
            <RouteProvider initialRoute={{ type: "home" }}>
              <ClientProvider api={api}>
                <DataProvider directory={tmp.path}>
                  <LocationProvider>
                    <Keymap.Provider>
                      <ThemeProvider mode="dark" source={emptyThemeSource}>
                        <Body />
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

    const app = await testRender(() => <Harness />, { width: 100, height: 26, kittyKeyboard: true })
    try {
      await app.renderOnce()
      const frame = app.captureCharFrame()
      expect(frame).toContain("YOU ARE IN CONTROL")
      expect(frame).toContain("STOPPED: steps")
    } finally {
      app.renderer.destroy()
    }
  })
})

describe("Phase 4 — H1: /ultimate dialog gates on flag, runs doctor & opens control panel", () => {
  async function renderUltimate(root: string, laptopConfig: boolean) {
    const state = path.join(root, "state")
    await mkdir(state, { recursive: true })
    const prompts: Array<{ path: string; body: unknown }> = []
    const switches: unknown[] = []
    const openedPanels: string[] = []
    const transport = createFetch(async (url, request) => {
      if (url.pathname === "/api/config") {
        return json([{ type: "document", source: "global", info: { experimental: { laptop: laptopConfig } } }])
      }
      if (url.pathname.endsWith("/agent") && request.method === "POST") {
        switches.push(await request.json())
        return new Response(null, { status: 204 })
      }
      if (url.pathname.includes("/prompt") && request.method === "POST") {
        prompts.push({ path: url.pathname, body: await request.json() })
        return new Response(null, { status: 204 })
      }
    })
    const api = createApi(transport.fetch)
    const [memStore, setMemStore] = createStore<{ state: UltimatePanelState }>({ state: sampleState({ mode: "stopped" }) })

    function Harness() {
      function Content() {
        onCleanup(Keymap.use().mode.push("modal"))
        const theme = useThemes().currentTokens()
        const context = {
          client: api,
          data: { location: { default: () => ({ directory: root }) }, on: () => () => {} },
          storage: {
            memory: () => [
              memStore,
              (mutate: (draft: { state: UltimatePanelState }) => void) => setMemStore((prev) => {
                const draft = { state: { ...prev.state } }
                mutate(draft)
                return draft
              }),
            ],
          },
          get theme() {
            return theme
          },
          ui: {
            router: { current: () => ({ type: "session" as const, sessionID: "ses_ult_1" }) },
            panel: {
              open: (name: string) => {
                openedPanels.push(name)
                return true
              },
              close: () => {},
              current: () => undefined,
            },
            toast: { show: (_toast: ToastOptions) => {} },
            format: { path: (value: string) => value },
          },
        } as unknown as Context
        return <UltimateDialog context={context} />
      }
      return (
        <TestTuiContexts directory={root} paths={{ home: root, state, worktree: root }}>
          <ConfigProvider config={createTuiResolvedConfig()}>
            <RouteProvider initialRoute={{ type: "session", sessionID: "ses_ult_1" }}>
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
    return { app, prompts, switches, openedPanels }
  }

  test("gates cleanly when experimental.laptop is disabled", async () => {
    await using tmp = await tmpdir()
    const fixture = await renderUltimate(tmp.path, false)
    try {
      await fixture.app.waitForFrame((frame) => frame.includes("Ultimate / Laptop Mode (disabled)"))
      expect(fixture.app.captureCharFrame()).toContain("Enable experimental.laptop")
    } finally {
      fixture.app.renderer.destroy()
    }
  })

  test("launches workspace profile into laptop agent (running doctor first) and opens the control panel", async () => {
    await using tmp = await tmpdir()
    const fixture = await renderUltimate(tmp.path, true)
    try {
      await fixture.app.waitForFrame((frame) => frame.includes("Start · workspace profile (hidden desktop)"))
      fixture.app.mockInput.pressEnter()
      await fixture.app.waitFor(() => fixture.prompts.length === 1)
      expect(fixture.openedPanels).toEqual(["ultimate"])
      // The session itself switches to the laptop agent, which alone has the laptop tools.
      expect(fixture.switches).toEqual([{ agent: "laptop" }])
      const sent = fixture.prompts[0]!.body as { text: string }
      expect(sent.text).toContain("laptop_doctor")
      expect(sent.text).toContain('access profile "workspace"')
    } finally {
      fixture.app.renderer.destroy()
    }
  })
})

describe("Ultimate live feed", () => {
  test("reads the steps of a formatted plan into panel steps", () => {
    const text = [
      "Plan pln_1: check things (1/3 completed)",
      "[x] s1: open dialog | expect: dialog visible (attempts 1/3, L2) -> ok",
      "[>] s2: click OK | expect: dialog closed (attempts 0/3)",
      "[ ] s3: stop | expect: nothing left (attempts 0/3)",
    ].join("\n")
    expect(planSteps(text).map((step) => [step.id, step.status, step.expectedResult])).toEqual([
      ["s1", "completed", "dialog visible"],
      ["s2", "in_progress", "dialog closed"],
      ["s3", "pending", "nothing left"],
    ])
    expect(planSteps("none running")).toEqual([])
  })

  test("live mode asks for the real desktop, not a workspace", () => {
    const text = buildUltimatePrompt({ profile: "workspace", watchMode: "hidden", live: true })
    expect(text).toContain("REAL desktop")
    expect(text).not.toContain("laptop_virtual action=\"start\"")
  })
})

