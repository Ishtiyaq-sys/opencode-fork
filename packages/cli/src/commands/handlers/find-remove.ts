import { confirm, isCancel } from "@clack/prompts"
import { EOL } from "os"
import { Effect } from "effect"
import { Service } from "@opencode/client/effect/service"
import { OpenCode } from "@opencode/client/promise"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServiceConfig } from "../../services/service-config"

export default Runtime.handler(
  Commands.commands["find-remove"],
  Effect.fn("cli.findRemove")(function* (input: Runtime.Input<(typeof Commands.commands)["find-remove"]>) {
    const endpoint = yield* Service.ensure(yield* ServiceConfig.options())
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    const installed = yield* Effect.tryPromise(() => client.experimental.find.installed())
    const target = installed.find((item) => item.name === input.name)
    if (target === undefined)
      return yield* Effect.fail(
        new Error(`"${input.name}" was not installed through find; run opencode installed to see what was`),
      )
    if (!process.stdin.isTTY || !process.stdout.isTTY)
      return yield* Effect.fail(new Error("Run this in a terminal to confirm. Nothing was removed"))
    const accepted = yield* Effect.promise(() =>
      confirm({
        message: `Remove ${target.kind} "${target.name}"? Its files move to the archive.`,
        initialValue: false,
      }),
    )
    if (isCancel(accepted) || accepted !== true) return void process.stdout.write("Nothing was removed." + EOL)
    const removed = yield* Effect.tryPromise(() =>
      client.experimental.find.uninstall({ kind: target.kind, name: target.name }),
    )
    process.stdout.write(`Removed. Kept a copy in ${removed.archive}${EOL}`)
  }),
)
