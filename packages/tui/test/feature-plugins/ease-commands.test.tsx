/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import type { JSX } from "solid-js"
import AddModelPlugin, { configuredEndpoints, endpointPatch } from "../../src/feature-plugins/system/add-model"
import ConnectPlugin from "../../src/feature-plugins/system/connect"
import HarnessMenuPlugin, { HARNESS_SCREENS } from "../../src/feature-plugins/system/harness-menu"
import { configName } from "../../src/feature-plugins/system/config-write"

type Command = { id: string; slash?: { name: string; aliases?: string[] } }

async function commandsOf(plugins: Array<{ setup?: (context: Context) => unknown }>) {
  const layers: Array<() => { commands: Command[] }> = []
  const slots: Array<() => JSX.Element> = []
  const context = {
    keymap: { layer: (factory: () => { commands: Command[] }) => layers.push(factory) },
    ui: { slot: (slot: { render: () => JSX.Element }) => slots.push(slot.render) },
  } as unknown as Context
  for (const plugin of plugins) await plugin.setup?.(context)
  const app = await testRender(() => <box>{slots.map((render) => render())}</box>, { width: 20, height: 4 })
  app.renderer.destroy()
  return layers.flatMap((factory) => factory().commands)
}

test("app connect no longer takes /connect from provider sign-in", async () => {
  const commands = await commandsOf([ConnectPlugin, AddModelPlugin, HarnessMenuPlugin])
  const slashes = commands.flatMap((command) => [command.slash?.name, ...(command.slash?.aliases ?? [])])
  expect(slashes).not.toContain("connect")
  expect(commands.find((command) => command.slash?.name === "apps")?.id).toBe("app.connect")
  expect(commands.find((command) => command.slash?.name === "add-model")?.id).toBe("model.add")
  expect(commands.find((command) => command.slash?.name === "harness")?.id).toBe("harness.menu")
})

test("the harness menu lists each screen once", () => {
  const ids = HARNESS_SCREENS.map((screen) => screen.command)
  expect(new Set(ids).size).toBe(ids.length)
})

test("add-model writes an OpenAI-compatible endpoint without its key and reads endpoints back across documents", () => {
  const patch = endpointPatch({ id: configName("My Router!"), name: "My Router!", baseURL: "http://127.0.0.1:20128/v1", models: ["a", "b"] })
  expect(patch).toEqual({
    providers: {
      "my-router": {
        name: "My Router!",
        package: "aisdk:@ai-sdk/openai-compatible",
        settings: { baseURL: "http://127.0.0.1:20128/v1" },
        models: { a: {}, b: {} },
      },
    },
  })
  const entries = [
    { type: "document", info: { providers: { "my-router": { name: "My Router", settings: { baseURL: "http://x/v1" }, models: { a: {} } } } } },
    { type: "document", info: { providers: { "my-router": { models: { b: {} } } } } },
  ] as unknown as Parameters<typeof configuredEndpoints>[0]
  expect(configuredEndpoints(entries)).toEqual([{ id: "my-router", name: "My Router", baseURL: "http://x/v1", models: ["a", "b"] }])
})
