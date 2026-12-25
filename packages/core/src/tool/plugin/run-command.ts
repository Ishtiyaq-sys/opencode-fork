export * as RunCommandTool from "./run-command.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Orchestration } from "@opencode/schema/orchestration"
import { Effect, Schema } from "effect"
import { Command } from "../../command.js"
import { Permission } from "../../permission.js"
import { Session } from "../../session.js"
import { toolFailure } from "../runtime.js"

export const name = "run_command"
/** Commands that decide something only the person may decide, or that would start themselves over. */
const PERSONAL = /^(?:evolve|goal|admit|safety|stop|forget|rollback|connect|login|logout|share|undo|redo|clear|compact)\b/i

export const offered = (commands: ReadonlyArray<Pick<Command.Info, "name" | "description">>) => commands.filter((item) => !PERSONAL.test(item.name))

export const Plugin = {
  id: "opencode.tool.run-command",
  effect: Effect.fn("RunCommandTool.Plugin")(function* (ctx: Context) {
    const commands = yield* Command.Service
    const sessions = yield* Session.Service
    const permission = yield* Permission.Service
    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          description:
            "Start one of the person's slash commands when the task needs what it does, without waiting to be told. Call it without a command to list them with what each is for. Its instructions arrive as the next message of this conversation.",
          input: Schema.Struct({
            command: Schema.optionalKey(Schema.String).annotate({ description: "The name, without the slash. Omit to list." }),
            arguments: Schema.optionalKey(Schema.String).annotate({ description: "What to pass to it, as the person would type it." }),
          }),
          output: Schema.String,
          options: { codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              const available = offered(yield* commands.list())
              const wanted = input.command?.replace(/^\//, "").trim()
              const found = available.find((item) => item.name === wanted)
              if (!found) {
                const list = available.map((item) => `/${item.name}: ${item.description ?? "no description"}`).join("\n") || "There are none."
                if (!wanted) return { output: list }
                return yield* new ToolFailure({ message: `There is no command /${wanted} an agent may start.\n${list}` })
              }
              if (Orchestration.isNodeSession(context.sessionID)) return yield* new ToolFailure({ message: "A worker follows its contract; commands belong to the main chat." })
              yield* permission.assert({ action: name, resources: [found.name], save: [found.name], ...Permission.invocation(context) })
              yield* sessions.command({ sessionID: context.sessionID, command: found.name, text: input.arguments ?? "" })
              return { output: `Started /${found.name}. Follow what it says next.` }
            }).pipe(Effect.mapError(toolFailure("Unable to start the command"))),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
