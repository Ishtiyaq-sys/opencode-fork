export * as SkillPoolTool from "./skill-pool.js"

import path from "path"
import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { Permission } from "../../permission.js"
import { SkillPool } from "../../skill-pool/pool.js"

export const name = "skill_pool"

const State = Schema.Literals(["active", "library", "disabled", "draft"])

export const Input = Schema.Struct({
  action: Schema.Literals(["import", "list", "duplicates", "diff", "choose", "state", "results"]).annotate({
    description:
      "import: copy every skill folder under `path` into the pool in `state` (default library). list: every version, optionally for one state. duplicates: names with several versions. diff: what differs between versions `from` and `to` of `name`. choose: make `hash` the version of `name` that loads. state: set `hash` of `name` to active, library or disabled. results: how each version fared.",
  }),
  path: Schema.optional(Schema.String).annotate({ description: "import: the folder to import from." }),
  name: Schema.optional(Schema.String).annotate({ description: "diff, choose, state: the skill id." }),
  hash: Schema.optional(Schema.String).annotate({ description: "choose, state: the version." }),
  from: Schema.optional(Schema.String).annotate({ description: "diff: the first version's hash." }),
  to: Schema.optional(Schema.String).annotate({ description: "diff: the second version's hash." }),
  state: Schema.optional(State).annotate({ description: "import, list, state: the state." }),
})

const DESCRIPTION =
  "Manage the skill pool: one read-only copy of every skill version, named by content hash. Importing, choosing a version and changing a state change what loads, so each asks the person first. Nothing is ever deleted."

export const Plugin = {
  id: "opencode.tool.skill-pool",
  effect: Effect.fn("SkillPoolTool.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    const pool = yield* SkillPool.Service

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name,
          options: { codemode: true },
          description: DESCRIPTION,
          input: Input,
          output: Schema.String,
          execute: (input, context) =>
            Effect.gen(function* () {
              const ask = (resource: string) =>
                permission.assert({ action: name, resources: [resource], ...Permission.invocation(context) })
              const need = <T>(value: T | undefined, field: string) =>
                value === undefined ? Effect.fail(new Error(`${input.action} needs ${field}`)) : Effect.succeed(value)
              const output = (value: unknown) => ({ output: JSON.stringify(value, null, 2) })

              switch (input.action) {
                case "import": {
                  const source = path.resolve(yield* need(input.path, "path"))
                  yield* ask(`import ${source}`)
                  const added = yield* pool.importSource(source, input.state ?? "library")
                  return output({ imported: added.length, skills: added.map((row) => ({ name: row.name, hash: row.hash, state: row.state })) })
                }
                case "list":
                  return output(yield* pool.list(input.state))
                case "duplicates":
                  return output(yield* pool.duplicates())
                case "diff":
                  return output(yield* pool.diff(yield* need(input.name, "name"), yield* need(input.from, "from"), yield* need(input.to, "to")))
                case "choose": {
                  const skill = yield* need(input.name, "name")
                  const hash = yield* need(input.hash, "hash")
                  yield* ask(`choose ${skill}@${hash}`)
                  return output({ chosen: yield* pool.choose(skill, hash) })
                }
                case "state": {
                  const skill = yield* need(input.name, "name")
                  const hash = yield* need(input.hash, "hash")
                  const state = yield* need(input.state, "state")
                  yield* ask(`${state} ${skill}@${hash}`)
                  return output({ changed: yield* pool.setState(skill, hash, state) })
                }
                case "results":
                  return output(yield* pool.results())
              }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: `skill_pool: ${error.message}`, error }))),
        })
      })
      .pipe(Effect.orDie)
  }),
}
