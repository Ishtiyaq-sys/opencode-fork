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
import { GUIDE_TOPICS, HowDialog, answerHow } from "../../../src/feature-plugins/system/how"
import { extractSettingsSnapshot } from "../../../src/feature-plugins/system/settings"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch, json } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

test("answerHow matches guide topics and includes current config context", () => {
  const safety = answerHow("how do I enable device rules and mcp pin?", {
    shell: "/bin/zsh",
    experimental: { mission_state: false, mcp_pin: true, skill_pin: false, admission: false },
    mcpNames: ["homeassistant"],
    permissionCount: 2,
  })
  expect(safety.topic.id).toBe("safety")
  expect(safety.topic.commandLabel).toBe("/safety")
  expect(safety.configLines.join("\n")).toContain("mcp_pin")
  expect(safety.configLines.join("\n")).toContain("homeassistant")

  const recipe = answerHow("save a repeatable command recipe")
  expect(recipe.topic.id).toBe("recipe")
  expect(recipe.topic.commandLabel).toBe("/recipe")

  expect(answerHow("How to connect to app").topic.id).toBe("connect")
})

test("the settings snapshot names MCP servers from mcp.servers", () => {
  const snapshot = extractSettingsSnapshot([
    { type: "document", info: { mcp: { servers: { github: { type: "remote", url: "https://example.com" } } } } },
  ] as Parameters<typeof extractSettingsSnapshot>[0])
  expect(snapshot.mcpNames).toEqual(["github"])
})

test("HowDialog renders the matched guide answer, current config, and runs the matching command", async () => {
  await using tmp = await tmpdir()
  const state = path.join(tmp.path, "state")
  await mkdir(state, { recursive: true })
  const invoked: { commandId: string; label: string }[] = []
  const transport = createFetch(async (url) => {
    if (url.pathname === "/api/config") {
      return json([
        {
          type: "document",
          source: "global",
          info: {
            shell: "/bin/bash",
            experimental: { mcp_pin: true },
            mcp: { activepieces: { type: "remote", url: "https://ap.local/mcp" } },
          },
        },
      ])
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
      return (
        <HowDialog
          context={context}
          initialQuestion="how do I inspect safety flags?"
          onRunCommand={(commandId, label) => invoked.push({ commandId, label })}
        />
      )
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
        frame.includes("Safety switches & device rules (/safety)") &&
        frame.includes("Safety flags on: mcp_pin") &&
        frame.includes("Run /safety [r]"),
    )
    app.mockInput.pressEnter()
    await app.waitFor(() => invoked.length === 1)
    expect(invoked).toEqual([{ commandId: "safety.switches", label: "/safety" }])
  } finally {
    app.renderer.destroy()
  }
})

test("answers questions about the harness's own pages with commands that exist", async () => {
  const ask = (question: string) => answerHow(question).topic.commandLabel
  expect(ask("how do I roll back an evolve release")).toBe("/evolve")
  expect(ask("OpenCode crashed, how do I resume")).toBe("/recovery")
  expect(ask("make a backup of my data")).toBe("/backup")
  expect(ask("pin quality mode")).toBe("/exec-mode")
  expect(ask("where are the documents the agents produced")).toBe("/artifacts")
  const source = (
    await Promise.all([...new Bun.Glob("**/*.tsx").scanSync({ cwd: `${import.meta.dir}/../../../src`, absolute: true })].map((file) => Bun.file(file).text()))
  ).join("\n")
  expect(GUIDE_TOPICS.filter((topic) => topic.commandLabel && !new RegExp(`(slash: |name: )"${topic.commandLabel.slice(1)}"`).test(source)).map((topic) => topic.commandLabel)).toEqual([])
})
