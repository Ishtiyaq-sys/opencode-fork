// The pre-boot step of a backup restore (`§9.4`). The trusted interface only records which backup to restore; the
// restore itself happens here, at the next start, before anything opens the database, and only when no other OpenCode
// process is running on the same data. It verifies the backup, takes a safety backup, swaps each part in, and removes
// again the rows of projects forgotten since; the server records the outcome in the audit log once it starts.
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import os from "node:os"
import path from "node:path"
import { BackupFiles } from "@opencode/server/restore"
import { Global } from "@opencode/util/global"
import { databasePath } from "./database-path"

const harnessHome = () => {
  const configured = process.env.OPENCODE_HARNESS_HOME
  return configured && path.isAbsolute(configured) ? configured : path.join(os.homedir(), ".opencode-harness")
}

const alive = (pid: number) => {
  // `kill(pid, 0)` only asks whether the process exists.
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Every OpenCode process registers itself, so a restore never swaps the data under another running one. */
export const register = (home: string) => {
  const live = path.join(home, "control", "live")
  mkdirSync(live, { recursive: true, mode: 0o700 })
  const mine = path.join(live, `${process.pid}.json`)
  writeFileSync(mine, JSON.stringify({ pid: process.pid, at: Date.now() }), { mode: 0o600 })
  process.on("exit", () => rmSync(mine, { force: true }))
}

export const othersRunning = (home: string) => {
  const live = path.join(home, "control", "live")
  const entries = existsSync(live) ? readdirSync(live) : []
  return entries.some((name) => {
    const pid = (() => {
      try {
        return Number((JSON.parse(readFileSync(path.join(live, name), "utf8")) as { readonly pid?: unknown }).pid)
      } catch {
        return Number.NaN
      }
    })()
    if (!Number.isInteger(pid) || pid === process.pid) return false
    if (!alive(pid)) {
      rmSync(path.join(live, name), { force: true })
      return false
    }
    return true
  })
}

/** Whether a restore waits for the next start; if so, this process no longer holds it back. For a command that only waits. */
export const stepAsideForRestore = (home = harnessHome()) => {
  if (!existsSync(BackupFiles.pendingFile(home))) return false
  rmSync(path.join(home, "control", "live", `${process.pid}.json`), { force: true })
  return true
}

const defaultPlaces = (home: string): BackupFiles.Places => {
  const database = databasePath(Global.Path.data)
  return { home, data: Global.Path.data, config: Global.Path.config, ...(database === ":memory:" ? {} : { database }) }
}

/** The restore lock: taken with O_EXCL, so two starts never restore at once and a start never opens data mid-swap. */
const lockFile = (home: string) => path.join(home, "control", "restore.lock")

const takeLock = (home: string) => {
  mkdirSync(path.dirname(lockFile(home)), { recursive: true, mode: 0o700 })
  // `wx` fails when the file exists: that is the lock.
  try {
    closeSync(openSync(lockFile(home), "wx", 0o600))
    writeFileSync(lockFile(home), String(process.pid))
    return true
  } catch {
    return false
  }
}

const lockHolder = (home: string) => {
  const pid = (() => {
    try {
      return Number(readFileSync(lockFile(home), "utf8"))
    } catch {
      return Number.NaN
    }
  })()
  return Number.isInteger(pid) && alive(pid) ? pid : undefined
}

/** Waits while another start holds the restore lock (it is swapping the data), up to a few minutes. */
const waitForLock = async (home: string) => {
  const deadline = Date.now() + 5 * 60 * 1000
  while (existsSync(lockFile(home)) && Date.now() < deadline) {
    const holder = lockHolder(home)
    const fresh = Date.now() - (statSync(lockFile(home), { throwIfNoEntry: false })?.mtimeMs ?? 0) < 5000
    // A lock whose holder is gone (and is not being written this instant) is stale.
    if (holder === undefined && !fresh) rmSync(lockFile(home), { force: true })
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

export const run = async (home = harnessHome(), places: BackupFiles.Places = defaultPlaces(home)) => {
  await waitForLock(home)
  if (!existsSync(BackupFiles.pendingFile(home))) return undefined
  if (!takeLock(home)) {
    await waitForLock(home)
    return undefined
  }
  const result = await (async () => {
    if (othersRunning(home)) {
      process.stderr.write(
        "A backup restore waits until every other OpenCode window and background service is closed.\n",
      )
      return undefined
    }
    return BackupFiles.applyPending(places, {
      tombstones: await BackupFiles.readTombstones(BackupFiles.tombstoneFile(home)),
    })
  })().finally(() => rmSync(lockFile(home), { force: true }))
  if (result)
    process.stderr.write(
      result.ok
        ? `Restored backup ${result.id} (safety backup ${result.safetyBackup}).\n`
        : `Backup ${result.id} was not restored: ${result.problems.slice(0, 3).join("; ")}\n`,
    )
  return result
}

if (!process.env.OPENCODE_RESTORE_PREBOOT_SKIP) {
  const home = harnessHome()
  // Registered first, so a restore another start is about to run sees this process and waits.
  register(home)
  await run(home).catch((error: unknown) =>
    process.stderr.write(
      `The backup restore stopped part-way (${String(error)}). It continues at the next start; the old folders are kept beside the restored ones until it finishes.\n`,
    ),
  )
}
