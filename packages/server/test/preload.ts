import fs from "node:fs"
import os from "node:os"
import path from "node:path"

// `bun test` without the package's own script would otherwise start servers on the person's own ~/.opencode-harness.
process.env.OPENCODE_HARNESS_HOME ??= fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "opencode-server-harness-"))
