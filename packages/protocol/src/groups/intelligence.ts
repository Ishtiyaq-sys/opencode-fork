import { Intelligence } from "@opencode/schema/intelligence"
import { Location } from "@opencode/schema/location"
import { optional } from "@opencode/schema/schema"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const tagged = { transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }) }

const app = (id: string, summary: string, description: string) =>
  OpenApi.annotations({ identifier: `experimental.intelligence.${id}`, summary, description: `${description} ${EXPERIMENTAL}`, ...tagged })

/** Items `2.1`–`2.5`: workspace, environment and integration intelligence for the terminal command center. */
export const IntelligenceGroup = HttpApiGroup.make("server.intelligence").add(
  HttpApiEndpoint.get("intelligence.project", "/api/experimental/intelligence/project", {
    query: Schema.Struct({ ...LocationQuery.fields, refresh: Schema.Literals(["true", "false"]).pipe(optional) }),
    success: Location.response(Schema.NullOr(Intelligence.ProjectProfile)),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(
      OpenApi.annotations({
        identifier: "experimental.intelligence.project",
        summary: "Get the workspace's project profile",
        description: `Languages, frameworks, package managers, databases, services, sub-projects, workloads and recommendations from a local, read-only scan of manifests (no network, no secrets, no project scripts). Each finding names its evidence files. Without refresh it answers from the last scan and rescans in the background when stale. ${EXPERIMENTAL}`,
        ...tagged,
      }),
    ),
  HttpApiEndpoint.get("intelligence.apps.list", "/api/experimental/intelligence/apps", {
    query: Schema.Struct({ ...LocationQuery.fields, refresh: Schema.Literals(["true", "false"]).pipe(optional) }),
    success: Location.response(Schema.Array(Intelligence.AppEntry)),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("apps.list", "List the app store", "One entry per app across native CLIs, MCP servers and presets, the local Activepieces gateway (780+ apps), and project recommendations. Connected means an active account passed a real check.")),
  HttpApiEndpoint.get("intelligence.apps.runtime", "/api/experimental/intelligence/apps/runtime", {
    query: LocationQuery,
    success: Location.response(Intelligence.AppRuntimeStatus),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("apps.runtime", "Local app gateway status", "Whether the self-hosted Activepieces gateway is installed and healthy, with its address and data folder.")),
  HttpApiEndpoint.post("intelligence.apps.connect", "/api/experimental/intelligence/apps/connect", {
    query: LocationQuery,
    payload: Schema.Struct({
      app: Schema.String,
      provider: Schema.String.pipe(optional),
      workspace: Schema.Boolean.pipe(optional),
    }),
    success: Location.response(Intelligence.AppResult),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("apps.connect", "Connect an app", "Starts a connection. For Activepieces the result carries the page to open, where you sign in to the app with your own account; test the account afterwards.")),
  HttpApiEndpoint.post("intelligence.apps.test", "/api/experimental/intelligence/apps/test", {
    query: LocationQuery,
    payload: Schema.Struct({ account: Schema.String }),
    success: Location.response(Intelligence.AppResult),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("apps.test", "Test an app account", "Runs a real check on the account and records it.")),
  HttpApiEndpoint.post("intelligence.apps.disconnect", "/api/experimental/intelligence/apps/disconnect", {
    query: LocationQuery,
    payload: Schema.Struct({ account: Schema.String }),
    success: Location.response(Intelligence.AppResult),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("apps.disconnect", "Disconnect an app account", "Disconnects an MCP server while keeping its config. Activepieces connections are removed on the gateway's Connections page, which the result links to.")),
  HttpApiEndpoint.get("intelligence.github.overview", "/api/experimental/intelligence/github", {
    query: LocationQuery,
    success: Location.response(Intelligence.GithubOverview),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("github.overview", "GitHub overview", "Who gh is signed in as (a real identity check), the repo, open issues, pull requests with the steward's verdict, and recent CI runs. Read-only.")),
  HttpApiEndpoint.get("intelligence.github.contract", "/api/experimental/intelligence/github/contract", {
    query: Schema.Struct({ ...LocationQuery.fields, issue: Schema.NumberFromString }),
    success: Location.response(Schema.Struct({ contract: Schema.String })),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("github.contract", "Issue as a task contract", "Turns a GitHub issue into a task contract: goal, acceptance from its checklist, and terms for remote changes.")),
  HttpApiEndpoint.post("intelligence.github.login", "/api/experimental/intelligence/github/login", {
    query: LocationQuery,
    payload: Schema.Struct({ token: Schema.String.pipe(optional) }),
    success: Location.response(Intelligence.GithubLoginResult),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("github.login", "Sign in to GitHub", "Signs in with a GitHub token or starts GitHub's OAuth device flow so any user can sign in and sync with AppStore.")),
  HttpApiEndpoint.post("intelligence.github.loginPoll", "/api/experimental/intelligence/github/login/poll", {
    query: LocationQuery,
    payload: Schema.Struct({ deviceCode: Schema.String }),
    success: Location.response(Intelligence.GithubLoginResult),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("github.loginPoll", "Poll GitHub device sign-in", "Polls GitHub's OAuth device flow once and completes sign-in when authorized.")),
  HttpApiEndpoint.post("intelligence.github.logout", "/api/experimental/intelligence/github/logout", {
    query: LocationQuery,
    success: Location.response(Intelligence.ActionResult),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("github.logout", "Sign out of GitHub", "Signs out of GitHub in OpenCode and refreshes AppStore so all views stay in sync.")),
  HttpApiEndpoint.get("intelligence.web.list", "/api/experimental/intelligence/web", {
    query: LocationQuery,
    success: Location.response(Schema.Array(Intelligence.WebBinding)),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("web.list", "List website bindings", "Sites the agent may use, each in its own isolated browser profile at a read or interact level.")),
  HttpApiEndpoint.post("intelligence.web.bind", "/api/experimental/intelligence/web/bind", {
    query: LocationQuery,
    payload: Schema.Struct({ url: Schema.String, access: Schema.Literals(["read", "interact"]), workspace: Schema.Boolean.pipe(optional) }),
    success: Location.response(Schema.Struct({ ok: Schema.Boolean, message: Schema.String, binding: optional(Intelligence.WebBinding) })),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("web.bind", "Bind a website", "Binds one origin (https, or http on localhost) at read or interact level. Addresses with sign-in details are refused.")),
  HttpApiEndpoint.post("intelligence.web.unbind", "/api/experimental/intelligence/web/unbind", {
    query: LocationQuery,
    payload: Schema.Struct({ origin: Schema.String }),
    success: Location.response(Intelligence.ActionResult),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("web.unbind", "Unbind a website", "Removes the binding and deletes its browser profile, cookies included.")),
  HttpApiEndpoint.post("intelligence.web.login", "/api/experimental/intelligence/web/login", {
    query: LocationQuery,
    payload: Schema.Struct({ origin: Schema.String }),
    success: Location.response(Intelligence.ActionResult),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("web.login", "Sign in to a bound website", "Opens the bound site in a visible window on its own profile so the person can sign in.")),
  HttpApiEndpoint.get("intelligence.setup.plan", "/api/experimental/intelligence/setup", {
    query: LocationQuery,
    success: Location.response(Intelligence.SetupPlan),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("setup.plan", "Scan the machine and propose a setup", "Tools on PATH with versions, local model servers (Ollama, LM Studio) and their models, which provider keys are set (names only), and proposals: config changes or commands the person runs. Nothing is installed or written.")),
  HttpApiEndpoint.post("intelligence.setup.apply", "/api/experimental/intelligence/setup/apply", {
    query: LocationQuery,
    payload: Schema.Struct({ ids: Schema.Array(Schema.String) }),
    success: Location.response(Intelligence.ActionResult),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("setup.apply", "Apply setup proposals", "Merges the chosen proposals' config changes into one config write, so the setup lands whole or not at all. Command proposals are left to the person.")),
  HttpApiEndpoint.get("intelligence.mode.get", "/api/experimental/intelligence/mode", {
    query: Schema.Struct({ ...LocationQuery.fields, sessionID: Schema.String }),
    success: Location.response(Intelligence.ModeState),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("mode.get", "Get a session's execution mode", "The session's mode preference (auto unless set), the mode of its latest decision, and its decision history. /why explains a decision.")),
  HttpApiEndpoint.post("intelligence.mode.set", "/api/experimental/intelligence/mode", {
    query: LocationQuery,
    payload: Schema.Struct({ sessionID: Schema.String, mode: Intelligence.ModePreference }),
    success: Location.response(Intelligence.ModeState),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("mode.set", "Set a session's execution mode", "Every later prompt in the session runs in this mode; auto hands the choice back to the Executive.")),
  HttpApiEndpoint.get("intelligence.packs.assess", "/api/experimental/intelligence/packs", {
    query: LocationQuery,
    success: Location.response(Schema.Array(Intelligence.PackAssessment)),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(app("packs.assess", "Assess workload packs for this project", "Each pack's version, whether the project scan found a workload it fits, and whether each capability it requires is usable in the registry. Apply a pack with packs.apply.")),
)
