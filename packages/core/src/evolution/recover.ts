#!/usr/bin/env bun
/**
 * The independent recovery launcher (`§8.15`). It starts a retained release even when the primary OpenCode cannot start.
 * Self-contained on purpose (Bun and Node built-ins only) and installed read-only into the harness home by the release
 * controller, so nothing in a broken release can break it.
 *
 *   bun ~/.opencode-harness/recover.ts list
 *   bun ~/.opencode-harness/recover.ts check <release>
 *   bun ~/.opencode-harness/recover.ts run <release> [-- arguments for opencode]
 *
 * It reads the controller's index (`evolution/releases/inventory.json`), refuses a release whose retained build is gone,
 * and refuses one that cannot read the database as it is now (a migration since that release that is not an expansion).
 * It never changes the database, the stable checkout or the supervisor's slots.
 */
import { Database } from "bun:sqlite"
import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

export interface Entry {
  readonly id: string
  readonly status: "current" | "retained" | "pruned"
  readonly sourceCommit: string
  readonly folder: string
  readonly entry: string
  readonly migrations: ReadonlyArray<string>
  /** The retained build's content hash when it was retained. */
  readonly hash: string
  readonly at: number
}

export interface Index {
  readonly version: 1
  /** Grows with every index the controller writes. */
  readonly sequence?: number
  readonly database?: string
  /** How each migration known when the index was written affects older code. */
  readonly migrations: Readonly<Record<string, "expand" | "contract" | "imperative" | "unknown">>
  readonly releases: ReadonlyArray<Entry>
  /** HMAC of the rest under the engine's key. */
  readonly seal?: string
}

const home = () => {
  const configured = process.env.OPENCODE_HARNESS_HOME
  if (configured === undefined) return path.join(os.homedir(), ".opencode-harness")
  if (!path.isAbsolute(configured)) throw new Error(`OPENCODE_HARNESS_HOME must be an absolute path, got ${JSON.stringify(configured)}`)
  return configured
}
/** The controller's releases folder (the test can point elsewhere); the engine's key sits beside it. */
export const releasesDir = (harnessHome = home()) => process.env.OPENCODE_RECOVER_RELEASES ?? path.join(harnessHome, "evolution", "releases")
export const indexFile = (harnessHome = home()) => path.join(releasesDir(harnessHome), "inventory.json")

/** Whether the index is exactly what the controller sealed. */
export const sealed = async (index: Index, keyFile = path.join(path.dirname(releasesDir()), "snapshot.key")) => {
  const key = await fs.readFile(keyFile).catch(() => undefined)
  if (!key || !index.seal) return false
  const { seal, ...body } = index
  const expected = Buffer.from(createHmac("sha256", key).update(JSON.stringify(body)).digest("hex"))
  const actual = Buffer.from(seal)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/** A stored sequence number, or 0 when the text is missing, unreadable or not a finite non-negative number. */
export const readSequence = (text: string | undefined) => {
  const parsed = (() => {
    if (text === undefined) return undefined
    // An unreadable file reads as "nothing seen", never as a crash of the launcher.
    try {
      return JSON.parse(text) as { readonly sequence?: unknown }
    } catch {
      return undefined
    }
  })()
  const value = parsed?.sequence
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0
}

/**
 * The newest index sequence this launcher has seen: an older (replayed) index is refused even with a valid seal. The
 * controller numbers indexes from the clock and never below the last number, so a lost or rolled-back inventory cannot
 * leave the launcher refusing every new index. The state is replaced atomically.
 */
export const fresh = async (index: Index, stateFile = path.join(path.dirname(releasesDir()), "recover.state.json")) => {
  const seen = readSequence(await fs.readFile(stateFile, "utf8").catch(() => undefined))
  const sequence = typeof index.sequence === "number" && Number.isFinite(index.sequence) ? index.sequence : 0
  if (sequence < seen) return false
  if (sequence > seen) {
    const temporary = `${stateFile}.${process.pid}.tmp`
    await fs.writeFile(temporary, JSON.stringify({ sequence }), { mode: 0o600 })
    await fs.rename(temporary, stateFile)
  }
  return true
}

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")
/** The same content hash the controller records (kept in step with `EvolutionInventory.hashBuild`). */
export const hashBuild = async (folder: string) => {
  const lines: string[] = []
  const walk = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(path.join(folder, dir), { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const relative = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(relative)
        continue
      }
      if (entry.isSymbolicLink()) {
        lines.push(`${relative}\0link\0${await fs.readlink(path.join(folder, relative)).catch(() => "")}`)
        continue
      }
      if (!entry.isFile()) continue
      const full = path.join(folder, relative)
      const stat = await fs.stat(full)
      lines.push(relative.split(path.sep).includes("node_modules") ? `${relative}\0${stat.size}` : `${relative}\0${stat.size}\0${sha(await fs.readFile(full))}`)
    }
  }
  await walk("")
  return sha(lines.join("\n"))
}

export const readIndex = async (file = indexFile()): Promise<Index | undefined> =>
  fs.readFile(file, "utf8").then(
    (text) => JSON.parse(text) as Index,
    () => undefined,
  )

/** Why `entry` cannot run now, or an empty list. */
export const problems = async (index: Index, entry: Entry, root = releasesDir()) => {
  const found: string[] = []
  const inside = path.resolve(entry.folder).startsWith(`${path.resolve(root)}${path.sep}`)
  if (!inside) found.push(`the build of ${entry.id} is not in the releases folder`)
  if (entry.status === "pruned" || !existsSync(path.join(entry.folder, entry.entry))) found.push(`the retained build of ${entry.id} is gone`)
  else if (inside && (await hashBuild(entry.folder)) !== entry.hash) found.push(`the retained build of ${entry.id} changed since it was retained`)
  if (index.database && existsSync(index.database)) {
    const journal = (() => {
      try {
        const db = new Database(index.database, { readonly: true })
        const rows = db.query("SELECT id FROM migration").all() as ReadonlyArray<{ readonly id: string }>
        db.close()
        return rows.map((row) => row.id)
      } catch {
        return undefined
      }
    })()
    if (!journal) found.push("the database could not be read to check compatibility")
    const known = new Set(entry.migrations)
    for (const id of journal ?? []) {
      if (known.has(id)) continue
      const kind = index.migrations[id] ?? "unknown"
      if (kind !== "expand") found.push(`the database has migration ${id} (${kind}), which ${entry.id} predates and cannot safely read past`)
    }
  }
  return found
}

async function main(argv: ReadonlyArray<string>) {
  const index = await readIndex()
  if (!index) {
    console.error("No release inventory yet: nothing has been released through /evolve on this machine.")
    process.exitCode = 1
    return
  }
  if (!(await sealed(index))) {
    console.error("The release inventory was changed outside OpenCode, so it is not trusted; nothing was started.")
    process.exitCode = 1
    return
  }
  if (!(await fresh(index))) {
    console.error("The release inventory is older than one this launcher has already seen (an old copy was put back), so it is not trusted; nothing was started.")
    process.exitCode = 1
    return
  }
  const command = argv[0]
  if (command === "list") {
    for (const entry of [...index.releases].sort((a, b) => b.at - a.at)) {
      const issues = await problems(index, entry)
      console.log(`${entry.id}  ${entry.status.padEnd(8)}  ${entry.sourceCommit.slice(0, 12)}  ${new Date(entry.at).toISOString()}  ${issues.length === 0 ? "can run" : issues.join("; ")}`)
    }
    return
  }
  const entry = index.releases.find((item) => item.id === argv[1])
  if ((command === "check" || command === "run") && !entry) {
    console.error(`No retained release ${argv[1] ?? "(none given)"}; list them with: recover.ts list`)
    process.exitCode = 1
    return
  }
  if (command === "check" && entry) {
    const issues = await problems(index, entry)
    console.log(issues.length === 0 ? `${entry.id} can run on the current database` : issues.join("\n"))
    process.exitCode = issues.length === 0 ? 0 : 1
    return
  }
  if (command === "run" && entry) {
    const issues = await problems(index, entry)
    if (issues.length > 0) {
      console.error(`${entry.id} cannot run now:\n${issues.join("\n")}`)
      process.exitCode = 1
      return
    }
    const separator = argv.indexOf("--")
    const args = separator >= 0 ? argv.slice(separator + 1) : []
    const child = Bun.spawn(["bun", "run", "--cwd", path.join(entry.folder, path.dirname(path.dirname(entry.entry))), path.join("src", path.basename(entry.entry)), ...args], {
      stdio: ["inherit", "inherit", "inherit"],
      env: { ...process.env, OPENCODE_RECOVERY_RELEASE: entry.id },
    })
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal))
    process.exitCode = await child.exited
    return
  }
  console.error("usage: recover.ts list | check <release> | run <release> [-- arguments]")
  process.exitCode = 2
}

if (import.meta.main) await main(process.argv.slice(2))
