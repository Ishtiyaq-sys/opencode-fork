import { EOL } from "os"
import { Effect } from "effect"
import { Service } from "@opencode/client/effect/service"
import { OpenCode } from "@opencode/client/promise"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServiceConfig } from "../../services/service-config"

export default Runtime.handler(
  Commands.commands.export,
  Effect.fn("cli.export")(function* (input: Runtime.Input<typeof Commands.commands.export>) {
    const endpoint = yield* Service.ensure(yield* ServiceConfig.options())
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    const bundle = yield* Effect.tryPromise(() => client.experimental["server.setup"].export())
    yield* Effect.promise(() => Bun.write(input.file, JSON.stringify(bundle, null, 2)))
    process.stdout.write(
      `Wrote ${input.file}: ${bundle.skills.length} skills, ${bundle.memoryNotes.length} memory entries, config without secrets. Credentials are not included.${EOL}`,
    )
  }),
)
