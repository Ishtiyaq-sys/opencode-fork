import { EOL } from "os"
import { Effect, Option } from "effect"
import { Service } from "@opencode/client/effect/service"
import { OpenCode } from "@opencode/client/promise"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServiceConfig } from "../../services/service-config"

export default Runtime.handler(
  Commands.commands.token,
  Effect.fn("cli.token")(function* (input: Runtime.Input<typeof Commands.commands.token>) {
    const endpoint = yield* Service.ensure(yield* ServiceConfig.options())
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    const minted = yield* Effect.tryPromise(() =>
      client.experimental.auth.token({
        scope: input.readOnly ? "read-only" : "full",
        ...(Option.isSome(input.ttl) ? { ttl_seconds: input.ttl.value } : {}),
      }),
    )
    // The token goes to stdout alone so it can be captured; the rest is for the person reading.
    process.stdout.write(minted.token + EOL)
    process.stderr.write(
      `${minted.scope} token, valid for ${Math.round(minted.expires_in / 60)} minutes. Use it as the password with the username "opencode". Changing the server password revokes it.${EOL}`,
    )
  }),
)
