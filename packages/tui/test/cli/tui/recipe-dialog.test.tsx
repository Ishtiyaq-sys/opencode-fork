/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { onCleanup } from "solid-js"
import { Recipe } from "@opencode/core/recipe"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../../src/config"
import { Keymap } from "../../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../../src/context/theme"
import "../../../src/plugin/context"
import { ClientProvider } from "../../../src/context/client"
import { DataProvider } from "../../../src/context/data"
import { LocationProvider } from "../../../src/context/location"
import { RouteProvider } from "../../../src/context/route"
import { RecipeDialog, extractWorkflow, parseRecipeCommand } from "../../../src/feature-plugins/system/recipe"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { createApi, createFetch } from "../../fixture/tui-client"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

test("parseRecipeCommand handles list, save, run, and shorthand recipe names", () => {
  expect(parseRecipeCommand("")).toEqual({ subcommand: "list", args: [] })
  expect(parseRecipeCommand("list")).toEqual({ subcommand: "list", args: [] })
  expect(parseRecipeCommand("save deploy-api")).toEqual({ subcommand: "save", name: "deploy-api", args: [] })
  expect(parseRecipeCommand("run deploy-api prod fast")).toEqual({
    subcommand: "run",
    name: "deploy-api",
    args: ["prod", "fast"],
  })
  expect(parseRecipeCommand("deploy-api prod")).toEqual({
    subcommand: "run",
    name: "deploy-api",
    args: ["prod"],
  })
})

test("lists saved recipes and expands arguments when running a recipe", async () => {
  await using tmp = await tmpdir()
  const state = path.join(tmp.path, "state")
  await mkdir(state, { recursive: true })
  await Recipe.saveRecipe(tmp.path, {
    name: "smoke-check",
    description: "Run smoke checks on $1",
    params: [{ name: "target" }],
    steps: ["Run smoke suite against $1"],
  })

  const ran: { name: string; text: string }[] = []
  const transport = createFetch(async () => undefined)
  const api = createApi(transport.fetch)

  function Harness() {
    function Content() {
      onCleanup(Keymap.use().mode.push("modal"))
      const theme = useThemes().currentTokens()
      const context = {
        client: api,
        data: {
          location: { default: () => ({ directory: tmp.path }) },
          session: { message: { list: () => [] }, part: { list: () => [] } },
          on: () => () => {},
        },
        get theme() {
          return theme
        },
        ui: {
          router: { current: () => ({ type: "session", sessionID: "ses_1" }) },
          toast: { show: (_toast: ToastOptions) => {} },
          format: { path: (value: string) => value },
        },
      } as unknown as Context
      return (
        <RecipeDialog
          context={context}
          onRun={(recipe, text) => {
            ran.push({ name: recipe.name, text })
          }}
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

  const app = await testRender(() => <Harness />, { width: 90, height: 22, kittyKeyboard: true })
  app.renderer.start()
  try {
    await app.waitForFrame((frame) => frame.includes("/smoke-check"))
    await app.mockInput.typeText("smoke-check")
    await app.waitForFrame((frame) => frame.includes("/smoke-check"))
    app.mockInput.pressEnter()
    await app.waitForFrame((frame) => frame.includes("Run /smoke-check"))
    await app.mockInput.typeText("staging")
    app.mockInput.pressEnter()
    await app.waitFor(() => ran.length === 1)
    expect(ran[0]!.name).toBe("smoke-check")
    expect(ran[0]!.text).toContain("Run smoke suite against staging")
  } finally {
    app.renderer.destroy()
  }
})

test("only the runs a verifier passed can be saved as a workflow", () => {
  const run = (mission: string, outcome: string) => ({ type: "tool", name: "orchestration_run", state: { status: "completed", input: { mission, writeScope: [] }, metadata: { outcome } } })
  const context = (content: object[], type = "session") =>
    ({
      ui: { router: { current: () => ({ type, sessionID: "ses_1" }) } },
      data: { session: { message: { list: () => [{ type: "user", text: "build it" }, { type: "assistant", content }] } } },
    }) as unknown as Context
  expect(extractWorkflow(context([run("the page", "passed"), run("the broken one", "failed")])).join()).toContain("the page")
  expect(extractWorkflow(context([run("the page", "passed"), run("the broken one", "failed")])).join()).not.toContain("the broken one")
  expect(extractWorkflow(context([run("the broken one", "failed")]))).toEqual([])
  expect(extractWorkflow(context([run("the page", "passed")], "home"))).toEqual([])
})
