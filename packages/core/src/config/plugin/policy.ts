export * as ConfigPolicyPlugin from "./policy.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Stream } from "effect"
import { Bus } from "../../bus.js"
import { Config } from "../../config.js"
import { Credential } from "../../credential.js"
import { ExtensionManifest } from "../../extension-manifest.js"
import { Flag } from "../../flag.js"
import { ManagedPolicy } from "../../managed-policy.js"
import { State } from "../../state.js"
import { WebSearch } from "../../websearch.js"
import { ConfigIntegration } from "../integration.js"
import { ConfigEntryObserver } from "./entry-observer.js"

export const Plugin = define({
  id: "opencode.config.policy",
  effect: Effect.fn(function* (ctx) {
    const config = yield* Config.Service
    const flags = yield* Effect.serviceOption(Flag.Service)
    const credentials = yield* Credential.Service
    const websearch = yield* WebSearch.Service
    const bus = yield* Bus.Service
    const reload = State.batch(
      Effect.all([ctx.provider.reload(), ctx.mcp.reload(), ctx.skill.reload(), websearch.reload()], {
        discard: true,
      }),
    )
    const loaded = yield* ConfigEntryObserver.observe(config, ctx.event, reload)
    // Documents reverse so earlier-loaded policy wins: managed policy, then a Console config document, then user
    // and project files.
    // `admission`: everything outside the reviewed manifest is denied first, so any statement in config still decides after it.
    const admission = Option.isSome(flags) && (yield* flags.value.enabled("admission"))
    const policies = () => [
      ...(admission ? ExtensionManifest.policies(ExtensionManifest.current()).map((policy) => ({ ...policy, message: "Not in the reviewed extension manifest" })) : []),
      ...ManagedPolicy.statements(loaded.entries),
    ]
    // `integration.use` names the account behind each integration's active connection. Reading stored metadata
    // never refreshes a credential.
    const current = { accounts: ManagedPolicy.accounts(yield* credentials.all()) }
    yield* bus.subscribe([Credential.Event.Updated, Credential.Event.Switched]).pipe(
      Stream.runForEach(() =>
        Effect.gen(function* () {
          const next = ManagedPolicy.accounts(yield* credentials.all())
          if (
            next.size === current.accounts.size &&
            Array.from(next).every(([id, account]) => current.accounts.get(id) === account)
          )
            return
          current.accounts = next
          yield* State.batch(Effect.all([ctx.provider.reload(), websearch.reload()], { discard: true }))
        }),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )
    const integrationDenied = (statements: ReturnType<typeof policies>, integrationID: string) =>
      ManagedPolicy.decision(
        statements,
        "integration.use",
        ManagedPolicy.integrationResource(integrationID, current.accounts.get(integrationID)),
      ) === "deny"
    const runSync = Effect.runSyncWith(yield* Effect.context())
    yield* ctx.provider.transform((providers) => {
      const statements = policies()
      // A provider a well-known origin defines belongs to that origin; others to their own integration.
      const suppliers = ConfigIntegration.suppliers(loaded.entries)
      const denied: string[] = []
      for (const record of providers.list()) {
        const provider =
          ManagedPolicy.decision(statements, "provider.use", record.provider.id) === "deny" ||
          integrationDenied(
            statements,
            suppliers.get(record.provider.id) ?? record.provider.integrationID ?? record.provider.id,
          )
        if (!provider) continue
        providers.remove(record.provider.id)
        // Skip unconfigured catalog entries; deny-all policies would otherwise log the whole catalog.
        if (record.provider.activation === "enabled") denied.push(record.provider.id)
      }
      if (denied.length) runSync(Effect.logDebug("providers denied by policy", { providers: denied }))
    })
    // Every built-in web search provider shares its integration's ID.
    yield* websearch.transform((editor) => {
      const statements = policies()
      for (const provider of editor.list()) {
        if (
          ManagedPolicy.decision(statements, "websearch.use", provider.id) === "deny" ||
          integrationDenied(statements, provider.id)
        )
          editor.remove(provider.id)
      }
    })
    yield* ctx.mcp.transform((servers) => {
      const statements = policies()
      for (const [name, definition] of servers.list()) {
        if (ManagedPolicy.decision(statements, "mcp.use", name) === "deny") servers.remove(name)
        // `X2`: under `admission`, a server that was pinned and has changed since is dropped like one never listed. One admitted by
        // name only is pinned as it is now, the first time it is seen (trust on first use), so any later change shows.
        else if (admission && ExtensionManifest.current().mcp.includes(name)) {
          const state = ExtensionManifest.drift(ExtensionManifest.current(), "mcp", name, definition)
          if (state === "changed") servers.remove(name)
          else if (state === "unpinned") ExtensionManifest.pin("mcp", name, definition, "first-use")
        }
      }
    })
    const skillPinProblem = (name: string, file: string) => {
      try {
        return ExtensionManifest.pinProblem(ExtensionManifest.current(), name, file)
      } catch {
        // The file went missing between listing and hashing: treat it as changed.
        return "SKILL.md could not be read"
      }
    }
    yield* ctx.skill.transform((skills) => {
      const statements = policies()
      for (const skill of skills.list()) {
        if (ManagedPolicy.decision(statements, "skill.use", skill.id) === "deny") skills.remove(skill.id)
        // `admission`: a pinned skill that moved or changed since it was reviewed is dropped, like one that was never listed.
        else if (admission && skillPinProblem(skill.name, skill.path)) skills.remove(skill.id)
      }
    })
  }),
})
