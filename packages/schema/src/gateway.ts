export * as Gateway from "./gateway.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

/** The OmniRoute gateway: one local service that signs in to AI accounts and serves their models. */

export const Connectable = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** `session`: a cookie or token from the provider's site. `server`: one that runs at an address of your own. */
  method: Schema.Literals(["signin", "key", "session", "server"]),
  free: Schema.Boolean,
  website: optional(Schema.String),
  importable: Schema.Boolean,
}).annotate({ identifier: "Gateway.Connectable" })
export type Connectable = typeof Connectable.Type

export const Account = Schema.Struct({
  id: Schema.String,
  provider: Schema.String,
  name: Schema.String,
  method: Schema.String,
  active: Schema.Boolean,
  status: Schema.String,
  problem: optional(Schema.String),
  plan: optional(Schema.String),
  checkedAt: optional(Schema.String),
}).annotate({ identifier: "Gateway.Account" })
export type Account = typeof Account.Type

export const Task = Schema.Struct({
  running: Schema.Boolean,
  step: Schema.String,
  error: optional(Schema.String),
}).annotate({ identifier: "Gateway.Task" })
export type Task = typeof Task.Type

export const Status = Schema.Struct({
  state: Schema.Literals(["missing", "stopped", "running", "remote", "conflict"]),
  url: Schema.String,
  version: optional(Schema.String),
  tested: Schema.String,
  managed: Schema.Boolean,
  /** OpenCode starts it with itself and brings it back when it stops. */
  kept: Schema.Boolean,
  exposed: Schema.Boolean,
  keySaved: Schema.Boolean,
  manageable: Schema.Boolean,
  problem: optional(Schema.String),
  task: optional(Task),
  accounts: Schema.Array(Account),
  connectable: Schema.Array(Connectable),
  models: Schema.Finite,
}).annotate({ identifier: "Gateway.Status" })
export type Status = typeof Status.Type

export const Result = Schema.Struct({ ok: Schema.Boolean, message: Schema.String }).annotate({ identifier: "Gateway.Result" })
export type Result = typeof Result.Type

export const SignIn = Schema.Struct({
  ok: Schema.Boolean,
  message: Schema.String,
  attempt: optional(Schema.String),
  url: optional(Schema.String),
  code: optional(Schema.String),
  /** `wait`: poll until it finishes. `paste`: the person pastes the code the page shows. */
  mode: optional(Schema.Literals(["wait", "paste"])),
}).annotate({ identifier: "Gateway.SignIn" })
export type SignIn = typeof SignIn.Type

export const SignInState = Schema.Struct({
  status: Schema.Literals(["pending", "complete", "failed"]),
  message: Schema.String,
}).annotate({ identifier: "Gateway.SignInState" })
export type SignInState = typeof SignInState.Type

export const UsageRow = Schema.Struct({
  name: Schema.String,
  requests: Schema.Finite,
  tokens: Schema.Finite,
  cost: Schema.Finite,
  latencyMs: optional(Schema.Finite),
  successPct: optional(Schema.Finite),
}).annotate({ identifier: "Gateway.UsageRow" })
export type UsageRow = typeof UsageRow.Type

export const Quota = Schema.Struct({
  account: Schema.String,
  window: Schema.String,
  remainingPct: Schema.Finite,
  resetAt: optional(Schema.String),
}).annotate({ identifier: "Gateway.Quota" })
export type Quota = typeof Quota.Type

export const Usage = Schema.Struct({
  days: Schema.Finite,
  total: UsageRow,
  fallbacks: Schema.Finite,
  providers: Schema.Array(UsageRow),
  accounts: Schema.Array(UsageRow),
  models: Schema.Array(UsageRow),
  /** What each provider itself reports; costs and tokens above are the gateway's own estimates. */
  quotas: Schema.Array(Quota),
}).annotate({ identifier: "Gateway.Usage" })
export type Usage = typeof Usage.Type
