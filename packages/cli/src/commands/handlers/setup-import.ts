import { EOL } from "os"
import { Effect } from "effect"
import { Service } from "@opencode/client/effect/service"
import { OpenCode } from "@opencode/client/promise"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServiceConfig } from "../../services/service-config"

export default Runtime.handler(
  Commands.commands.import,
  Effect.fn("cli.import")(function* (input: Runtime.Input<typeof Commands.commands.import>) {
    const endpoint = yield* Service.ensure(yield* ServiceConfig.options())
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    const bundle = yield* Effect.tryPromise(() => Bun.file(input.file).json())
    const result = yield* Effect.tryPromise(() => client.experimental["server.setup"].import(bundle))
    // Config is never applied on its own: it lands beside the archive for a person to read and copy over.
    const review = `${input.file}.config.json`
    yield* Effect.promise(() => Bun.write(review, JSON.stringify(result.config, null, 2)))
    const missing = result.skillsToScan.filter((skill) => !skill.installed)
    process.stdout.write(
      [
        `Added ${result.memoryAdded} memory entries.`,
        `Config saved for review at ${review}; nothing in your config was changed.`,
        missing.length === 0
          ? "Every skill in the archive is already in the pool."
          : `Skills to find and admit again (each is scanned): ${missing.map((skill) => skill.sourceUrl ?? skill.name).join(", ")}`,
      ].join(EOL) + EOL,
    )
  }),
)
