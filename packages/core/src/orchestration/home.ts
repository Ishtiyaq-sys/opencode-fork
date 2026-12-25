export * as OrchestrationHome from "./home.js"

import os from "os"
import path from "path"

/** The harness home (`OPENCODE_HARNESS_HOME`, else `~/.opencode-harness`): supervisor, vault, slots, policies, archives. */
export const dir = () => {
  const configured = process.env.OPENCODE_HARNESS_HOME
  if (configured === undefined) return path.join(os.homedir(), ".opencode-harness")
  // A relative value would put the harness state under whatever directory the process happens to run in.
  if (!path.isAbsolute(configured)) throw new Error(`OPENCODE_HARNESS_HOME must be an absolute path, got ${JSON.stringify(configured)}`)
  return configured
}
