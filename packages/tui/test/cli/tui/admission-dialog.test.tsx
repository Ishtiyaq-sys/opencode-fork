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
import { AdmissionDialog } from "../../../src/feature-plugins/system/admission"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch, json } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

const location = { directory: "/tmp/opencode", project: { id: "proj_test", directory: "/tmp/opencode", canonical: "/tmp/opencode" } }

async function renderAdmission(root: string, installed: { mcp: string[]; skill: string[]; plugin: string[] }) {
  const state = path.join(root, "state")
  await mkdir(state, { recursive: true })
  const manifest = { hash: "a".repeat(64), mcp: ["git"], skill: [] as string[], plugin: [] as string[] }
  const admits: unknown[] = []
  const transport = createFetch(async (url, request) => {
    if (url.pathname === "/api/experimental/admission" && request.method === "GET") return json(manifest)
    if (url.pathname === "/api/experimental/admission" && request.method === "POST") {
      const body = (await request.json()) as { kind: "mcp" | "skill" | "plugin"; name: string }
      admits.push(body)
      manifest[body.kind].push(body.name)
      return json({ before: "a".repeat(64), after: "b".repeat(64), admitted: true })
    }
    if (url.pathname === "/api/mcp")
      return json({ location, data: installed.mcp.map((name) => ({ name, status: { status: "connected" } })) })
    if (url.pathname === "/api/skill")
      return json({ location, data: installed.skill.map((id) => ({ id, name: id, path: "/x", content: "" })) })
    if (url.pathname === "/api/plugin")
      return json({ location, data: installed.plugin.map((id) => ({ id, source: { type: "builtin" }, features: {}, state: {} })) })
  })
  const api = createApi(transport.fetch)

  function Harness() {
    function Content() {
      onCleanup(Keymap.use().mode.push("modal"))
      const theme = useThemes().currentTokens()
      const context = {
        client: api,
        location: { directory: root },
        data: { location: { default: () => ({ directory: root }) }, on: () => () => {} },
        get theme() {
          return theme
        },
        ui: { toast: { show: (_toast: ToastOptions) => {} }, format: { path: (value: string) => value } },
      } as unknown as Context
      return <AdmissionDialog context={context} />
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
  return { app, admits }
}

test("lists only what the manifest does not have, across servers, skills and plugins", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderAdmission(tmp.path, { mcp: ["git", "blender"], skill: ["skl_review"], plugin: ["acme"] })
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("mcp: blender"))
    const frame = fixture.app.captureCharFrame()
    expect(frame).toContain("skill: skl_review")
    expect(frame).toContain("plugin: acme")
    expect(frame).not.toContain("mcp: git")
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("a stray Enter on the card admits nothing, because Cancel comes first", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderAdmission(tmp.path, { mcp: ["git", "blender"], skill: [], plugin: [] })
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("mcp: blender"))
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitForFrame((frame) => frame.includes("Admit mcp blender?"))
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitForFrame((frame) => frame.includes("mcp: blender") && !frame.includes("Admit mcp blender?"))
    expect(fixture.admits).toEqual([])
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("choosing Admit posts the kind and name once and drops it from the list", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderAdmission(tmp.path, { mcp: ["git", "blender"], skill: [], plugin: [] })
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("mcp: blender"))
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitForFrame((frame) => frame.includes("Admit mcp blender?"))
    fixture.app.mockInput.pressArrow("down")
    fixture.app.mockInput.pressEnter()
    await fixture.app.waitFor(() => fixture.admits.length === 1)
    expect(fixture.admits).toEqual([{ kind: "mcp", name: "blender" }])
    await fixture.app.waitForFrame((frame) => frame.includes("Everything installed is admitted"))
  } finally {
    fixture.app.renderer.destroy()
  }
})

test("says so when nothing is left to admit", async () => {
  await using tmp = await tmpdir()
  const fixture = await renderAdmission(tmp.path, { mcp: ["git"], skill: [], plugin: [] })
  try {
    await fixture.app.waitForFrame((frame) => frame.includes("Everything installed is admitted"))
  } finally {
    fixture.app.renderer.destroy()
  }
})
