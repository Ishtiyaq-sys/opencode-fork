import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { leaksCredentials } from "../../core/test/fixture/credentials"

for (const name of Object.keys(process.env).filter(leaksCredentials)) delete process.env[name]

// A test that starts a server without `isolatedEnv` would otherwise write backups into the person's own ~/.opencode-harness.
process.env.OPENCODE_HARNESS_HOME ??= fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "opencode-cli-harness-"))
// Nor its log and state: errors a test provokes stood in the person's own log.
const own = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "opencode-cli-home-"))
process.env.XDG_DATA_HOME = path.join(own, "data")
process.env.XDG_STATE_HOME = path.join(own, "state")
