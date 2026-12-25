import { EOL } from "os"
import { Effect } from "effect"
import { Service } from "@opencode/client/effect/service"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { stepAsideForRelease } from "../../../release-preboot"
import { stepAsideForRestore } from "../../../restore-preboot"
import { ServiceConfig } from "../../../services/service-config"
import { selfCommand } from "../../../util/process"

export default Runtime.handler(
  Commands.commands.service.commands.restart,
  Effect.fn("cli.service.restart")(function* () {
    const options = yield* ServiceConfig.options()
    // No explicit daemon shutdown: stopping without a handoff drops the daemon's owner, which stops it with its processes.
    yield* Service.stop(options)
    // A waiting release or backup restore is applied by the first process to start while no other one runs, so this
    // command steps aside and lets a fresh one start the server.
    const waits = [stepAsideForRelease(), stepAsideForRestore()]
    if (waits.some(Boolean)) {
      const child = Bun.spawn([...selfCommand(), "service", "start"], {
        env: process.env,
        stdio: ["inherit", "inherit", "inherit"],
      })
      process.exitCode = yield* Effect.promise(() => child.exited)
      return
    }
    const transport = yield* Service.ensure(options)
    process.stdout.write(transport.url + EOL)
  }),
)
