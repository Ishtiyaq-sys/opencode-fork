/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { onCleanup } from "solid-js"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../../src/config"
import { ClientProvider } from "../../../src/context/client"
import { DataProvider } from "../../../src/context/data"
import { Keymap } from "../../../src/context/keymap"
import { LocationProvider } from "../../../src/context/location"
import { RouteProvider } from "../../../src/context/route"
import { ThemeProvider, useThemes } from "../../../src/context/theme"
import "../../../src/plugin/context"
import { ConnectDialog, rankConnectCandidates } from "../../../src/feature-plugins/system/connect"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch, json } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

test("rankConnectCandidates prefers Activepieces, then official MCP registry, then stars, filtering non-MCP", () => {
  const ranked = rankConnectCandidates([
    { kind: "skill", name: "gmail-skill", source: "github", archived: false, stars: 999, description: "skill" },
    { kind: "mcp", name: "community-gmail", source: "github", archived: false, stars: 400, description: "Gmail MCP" },
    { kind: "mcp", name: "official-gmail", source: "mcp-registry", archived: false, stars: 10, description: "Official" },
    { kind: "mcp", name: "activepieces-mcp", source: "mcp-registry", archived: false, stars: 5, description: "Activepieces" },
  ])
  expect(ranked.map((item) => item.name)).toEqual(["activepieces-mcp", "official-gmail", "community-gmail"])
})

test("ConnectDialog surfaces existing servers for sign-in and ranked official/Activepieces MCP connectors", async () => {
  await using tmp = await tmpdir()
  const state = path.join(tmp.path, "state")
  await mkdir(state, { recursive: true })
  const transport = createFetch(async (url) => {
    if (url.pathname === "/api/experimental/find") {
      return json({
        query: "linear",
        candidates: [
          {
            kind: "mcp",
            name: "linear-official",
            description: "Official Linear MCP server",
            source: "mcp-registry",
            sourceUrl: "https://registry.modelcontextprotocol.io/linear",
            archived: false,
            stars: 120,
          },
        ],
        outcomes: [{ source: "mcp-registry", ok: true, cached: false, rateLimited: false, count: 1 }],
      })
    }
    if (url.pathname === "/api/mcp") {
      return json({
        data: [{ name: "linear-work", status: { status: "needs_auth", error: "sign in" } }],
      })
    }
  })
  const api = createApi(transport.fetch)

  function Harness() {
    function Content() {
      onCleanup(Keymap.use().mode.push("modal"))
      const theme = useThemes().currentTokens()
      const context = {
        client: api,
        data: { location: { default: () => ({ directory: tmp.path }) }, on: () => () => {} },
        get theme() {
          return theme
        },
        ui: { toast: { show: (_toast: ToastOptions) => {} }, format: { path: (value: string) => value } },
      } as unknown as Context
      return <ConnectDialog context={context} app="linear" />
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

  const app = await testRender(() => <Harness />, { width: 100, height: 22, kittyKeyboard: true })
  app.renderer.start()
  try {
    await app.waitForFrame(
      (frame) =>
        frame.includes('Connect "linear"') &&
        frame.includes("Sign in / manage: linear-work") &&
        frame.includes("linear-official"),
    )
  } finally {
    app.renderer.destroy()
  }
})
