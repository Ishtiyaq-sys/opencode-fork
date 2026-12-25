import { ExtensionManifest } from "@opencode/core/extension-manifest"
import { ProjectPlugins } from "@opencode/core/plugin/project-plugins"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"

export const AdmissionHandler = HttpApiBuilder.group(Api, "server.admission", (handlers) =>
  Effect.succeed(
    handlers
      .handle(
        "admission.get",
        Effect.fn("server.admission.get")(function* () {
          const manifest = ExtensionManifest.current()
          return { hash: ExtensionManifest.hash(manifest), mcp: manifest.mcp, skill: manifest.skill, plugin: manifest.plugin }
        }),
      )
      .handle(
        "admission.admit",
        Effect.fn("server.admission.admit")(function* (ctx) {
          const before = ExtensionManifest.hash(ExtensionManifest.current())
          const next = ExtensionManifest.admit(ctx.payload.kind, ctx.payload.name, "terminal")
          const after = ExtensionManifest.hash(next)
          return { before, after, admitted: before !== after }
        }),
      )
      .handle(
        "admission.project.get",
        Effect.fn("server.admission.project.get")(function* (ctx) {
          return {
            ask: ProjectPlugins.asks(),
            waiting: ProjectPlugins.waiting(ctx.query.directory).map((item) => ({ target: item.target, digest: item.digest })),
          }
        }),
      )
      .handle(
        "admission.project.update",
        Effect.fn("server.admission.project.update")(function* (ctx) {
          const approved = ctx.payload.approve !== undefined && ProjectPlugins.approve(ctx.payload.approve)
          if (ctx.payload.ask !== undefined) ProjectPlugins.setAsk(ctx.payload.ask)
          return { ask: ProjectPlugins.asks(), approved }
        }),
      ),
  ),
)
