export * as DeviceRulesPlugin from "./device-rules.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { Flag } from "../flag.js"
import { DeviceRules } from "../policy/device-rules.js"

/**
 * `Y11`/`I5`: enforces laptop, physical and irreversible device rules inside the single policy point
 * (`Permission.evaluateInput`), moving `allow` (including saved "always allow" rules) back to `ask`.
 */
export const Plugin = define({
  id: "opencode.policy.device-rules",
  effect: (ctx) =>
    Effect.gen(function* () {
      const flags = yield* Flag.Service
      yield* ctx.permission.hook("evaluate", (event) =>
        Effect.gen(function* () {
          if (event.effect !== "allow") return
          if (!(yield* flags.enabled("device_rules"))) return
          const decision = DeviceRules.evaluate({ action: event.action, resources: event.resources })
          if (!decision) return
          event.effect = decision.effect
          event.message = decision.reason
        }),
      )
    }),
})
