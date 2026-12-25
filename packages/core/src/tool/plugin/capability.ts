export * as CapabilityTools from "./capability.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Schema } from "effect"
import { Config } from "../../config.js"
import { ConfigEntryObserver } from "../../config/plugin/entry-observer.js"
import { Flag } from "../../flag.js"
import { CapabilityRegistry } from "../../orchestration/capability-registry.js"
import { CapabilityRuntime } from "../../orchestration/capability-runtime.js"
import { Permission } from "../../permission.js"
import { Tool } from "../../tool.js"
import { definition } from "../runtime.js"
import { Hash } from "@opencode/util/hash"

/**
 * Model-facing view of the capability registry (`2.7`): search (compact lines), inspect (one full manifest) and
 * provision (a trusted recipe, only after the person approves the exact pinned source). None of them grants a permission;
 * an Off capability is shown as off and cannot be provisioned.
 */

const SearchInput = Schema.Struct({
  query: Schema.String.annotate({ description: "Words for what you need, e.g. \"render openscad\", \"pdf\", \"transcribe audio\". Empty lists everything." }),
})
const InspectInput = Schema.Struct({ id: Schema.String.annotate({ description: "A capability id from capability_search, e.g. openscad, mcp:github, skill:xlsx." }) })
const ProvisionInput = Schema.Struct({ id: Schema.String.annotate({ description: "A runtime capability id whose search line says installable." }) })

export const Plugin = {
  id: "opencode.tool.capability",
  effect: Effect.fn("CapabilityTools.Plugin")(function* (ctx: Context) {
    const config = yield* Config.Service
    const flags = yield* Flag.Service
    const permission = yield* Permission.Service
    const registry = yield* Effect.serviceOption(CapabilityRegistry.Service)
    const tools = yield* Effect.serviceOption(Tool.Service)
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, ctx.tool.reload())
    if (Option.isNone(registry)) return
    const caps = registry.value

    const native = () =>
      Option.isSome(tools)
        ? tools.value.list().pipe(Effect.map((list) => list.map((t) => ({ name: t.id, description: t.description, permission: t.options?.permission, namespace: t.options?.namespace, owner: CapabilityRegistry.ownerOf(t) }))))
        : Effect.succeed([])
    const all = () => native().pipe(Effect.flatMap((list) => caps.list(list)))

    yield* ctx.tool
      .transform((editor) => {
        if (!flags.resolve(loaded.entries).executive_kernel.enabled) return
        editor.add({
          name: "capability_search",
          description:
            "Find what the harness can do: runtimes (ffmpeg, whisper, OpenCascade, OpenSCAD, typst, LibreOffice…), tools, MCP servers, skills and packs, one line each with off/usable/unusable and why. Use it when the task needs something you do not see, then capability_inspect for details.",
          input: SearchInput,
          output: Schema.Json,
          options: { codemode: { idempotent: true } },
          execute: (input) =>
            all().pipe(
              Effect.map((list) => {
                const lines = CapabilityRegistry.search(list, input.query)
                return { output: lines as unknown as Schema.Json, content: lines.length ? lines.join("\n") : `No capability matches "${input.query}".` }
              }),
            ),
        })
        editor.add({
          name: "capability_inspect",
          description: "The full manifest of one capability: operations, tools, dependencies, runtime needs, permissions, scopes, health, verification, alternatives and provisioning.",
          input: InspectInput,
          output: Schema.Json,
          options: { codemode: { idempotent: true } },
          execute: (input) =>
            all().pipe(
              Effect.flatMap((list) =>
                Effect.gen(function* () {
                  const e = list.find((x) => x.manifest.id === input.id.trim())
                  if (!e) return yield* new ToolFailure({ message: `No capability ${input.id}; use capability_search` })
                  // Schemas are shown only here, for one usable capability at a time, exactly as the tool registry sends them.
                  const registered = e.usable && Option.isSome(tools) ? yield* tools.value.list() : []
                  const off = CapabilityRegistry.hiddenTools({ [e.manifest.id]: "off" }, registered.map((t) => ({ id: t.id, namespace: t.options?.namespace, owner: CapabilityRegistry.ownerOf(t) })))
                  const standing = (yield* caps.ladders(native())).ladders.find((ladder) => ladder.primary === e.manifest.id)
                  const lines = [
                    ...CapabilityRegistry.inspect(e),
                    ...(!e.usable && standing ? [standing.use ? `standing in now: ${standing.use}` : `no safe fallback: ${standing.passed.join("; ") || "none is listed"}`] : []),
                    ...registered.filter((t) => off.has(t.id)).map((t) => {
                      const schema = JSON.stringify(definition(t))
                      return `schema of ${t.id} (sha256 ${Hash.sha256(schema).slice(0, 16)}): ${schema}`
                    }),
                  ]
                  return { output: lines as unknown as Schema.Json, content: lines.join("\n") }
                }),
              ),
            ),
        })
        editor.add({
          name: "capability_provision",
          description:
            "Install a missing runtime from its trusted recipe (official source pinned by checksum or exact version, into the user's capabilities folder, no sudo). The person approves the exact source first. Re-checks health before installing, so an install that already happened is not repeated.",
          input: ProvisionInput,
          output: Schema.Json,
          options: { codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              const id = input.id.trim()
              const m = CapabilityRuntime.CATALOG.find((c) => c.id === id)
              const recipe = m?.provision ? CapabilityRuntime.RECIPES[m.provision] : undefined
              if (!m || !recipe) return yield* new ToolFailure({ message: `${id} has no trusted provisioning recipe` })
              // Reconcile first: an earlier attempt may have finished even if its result was lost.
              yield* caps.refresh()
              const before = yield* CapabilityRuntime.probe(id)
              if (before.status === "ok") return { output: { id, status: "ok", location: before.location ?? null }, content: `${m.title} is already installed and healthy (${before.location}).` }
              yield* permission.assert({
                action: "capability_provision",
                resources: [recipe.id],
                metadata: { title: recipe.title, pinned: recipe.pinned, into: CapabilityRuntime.home() },
                ...Permission.invocation(context),
              })
              const location = yield* caps.provision(id).pipe(Effect.mapError((e) => new ToolFailure({ message: e.message })))
              const after = yield* CapabilityRuntime.probe(id)
              if (after.status !== "ok") return yield* new ToolFailure({ message: `${m.title} was installed at ${location} but its check failed: ${after.detail}` })
              return { output: { id, status: "ok", location }, content: `Installed ${m.title} from ${recipe.pinned} at ${location}; verified: ${after.version ?? "ready"}.` }
            }).pipe(Effect.mapError((e) => (e instanceof ToolFailure ? e : new ToolFailure({ message: `Provisioning was not approved or failed: ${(e as Error).message}`, error: e })))),
        })
      })
      .pipe(Effect.orDie)
  }),
}
