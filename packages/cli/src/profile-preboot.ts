// Before anything reads a path: `OPENCODE_PROFILE=<name>` gives this process and the service it starts folders of their own.
import { mkdirSync } from "node:fs"
import os from "node:os"
import { Account } from "@opencode/util/account"

if (process.env.OPENCODE_PROFILE) {
  const env = (() => {
    try {
      return Account.profileEnv(process.env.OPENCODE_PROFILE, os.homedir())
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      process.exit(1)
    }
  })()
  mkdirSync(Account.profilesRoot(os.homedir()), { recursive: true, mode: 0o700 })
  Object.values(env).forEach((folder) => mkdirSync(folder, { recursive: true, mode: 0o700 }))
  Object.assign(process.env, env)
}
