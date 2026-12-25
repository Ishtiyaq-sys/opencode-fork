import { Effect, Option, Schema } from "effect"
import { Money } from "@opencode/schema/money"
import { GatewayCatalog } from "../../gateway/catalog.js"
import { OmniRoute } from "../../gateway/omniroute.js"
import { createLocalProviderPlugin } from "./local.js"

const Response = Schema.Struct({ data: Schema.Array(Schema.Unknown) })
const decode = Schema.decodeUnknownOption(GatewayCatalog.Item)
const price = (value: number | null | undefined) => Money.USDPerMillionTokens.make(value ?? 0)

export const make = createLocalProviderPlugin({
  id: "opencode.provider.omniroute",
  providerID: OmniRoute.PROVIDER,
  name: "OmniRoute",
  integration: "OmniRoute",
  origin: OmniRoute.DEFAULT_URL,
  listedOnly: true,
  discover: (client, named) =>
    Effect.gen(function* () {
      const [response, accounts] = yield* Effect.all(
        [client.getJson("/v1/models", Response), Effect.promise(() => OmniRoute.connectedProviders(client.root))],
        { concurrency: "unbounded" },
      )
      const items = GatewayCatalog.select(
        response.data.flatMap((item) => Option.toArray(decode(item))),
        { accounts, named },
      )
      yield* Effect.promise(() => OmniRoute.remember(client.root, items))
      return items
    }).pipe(
      // While the background service starts, the last list stands in, so a session that uses one of its models keeps it.
      Effect.catch((cause) =>
        Effect.promise(() => OmniRoute.remembered(client.root)).pipe(
          Effect.flatMap((items) => (items ? Effect.succeed(items.flatMap((item) => Option.toArray(decode(item)))) : Effect.fail(cause))),
        ),
      ),
    ),
  model: (item) => ({
    id: item.id,
    name: GatewayCatalog.displayName(item),
    tools: item.capabilities?.tool_calling ?? false,
    vision: item.capabilities?.vision ?? false,
    context: item.max_input_tokens ?? item.context_length,
    output: item.max_output_tokens,
    ...(item.capabilities?.effort_tiers ? { efforts: item.capabilities.effort_tiers } : {}),
    ...(typeof item.pricing?.input === "number" && typeof item.pricing.output === "number"
      ? {
          cost: {
            input: price(item.pricing.input),
            output: price(item.pricing.output),
            cache: { read: price(item.pricing.cached), write: price(item.pricing.cache_creation) },
          },
        }
      : {}),
  }),
})

export const OmniRoutePlugin = make(undefined, "2 minutes")
