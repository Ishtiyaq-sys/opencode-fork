import { ActivepiecesRuntime } from "../packages/core/src/integration/activepieces-runtime"

if (process.argv[2] === "install") {
  await ActivepiecesRuntime.install()
  const failed = await ActivepiecesRuntime.up()
  if (failed) throw new Error(failed)
}
const result = process.argv[2] === "status" ? await ActivepiecesRuntime.status() : await ActivepiecesRuntime.ensureRunning()
console.log(JSON.stringify(result, null, 2))
if (!result.running) process.exitCode = 1
