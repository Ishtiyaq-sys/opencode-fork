import { EOL } from "os"
import { Effect } from "effect"
import { Service } from "@opencode/client/effect/service"
import { OpenCode } from "@opencode/client/promise"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServiceConfig } from "../../services/service-config"

export default Runtime.handler(
  Commands.commands.installed,
  Effect.fn("cli.installed")(function* (input: Runtime.Input<typeof Commands.commands.installed>) {
    const endpoint = yield* Service.ensure(yield* ServiceConfig.options())
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    if (input.updates) {
      const reports = yield* Effect.tryPromise(() => client.experimental.find.updates())
      process.stdout.write(
        (reports.length === 0
          ? "Nothing was installed through find."
          : reports
              .map((item) => `${item.status.padEnd(7)} ${item.kind.padEnd(5)} ${item.name}  ${item.detail}`)
              .join(EOL)) + EOL,
      )
      return
    }
    const installed = yield* Effect.tryPromise(() => client.experimental.find.installed())
    process.stdout.write(
      (installed.length === 0
        ? "Nothing was installed through find."
        : installed.map((item) => `${item.kind.padEnd(5)} ${item.name}  ${item.sourceUrl ?? ""}`).join(EOL)) + EOL,
    )
  }),
)
