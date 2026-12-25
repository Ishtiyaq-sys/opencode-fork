import { Gateway } from "@opencode/schema/gateway"
import { Location } from "@opencode/schema/location"
import { optional } from "@opencode/schema/schema"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."

const about = (id: string, summary: string, description: string) =>
  OpenApi.annotations({
    identifier: `experimental.gateway.${id}`,
    summary,
    description: `${description} ${EXPERIMENTAL}`,
    transform: (operation: Record<string, unknown>) => ({ ...operation, tags: ["experimental"] }),
  })

const change = <const Name extends string, Fields extends Schema.Struct.Fields>(name: Name, fields: Fields) =>
  HttpApiEndpoint.post(`gateway.${name}`, `/api/experimental/gateway/${name}`, {
    query: LocationQuery,
    payload: Schema.Struct(fields),
    success: Location.response(Gateway.Result),
    error: InvalidRequestError,
  }).annotateMerge(locationQueryOpenApi)

/** The OmniRoute gateway: set up, accounts, models and usage. Changes are accepted only from the person's own interface. */
export const GatewayGroup = HttpApiGroup.make("server.gateway").add(
  HttpApiEndpoint.get("gateway.status", "/api/experimental/gateway", {
    query: LocationQuery,
    success: Location.response(Gateway.Status),
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(about("status", "Get the gateway's state", "Whether OmniRoute is installed and running, the work in progress, its accounts and what can be connected.")),
  HttpApiEndpoint.get("gateway.usage", "/api/experimental/gateway/usage", {
    query: Schema.Struct({ ...LocationQuery.fields, days: Schema.Literals(["1", "7", "30"]).pipe(optional) }),
    success: Location.response(Gateway.Usage),
    error: InvalidRequestError,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(about("usage", "Get the gateway's usage", "Requests, tokens and estimated cost by provider, account and model, and the quotas providers report.")),
  change("setup", { url: Schema.String.pipe(optional), key: Schema.String.pipe(optional) }).annotateMerge(
    about("setup", "Set up the gateway", "Installs, starts and connects OmniRoute as needed. It returns at once; status carries the progress. With a URL it connects to a gateway that already runs elsewhere, using the given key."),
  ),
  change("service", { action: Schema.Literals(["start", "stop", "restart", "upgrade"]) }).annotateMerge(
    about("service", "Start, stop, restart or update the gateway", "It returns at once; status carries the progress."),
  ),
  HttpApiEndpoint.post("gateway.refresh", "/api/experimental/gateway/refresh", {
    query: LocationQuery,
    success: Location.response(Gateway.Result),
    error: InvalidRequestError,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(about("refresh", "Refresh the gateway's models", "Reads the live model list again.")),
  change("key", { provider: Schema.String, key: Schema.String.pipe(optional), name: Schema.String.pipe(optional), url: Schema.String.pipe(optional) }).annotateMerge(
    about("key", "Add an account by key, session or address", "Saves it in the gateway and checks it; one that does not work is not kept."),
  ),
  change("import", { provider: Schema.Literal("codex") }).annotateMerge(
    about("import", "Import the Codex login", "Copies this computer's Codex sign-in to the gateway."),
  ),
  change("account", { id: Schema.String, action: Schema.Literals(["test", "enable", "disable", "remove"]) }).annotateMerge(
    about("account", "Test, pause, resume or remove an account", "Acts on one gateway account."),
  ),
  HttpApiEndpoint.post("gateway.signin", "/api/experimental/gateway/signin", {
    query: LocationQuery,
    payload: Schema.Struct({ provider: Schema.String }),
    success: Location.response(Gateway.SignIn),
    error: InvalidRequestError,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(about("signin", "Start signing in to an account", "Returns the page to open.")),
  HttpApiEndpoint.post("gateway.finish", "/api/experimental/gateway/signin/finish", {
    query: LocationQuery,
    payload: Schema.Struct({ attempt: Schema.String, code: Schema.String.pipe(optional) }),
    success: Location.response(Gateway.SignInState),
    error: InvalidRequestError,
  })
    .annotateMerge(locationQueryOpenApi)
    .annotateMerge(about("finish", "Check or finish a sign-in", "Poll it while the person signs in, or send the code the page showed.")),
)
