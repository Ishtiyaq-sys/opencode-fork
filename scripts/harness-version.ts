// Record a harness version (V3) or roll back to one (V5, V7). Run from the repository:
//   bun scripts/harness-version.ts capture <commit>        records the next hv_NNNN (the first one is the factory version) at that commit
//   bun scripts/harness-version.ts rollback <hv_N|factory> [--yes]   without --yes it only checks and shows what would change
//   bun scripts/harness-version.ts rollback <hv_N|factory> --with-database --yes   also when an update changed the database: puts back the copy made
//                                                          before it. Stop OpenCode first. The present database is kept, but what was said since the update is only in that one.
//   bun scripts/harness-version.ts disk                    size of each version and the free space
//   bun scripts/harness-version.ts gc [--keep N] [--yes]   lists the versions that can go (never the factory or known-good one); --yes removes them
// shortcut: the registry in state.json is left empty and the database row is inserted directly; move both into the
// HarnessVersions service when /rollback gets a server route.
import { Database } from "bun:sqlite"
import { existsSync, readdirSync, renameSync } from "fs"
import os from "os"
import path from "path"
import { DatabaseSnapshot } from "../packages/core/src/database/snapshot"
import { HarnessVersion } from "../packages/core/src/harness-version"

const [command, target, ...rest] = process.argv.slice(2)
const home = process.env.OPENCODE_HARNESS_HOME ?? path.join(os.homedir(), ".opencode-harness")
const root = path.join(home, "versions")
const repo = (await Bun.$`git rev-parse --show-toplevel`.text()).trim()
const dbFile = path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share"), "opencode", "opencode-local.db")
let db = new Database(dbFile)
db.run("PRAGMA busy_timeout = 5000")
const schemaVersion = readdirSync(path.join(repo, "packages/core/src/database/migration")).filter((name) => /^\d{14}_/.test(name)).toSorted().at(-1)!.slice(0, 14)
const latest = db.query<{ id: string }, []>("SELECT id FROM harness_version ORDER BY id DESC LIMIT 1").get()
const row = (kind: string, what: string, why: string, snapshot: string) => {
  const latest = db.query<{ id: string }, []>("SELECT id FROM harness_version ORDER BY id DESC LIMIT 1").get()
  const id = `hv_${String(latest ? Number(latest.id.slice(3)) + 1 : 0).padStart(4, "0")}`
  db.query("INSERT INTO harness_version (id, parent, kind, what, why, made_by, snapshot, status, time_created) VALUES (?, ?, ?, ?, ?, 'you', ?, 'kept', ?)").run(id, latest?.id ?? null, kind, what, why, snapshot, Date.now())
  return id
}

if (command === "capture" && target) {
  const id = row("code", `Version captured at ${target}`, latest ? "captured by hand" : "hv_0000: the state /rollback factory returns to", target)
  const configFiles = [".config/opencode/opencode.json", ".config/opencode/opencode.jsonc"].map((file) => path.join(os.homedir(), file)).filter(existsSync)
  const manifest = await HarnessVersion.capture({ id, root, repo, commit: target, home, configFiles, state: { registry: { skills: [], mcp: [], plugins: [] }, flags: {}, schemaVersion } })
  console.log(`${id} captured at ${manifest.commit.slice(0, 10)}: ${Object.keys(manifest.files).length} files, read-only, in ${path.join(root, id)}`)
} else if (command === "rollback" && target) {
  const id = target === "factory" ? ((await HarnessVersion.factoryID(root)) ?? "hv_0000") : target
  const verified = await HarnessVersion.verify(root, id, repo)
  if (!verified.ok) {
    console.error(`${id} cannot be used:\n${verified.problems.map((problem) => `  ${problem}`).join("\n")}`)
    process.exit(1)
  }
  console.log(`${id}: commit ${verified.manifest.commit.slice(0, 10)}, ${Object.keys(verified.manifest.files).length} files verified, config ${Object.values(verified.manifest.config).join(", ") || "none"}`)
  const saved = (await Bun.file(path.join(root, id, "state.json")).json()) as { readonly schemaVersion: string }
  const newer = saved.schemaVersion < schemaVersion
  const copy = newer ? await DatabaseSnapshot.usable(dbFile, saved.schemaVersion) : undefined
  if (newer && !(copy && rest.includes("--with-database"))) {
    console.error(`${id} cannot read the database as it is now (schema ${schemaVersion}, the version knows ${saved.schemaVersion}).`)
    console.error(copy ? `A copy from ${new Date(copy.at).toLocaleString()} fits. Conversations since then stay in the present database, which is kept but not shown. To use the copy: stop OpenCode, then run this again with --with-database --yes` : "No copy from before the update fits, so it cannot be used.")
    process.exit(1)
  }
  if (!rest.includes("--yes")) {
    if (copy) console.log(`The database copy from ${new Date(copy.at).toLocaleString()} will be put in place; the present one is kept.`)
    console.log("Sessions, memory and chain folders stay as they are. Run again with --yes to apply.")
    process.exit(0)
  }
  let aside: string | undefined
  if (copy) {
    // Leaving WAL needs every other connection gone, and it writes the log back into the one file that is moved.
    const mode = (() => {
      try {
        return db.query<{ journal_mode: string }, []>("PRAGMA journal_mode = DELETE").get()?.journal_mode
      } catch {
        return undefined
      }
    })()
    if (mode !== "delete") {
      console.error("OpenCode still has the database open. Stop it (opencode service stop, and close its windows), then run this again. Nothing was changed.")
      process.exit(1)
    }
    db.close()
    aside = await DatabaseSnapshot.swap(dbFile, copy)
    db = new Database(dbFile)
  }
  const result = await HarnessVersion.rollback({
    id,
    root,
    repo,
    home,
    schemaVersion: copy ? copy.schema : schemaVersion,
    activate: async ({ ref }) => {
      const code = await Bun.spawn(["bun", path.join(home, "revive.ts"), "activate", repo, ref, `rollback to ${id}`], { env: { ...process.env, OPENCODE_HARNESS_HOME: home }, stdout: "inherit", stderr: "inherit" }).exited
      if (code !== 0) throw new Error(`revive.ts activate exited ${code}`)
    },
  })
  if (!result.ok) {
    if (aside) {
      db.close()
      renameSync(aside, dbFile)
    }
    console.error(`nothing changed that was not put back:\n${result.problems.map((problem) => `  ${problem}`).join("\n")}`)
    process.exit(1)
  }
  console.log(`${row("rollback", `Rolled back to ${id}`, "rollback by hand", id)} recorded; ${result.restored} home files restored, commit ${result.commit.slice(0, 10)} is live. Restart the service: opencode service restart`)
  if (aside) console.log(`The database from before this rollback is kept at ${aside}`)
} else if (command === "disk") {
  const sizes = await HarnessVersion.usage(root)
  const mb = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(1)} MB`
  for (const item of sizes) console.log(`${item.id}  ${mb(item.bytes)}`)
  const free = await HarnessVersion.disk(root)
  console.log(`total ${mb(sizes.reduce((sum, item) => sum + item.bytes, 0))}; free ${mb(free.free)}${free.low ? " (LOW)" : ""}`)
} else if (command === "gc") {
  const flag = process.argv.indexOf("--keep")
  const keep = flag === -1 ? undefined : Number(process.argv[flag + 1])
  const plan = await HarnessVersion.gcPlan({ root, ...(keep === undefined ? {} : { keep }) })
  console.log(`keep: ${plan.keep.map((item) => item.id).join(", ") || "none"}`)
  console.log(plan.prune.length === 0 ? "nothing to remove" : `remove: ${plan.prune.map((item) => `${item.id} (${(item.bytes / 1024 ** 2).toFixed(1)} MB)`).join(", ")}`)
  if (plan.prune.length > 0 && !process.argv.includes("--yes")) console.log("Run again with --yes to remove them. Database rows stay as history.")
  if (plan.prune.length > 0 && process.argv.includes("--yes")) console.log(`removed: ${(await HarnessVersion.gc({ root, repo, ...(keep === undefined ? {} : { keep }) })).join(", ")}`)
} else {
  console.error("usage: bun scripts/harness-version.ts capture <commit> | rollback <hv_N|factory> [--with-database] [--yes] | disk | gc [--keep N] [--yes]")
  process.exit(2)
}
