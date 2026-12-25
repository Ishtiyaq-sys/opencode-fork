// Back up or restore the harness home. Run: bun scripts/harness-backup.ts backup <dir> | restore <dir>
import os from "os"
import path from "path"
import { HarnessBackup } from "../packages/core/src/harness-backup"

const home = process.env.OPENCODE_HARNESS_HOME ?? path.join(os.homedir(), ".opencode-harness")
const [command, directory] = process.argv.slice(2)
if ((command !== "backup" && command !== "restore") || !directory) {
  console.error("usage: bun scripts/harness-backup.ts backup <dir> | restore <dir>")
  process.exit(2)
}
if (command === "backup") console.log(`backed up ${(await HarnessBackup.backup(home, path.resolve(directory))).files} files from ${home}`)
else {
  const result = await HarnessBackup.restore(path.resolve(directory), home)
  if ("problems" in result) {
    console.error(`nothing restored:\n${result.problems.map((problem) => `  ${problem}`).join("\n")}`)
    process.exit(1)
  }
  console.log(`restored ${result.restored} files into ${home}`)
}
