import { KV } from "@opencode/core/kv"
import { GitHub } from "@opencode/core/integration/github"
import { Location } from "@opencode/core/location"
import { WebBindings } from "@opencode/core/integration/web"
import { Config } from "@opencode/core/config"
import { Flag } from "@opencode/core/flag"
import { EnvironmentScan } from "@opencode/core/integration/environment-scan"
import { ContextIntelligence } from "@opencode/core/session/context-intelligence"
import { CapabilityRegistry } from "@opencode/core/orchestration/capability-registry"
import { WorkloadPacks } from "@opencode/core/workload-packs"
import { AppStore } from "@opencode/core/integration/app-store"
import { ProjectIntelligence } from "@opencode/core/integration/project-intelligence"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api"
import { response } from "../location"

const plan = Effect.gen(function* () {
  const config = yield* Config.Service
  const entries = yield* config.entries()
  const providers = entries.flatMap((e) => (e.type === "document" && e.info.providers ? Object.keys(e.info.providers) : []))
  const [machine, profile, workspaceIntel] = yield* Effect.all([
    Effect.promise(() => EnvironmentScan.scan()),
    (yield* ProjectIntelligence.Service).profile(),
    Flag.enabled("workspace_intel"),
  ])
  return { machine, proposals: EnvironmentScan.propose({ machine, profile, providers, workspaceIntel }) }
})

const modeState = (sessionID: string) => {
  const state = ContextIntelligence.getSessionState(sessionID)
  return {
    preference: ContextIntelligence.getModePreference(sessionID),
    ...(state ? { current: state.decision.mode } : {}),
    history: (state?.history ?? []).map((h) => ({ mode: h.mode, objective: h.objective, summary: h.summary, at: h.at })),
  }
}

export const IntelligenceHandler = HttpApiBuilder.group(Api, "server.intelligence", (handlers) =>
  Effect.gen(function* () {
    const workloadPacks = yield* WorkloadPacks.Service
    const kv = yield* KV.Service
    return handlers.handle(
      "intelligence.project",
      Effect.fn("server.intelligence.project")(function* (ctx) {
        const intel = yield* ProjectIntelligence.Service
        return yield* response(
          (ctx.query.refresh === "true" ? intel.profile({ refresh: true }) : intel.peek()).pipe(Effect.map((profile) => profile ?? null)),
        )
      }),
    ).handle(
      "intelligence.apps.list",
      Effect.fn("server.intelligence.apps.list")(function* (ctx) {
        const apps = yield* AppStore.Service
        return yield* response(apps.list({ refresh: ctx.query.refresh === "true" }))
      }),
    ).handle(
      "intelligence.apps.runtime",
      Effect.fn("server.intelligence.apps.runtime")(function* () {
        return yield* response((yield* AppStore.Service).runtimeStatus())
      }),
    ).handle(
      "intelligence.apps.connect",
      Effect.fn("server.intelligence.apps.connect")(function* (ctx) {
        return yield* response((yield* AppStore.Service).connect(ctx.payload))
      }),
    ).handle(
      "intelligence.apps.test",
      Effect.fn("server.intelligence.apps.test")(function* (ctx) {
        return yield* response((yield* AppStore.Service).test(ctx.payload.account))
      }),
    ).handle(
      "intelligence.apps.disconnect",
      Effect.fn("server.intelligence.apps.disconnect")(function* (ctx) {
        return yield* response((yield* AppStore.Service).disconnect(ctx.payload.account))
      }),
    ).handle(
      "intelligence.github.overview",
      Effect.fn("server.intelligence.github.overview")(function* () {
        const dir = (yield* Location.Service).directory
        return yield* response(Effect.promise(() => GitHub.overview(dir)))
      }),
    ).handle(
      "intelligence.github.contract",
      Effect.fn("server.intelligence.github.contract")(function* (ctx) {
        const dir = (yield* Location.Service).directory
        return yield* response(
          Effect.promise(() => GitHub.issue(dir, ctx.query.issue).then((i) => ({ contract: GitHub.contract(i) }), (e: Error) => ({ contract: `Could not read issue #${ctx.query.issue}: ${e.message}` }))),
        )
      }),
    ).handle(
      "intelligence.github.login",
      Effect.fn("server.intelligence.github.login")(function* (ctx) {
        const dir = (yield* Location.Service).directory
        const apps = yield* AppStore.Service
        return yield* response(
          Effect.gen(function* () {
            const res = yield* Effect.promise(() =>
              ctx.payload.token ? GitHub.loginWithToken(ctx.payload.token, dir) : GitHub.startDeviceLogin(),
            )
            if (res.status === "authorized") yield* apps.list({ refresh: true }).pipe(Effect.ignore)
            return res
          }),
        )
      }),
    ).handle(
      "intelligence.github.loginPoll",
      Effect.fn("server.intelligence.github.loginPoll")(function* (ctx) {
        const dir = (yield* Location.Service).directory
        const apps = yield* AppStore.Service
        return yield* response(
          Effect.gen(function* () {
            const res = yield* Effect.promise(() => GitHub.pollDeviceLogin(ctx.payload.deviceCode, dir))
            if (res.status === "authorized") yield* apps.list({ refresh: true }).pipe(Effect.ignore)
            return res
          }),
        )
      }),
    ).handle(
      "intelligence.github.logout",
      Effect.fn("server.intelligence.github.logout")(function* () {
        const dir = (yield* Location.Service).directory
        const apps = yield* AppStore.Service
        return yield* response(
          Effect.gen(function* () {
            const res = yield* Effect.promise(() => GitHub.logout(dir))
            yield* apps.list({ refresh: true }).pipe(Effect.ignore)
            return res
          }),
        )
      }),
    ).handle(
      "intelligence.web.list",
      Effect.fn("server.intelligence.web.list")(function* () {
        return yield* response((yield* WebBindings.Service).list())
      }),
    ).handle(
      "intelligence.web.bind",
      Effect.fn("server.intelligence.web.bind")(function* (ctx) {
        return yield* response((yield* WebBindings.Service).bind(ctx.payload))
      }),
    ).handle(
      "intelligence.web.unbind",
      Effect.fn("server.intelligence.web.unbind")(function* (ctx) {
        return yield* response((yield* WebBindings.Service).unbind(ctx.payload.origin))
      }),
    ).handle(
      "intelligence.web.login",
      Effect.fn("server.intelligence.web.login")(function* (ctx) {
        return yield* response((yield* WebBindings.Service).login(ctx.payload.origin))
      }),
    ).handle(
      "intelligence.setup.plan",
      Effect.fn("server.intelligence.setup.plan")(function* () {
        return yield* response(plan)
      }),
    ).handle(
      "intelligence.setup.apply",
      Effect.fn("server.intelligence.setup.apply")(function* (ctx) {
        return yield* response(
          Effect.gen(function* () {
            const { proposals } = yield* plan
            const patch = EnvironmentScan.merge(proposals, ctx.payload.ids)
            const chosen = proposals.filter((p) => ctx.payload.ids.includes(p.id) && p.patch)
            if (!chosen.length) return { ok: false, message: "None of those proposals carries a config change (or they no longer apply)." }
            const config = yield* Config.Service
            if (!config.update) return { ok: false, message: "Config updates are unavailable." }
            return yield* config.update(patch as never).pipe(
              Effect.map(() => ({ ok: true, message: `Applied ${chosen.map((p) => p.title).join("; ")} in one config write.` })),
              Effect.catch((e) => Effect.succeed({ ok: false, message: `Nothing was changed: ${String(e)}` })),
            )
          }),
        )
      }),
    ).handle(
      "intelligence.mode.get",
      Effect.fn("server.intelligence.mode.get")(function* (ctx) {
        return yield* response(ContextIntelligence.restoreMode(kv, ctx.query.sessionID).pipe(Effect.map(() => modeState(ctx.query.sessionID))))
      }),
    ).handle(
      "intelligence.mode.set",
      Effect.fn("server.intelligence.mode.set")(function* (ctx) {
        return yield* response(
          ContextIntelligence.chooseMode(kv, ctx.payload.sessionID, ctx.payload.mode).pipe(
            Effect.map(() => modeState(ctx.payload.sessionID)),
          ),
        )
      }),
    ).handle(
      "intelligence.packs.assess",
      Effect.fn("server.intelligence.packs.assess")(function* () {
        return yield* response(
          Effect.gen(function* () {
            const packs = yield* workloadPacks.list()
            const profile = yield* (yield* ProjectIntelligence.Service).profile()
            const entries = yield* (yield* CapabilityRegistry.Service).list()
            return WorkloadPacks.assess(
              packs,
              profile?.workloads ?? [],
              entries.map((e) => ({ id: e.manifest.id, usable: e.usable, ...(e.reason ? { reason: e.reason } : {}) })),
            )
          }),
        )
      }),
    )
  }),
)
