export * as Intelligence from "./intelligence.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

/** Item `2.1` project intelligence: what a local, read-only workspace scan found. */

export const Confidence = Schema.Literals(["confirmed", "likely", "possible"]).annotate({ identifier: "Intelligence.Confidence" })

export const Evidence = Schema.Struct({ file: Schema.String, detail: Schema.String }).annotate({ identifier: "Intelligence.Evidence" })

export const Finding = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  name: Schema.String,
  confidence: Confidence,
  detail: optional(Schema.String),
  evidence: Schema.Array(Evidence),
}).annotate({ identifier: "Intelligence.Finding" })

export const SubProject = Schema.Struct({
  path: Schema.String,
  name: optional(Schema.String),
  manifest: Schema.String,
  roles: Schema.Array(Schema.String),
  dependsOn: Schema.Array(Schema.String),
}).annotate({ identifier: "Intelligence.SubProject" })

export const Workload = Schema.Struct({
  id: Schema.String,
  score: Schema.Number,
  evidence: Schema.Array(Schema.String),
}).annotate({ identifier: "Intelligence.Workload" })

export const Recommendation = Schema.Struct({
  kind: Schema.Literals(["app", "pack", "runtime"]),
  id: Schema.String,
  title: Schema.String,
  confidence: Confidence,
  reason: Schema.String,
}).annotate({ identifier: "Intelligence.Recommendation" })

export const Requirement = Schema.Struct({
  tool: Schema.String,
  version: optional(Schema.String),
  evidence: Schema.String,
}).annotate({ identifier: "Intelligence.Requirement" })

export const Drift = Schema.Struct({
  added: Schema.Array(Schema.String),
  removed: Schema.Array(Schema.String),
  changedManifests: Schema.Array(Schema.String),
}).annotate({ identifier: "Intelligence.Drift" })

export const ProjectProfile = Schema.Struct({
  root: Schema.String,
  fingerprint: Schema.String,
  scannedAt: Schema.Number,
  findings: Schema.Array(Finding),
  projects: Schema.Array(SubProject),
  monorepo: Schema.Boolean,
  workloads: Schema.Array(Workload),
  recommendations: Schema.Array(Recommendation),
  requirements: Schema.Array(Requirement),
  extensions: Schema.Record(Schema.String, Schema.Number),
  warnings: Schema.Array(Schema.String),
  stats: Schema.Struct({ files: Schema.Number, truncated: Schema.Boolean, reread: Schema.Array(Schema.String) }),
  /** The project was scanned in an earlier session (its profile was on disk). */
  known: Schema.Boolean,
  /** What changed since the profile on disk, when there was one. */
  drift: optional(Drift),
  /** A short plain-text summary, the same one the model sees. */
  summary: Schema.String,
}).annotate({ identifier: "Intelligence.ProjectProfile" })
export interface ProjectProfile extends Schema.Schema.Type<typeof ProjectProfile> {}

/** Item `2.2` app store: one entry per app across providers, each account kept distinct. */
export const AppAccount = Schema.Struct({
  id: Schema.String,
  app: Schema.String,
  provider: Schema.String,
  status: Schema.Literals(["initiated", "authorized", "active", "expired", "failed", "revoked"]),
  label: optional(Schema.String),
  identity: optional(Schema.String),
  workspace: optional(Schema.String),
  verifiedAt: optional(Schema.Number),
  error: optional(Schema.String),
}).annotate({ identifier: "Intelligence.AppAccount" })
export interface AppAccount extends Schema.Schema.Type<typeof AppAccount> {}

export const AppProvider = Schema.Struct({
  app: Schema.String,
  title: Schema.String,
  provider: Schema.String,
  method: Schema.String,
  trust: Schema.String,
  category: optional(Schema.String),
  description: optional(Schema.String),
}).annotate({ identifier: "Intelligence.AppProvider" })

export const AppEntry = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  category: Schema.String,
  description: optional(Schema.String),
  providers: Schema.Array(AppProvider),
  accounts: Schema.Array(AppAccount),
  detected: optional(Schema.Struct({ confidence: Confidence, reason: Schema.String })),
  state: Schema.Literals(["connected", "needs-attention", "available"]),
}).annotate({ identifier: "Intelligence.AppEntry" })
export interface AppEntry extends Schema.Schema.Type<typeof AppEntry> {}

/** The outcome of a connect, test or disconnect. `redirect` is the sign-in page the person opens to finish a connect. */
export const AppResult = Schema.Struct({
  ok: Schema.Boolean,
  message: Schema.String,
  account: optional(AppAccount),
  redirect: optional(Schema.String),
}).annotate({ identifier: "Intelligence.AppResult" })
export interface AppResult extends Schema.Schema.Type<typeof AppResult> {}

/** The local app gateway (self-hosted Activepieces): whether it is installed and healthy. */
export const AppRuntimeStatus = Schema.Struct({
  installed: Schema.Boolean,
  running: Schema.Boolean,
  origin: Schema.String,
  port: Schema.Number,
  version: optional(Schema.String),
  dataDir: Schema.String,
  installDir: Schema.String,
  systemdUnit: optional(Schema.String),
  error: optional(Schema.String),
}).annotate({ identifier: "Intelligence.AppRuntimeStatus" })

export const GithubLoginResult = Schema.Struct({
  ok: Schema.Boolean,
  status: Schema.Literals(["authorized", "pending", "failed"]),
  login: optional(Schema.String),
  userCode: optional(Schema.String),
  verificationUri: optional(Schema.String),
  deviceCode: optional(Schema.String),
  interval: optional(Schema.Number),
  expiresIn: optional(Schema.Number),
  message: Schema.String,
}).annotate({ identifier: "Intelligence.GithubLoginResult" })
export interface GithubLoginResult extends Schema.Schema.Type<typeof GithubLoginResult> {}

/** Item `2.3` GitHub overview, read through the signed-in `gh` CLI. */
export const GithubOverview = Schema.Struct({
  auth: Schema.Struct({ ok: Schema.Boolean, login: optional(Schema.String), error: optional(Schema.String) }),
  repo: optional(Schema.Struct({ name: Schema.String, url: Schema.String, defaultBranch: optional(Schema.String), private: Schema.Boolean })),
  issues: Schema.Array(Schema.Struct({ number: Schema.Number, title: Schema.String, url: Schema.String, labels: Schema.Array(Schema.String), updatedAt: optional(Schema.String) })),
  pulls: Schema.Array(
    Schema.Struct({
      number: Schema.Number,
      title: Schema.String,
      url: Schema.String,
      branch: Schema.String,
      draft: Schema.Boolean,
      author: optional(Schema.String),
      verdict: Schema.String,
      failing: Schema.Array(Schema.String),
    }),
  ),
  runs: Schema.Array(Schema.Struct({ id: Schema.Number, name: Schema.String, status: Schema.String, conclusion: optional(Schema.String), branch: optional(Schema.String), url: Schema.String })),
  errors: Schema.Array(Schema.String),
}).annotate({ identifier: "Intelligence.GithubOverview" })

/** Item `2.4` website binding: one origin, its own browser profile, an access level. */
export const WebBinding = Schema.Struct({
  origin: Schema.String,
  access: Schema.Literals(["read", "interact"]),
  workspace: optional(Schema.String),
  profile: Schema.String,
  createdAt: Schema.Number,
}).annotate({ identifier: "Intelligence.WebBinding" })

export const ActionResult = Schema.Struct({ ok: Schema.Boolean, message: Schema.String }).annotate({ identifier: "Intelligence.ActionResult" })

/** Items `2.5A`/`2.5B`: the machine scan and the setup proposals that follow from it. */
export const SetupPlan = Schema.Struct({
  machine: Schema.Struct({
    platform: Schema.String,
    arch: Schema.String,
    tools: Schema.Array(Schema.Struct({ id: Schema.String, found: Schema.Boolean, version: optional(Schema.String), path: optional(Schema.String) })),
    servers: Schema.Array(
      Schema.Struct({ id: Schema.String, name: Schema.String, baseURL: Schema.String, up: Schema.Boolean, models: Schema.Array(Schema.String), latencyMs: optional(Schema.Number) }),
    ),
    keys: Schema.Array(Schema.String),
  }),
  proposals: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      reason: Schema.String,
      patch: optional(Schema.Record(Schema.String, Schema.Unknown)),
      command: optional(Schema.String),
    }),
  ),
}).annotate({ identifier: "Intelligence.SetupPlan" })

/** Item `2.5C`: a session's execution mode. `auto` lets the Executive choose per prompt. */
export const ModePreference = Schema.Literals(["auto", "direct", "specialized", "orchestrated", "quality_first"]).annotate({ identifier: "Intelligence.ModePreference" })
export const ModeState = Schema.Struct({
  preference: ModePreference,
  /** The mode of the session's latest decision, when there is one. */
  current: optional(Schema.String),
  history: Schema.Array(Schema.Struct({ mode: Schema.String, objective: Schema.String, summary: Schema.String, at: Schema.Number })),
}).annotate({ identifier: "Intelligence.ModeState" })

/** Item `2.5D`: a workload pack against this project and the capability registry. */
export const PackAssessment = Schema.Struct({
  name: Schema.String,
  version: optional(Schema.String),
  ready: Schema.Boolean,
  detected: optional(Schema.Struct({ workload: Schema.String, reason: Schema.String })),
  requires: Schema.Array(Schema.Struct({ id: Schema.String, usable: Schema.Boolean, reason: optional(Schema.String) })),
}).annotate({ identifier: "Intelligence.PackAssessment" })
