import { describe, expect } from "bun:test"
import { SystemPart } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { Plugin } from "@opencode/core/plugin"
import { CodeCommentsPlugin } from "@opencode/core/plugin/code-comments"
import { WorkHabitsPlugin } from "@opencode/core/plugin/work-habits"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { Model } from "@opencode/schema/model"
import { Effect } from "effect"
import { testEffect } from "../lib/effect"
import { makePluginTestLayer } from "./fixture"

const it = testEffect(makePluginTestLayer())

describe("code comments rule", () => {
  it.effect("reaches every agent that may edit, whatever the model or its own prompt, and no read-only one", () =>
    Effect.gen(function* () {
      const hooks = yield* PluginHooks.Service
      yield* CodeCommentsPlugin.Plugin.effect(yield* PluginHost.make(yield* Plugin.Service, "test"))
      const custom = Agent.ID.make("custom")
      const reader = Agent.ID.make("reader")
      yield* (yield* Agent.Service).transform((editor) => {
        editor.update(custom, (agent) => {
          agent.system = "You are a porter."
          agent.permissions.push({ action: "*", resource: "*", effect: "allow" })
        })
        editor.update(reader, (agent) => void agent.permissions.push({ action: "*", resource: "*", effect: "deny" }))
      })
      const system = (agent: Agent.ID, model: string) =>
        Effect.gen(function* () {
          const event = {
            sessionID: Session.ID.make("ses_comments"),
            agent,
            model: Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make(model) }),
            system: [SystemPart.make("base")],
            messages: [],
            tools: { edit: { description: "", input: {} } } as never,
            options: {},
          }
          yield* hooks.trigger("session", "context", event)
          return event.system.map((part) => part.text)
        })
      for (const model of ["gpt-6.2", "claude-opus-5-6", "gemini-3.8-flash-low"]) expect(yield* system(custom, model)).toEqual(["base", CodeCommentsPlugin.RULE])
      expect(yield* system(reader, "gpt-6.2")).toEqual(["base"])
    }),
  )

  it.effect("the working rule reaches an agent that has tools, and not a call without any", () =>
    Effect.gen(function* () {
      const hooks = yield* PluginHooks.Service
      yield* WorkHabitsPlugin.Plugin.effect(yield* PluginHost.make(yield* Plugin.Service, "test"))
      const system = (tools: Record<string, unknown>) =>
        Effect.gen(function* () {
          const event = {
            sessionID: Session.ID.make("ses_habits"),
            agent: Agent.ID.make("build"),
            model: Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("any") }),
            system: [SystemPart.make("base")],
            messages: [],
            tools: tools as never,
            options: {},
          }
          yield* hooks.trigger("session", "context", event)
          return event.system.map((part) => part.text)
        })
      expect(yield* system({ read: { description: "", input: {} } })).toEqual(["base", WorkHabitsPlugin.RULE])
      expect(yield* system({})).toEqual(["base"])
    }),
  )
})
