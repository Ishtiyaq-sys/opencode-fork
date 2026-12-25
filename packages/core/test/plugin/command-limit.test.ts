import { expect, test } from "bun:test"
import { Config } from "@opencode/core/config"
import { CommandLimitPlugin } from "@opencode/core/plugin/command-limit"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { Session } from "@opencode/core/session"
import { Document, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { Effect, Exit } from "effect"
import { testEffect } from "../lib/effect"
import { makePluginTestLayer } from "./fixture"
import { host } from "./host"

test("a program counts when it is run, not when it is named", () => {
  const count = (command: string) => CommandLimitPlugin.runs(command, "aidetect")
  expect(["aidetect README.md", "cd docs && ~/.local/bin/aidetect a.md", 'X=1 timeout 20 aidetect "text"', "for f in *.md; do aidetect $f; done", "score=$(aidetect a.md)"].map(count)).toEqual([1, 1, 1, 1, 1])
  expect(count("aidetect a.md; aidetect b.md")).toBe(2)
  expect(["which aidetect", "cat ~/.local/bin/aidetect", "echo aidetect", "aidetect-old a.md"].map(count)).toEqual([0, 0, 0, 0])
})

const it = testEffect(makePluginTestLayer())

it.effect("a run past the person's limit is refused until the work ends", () =>
  Effect.gen(function* () {
    const hooks = yield* PluginHooks.Service
    const config = Config.testLayer([new Document({ type: "document", info: new Info({ experimental: new ConfigExperimental.Info({ command_limits: { aidetect: 2 } }) }) })])
    yield* CommandLimitPlugin.Plugin.effect(
      host({
        tool: { hook: ((name: "execute.before", callback: never) => hooks.register("tool", name, callback)) as never } as never,
        session: { hook: ((name: "experimental.idle", callback: never) => hooks.register("session", name, callback)) as never } as never,
      }),
    ).pipe(Effect.provide(config))
    const shell = (command: string, session = "ses_limit") =>
      hooks.trigger("tool", "execute.before", { tool: "shell", codemode: true, sessionID: Session.ID.make(session), agent: "build", messageID: "msg_1", id: "call_1", input: { command } } as never).pipe(Effect.exit)
    expect(Exit.isSuccess(yield* shell("aidetect a.md"))).toBe(true)
    expect(Exit.isSuccess(yield* shell("aidetect b.md; ls"))).toBe(true)
    const third = yield* shell("aidetect c.md")
    expect(JSON.stringify(third)).toContain("The person allows aidetect 2 times")
    expect(Exit.isSuccess(yield* shell("ls"))).toBe(true)
    expect(Exit.isSuccess(yield* shell("aidetect a.md", "ses_other"))).toBe(true)
    yield* hooks.trigger("session", "experimental.idle", { sessionID: Session.ID.make("ses_limit"), background: [] } as never)
    expect(Exit.isSuccess(yield* shell("aidetect a.md"))).toBe(true)
  }),
)
