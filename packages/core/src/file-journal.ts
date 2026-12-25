export * as FileJournal from "./file-journal.js"

import { createHash, randomUUID } from "crypto"
import fs from "fs/promises"
import path from "path"

/**
 * Write-ahead undo information for whole-file writes (`CH-41`, `CH-76`). Before a file is overwritten its old text is
 * saved under its hash and a `started` line is appended; once the write is done a `settled` line follows. A `started` with
 * no `settled` is a write whose outcome is unknown, for the restart note to report instead of re-running it.
 */

export interface Entry {
  readonly id: string
  readonly state: "started" | "settled" | "reported"
  readonly at: number
  readonly path?: string
  /** Hash of the text before the write; null when the file did not exist. */
  readonly before?: string | null
  /** Hash of the text after the write, on the `settled` line; null when the file no longer exists. */
  readonly after?: string | null
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex")
const log = (dir: string) => path.join(dir, "journal.jsonl")
const objects = (dir: string) => path.join(dir, "objects")

const append = async (dir: string, entry: Entry) => {
  await fs.mkdir(dir, { recursive: true })
  await fs.appendFile(log(dir), `${JSON.stringify(entry)}\n`)
}

const read = async (dir: string): Promise<ReadonlyArray<Entry>> =>
  (await fs.readFile(log(dir), "utf8").catch(() => ""))
    .split("\n")
    .flatMap((line) => {
      try {
        return line === "" ? [] : [JSON.parse(line) as Entry]
      } catch {
        // A line torn by a crash mid-append is skipped; every earlier line is still good.
        return []
      }
    })

/** Saves the old text and records that a write is starting. Returns the entry id. */
export const begin = async (dir: string, file: string, before: string | undefined) => {
  const id = randomUUID()
  const beforeHash = before === undefined ? null : hash(before)
  if (before !== undefined) {
    await fs.mkdir(objects(dir), { recursive: true })
    await fs.writeFile(path.join(objects(dir), beforeHash!), before, { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error
    })
  }
  await append(dir, { id, state: "started", at: Date.now(), path: file, before: beforeHash })
  return id
}

/** `after` is the file's text once the change is done, or undefined when the change left no file. */
export const settle = (dir: string, id: string, after: string | undefined) =>
  append(dir, { id, state: "settled", at: Date.now(), after: after === undefined ? null : hash(after) })

/** Writes that started and never settled and were not yet reported: their outcome is unknown. */
export const unsettled = async (dir: string) => {
  const entries = await read(dir)
  const closed = new Set(entries.filter((entry) => entry.state !== "started").map((entry) => entry.id))
  return entries.filter((entry) => entry.state === "started" && !closed.has(entry.id))
}

/** Marks entries as told to the model once, so a restart note does not repeat them on every boot. */
export const report = async (dir: string, ids: ReadonlyArray<string>) => {
  for (const id of ids) await append(dir, { id, state: "reported", at: Date.now() })
}

/**
 * Puts the old text back, but never over a change someone else made since: the file must still hold exactly what the
 * journaled write left. Returns why when it did not restore.
 */
export const undo = async (dir: string, id: string): Promise<{ readonly restored: true } | { readonly restored: false; readonly reason: string }> => {
  const entries = await read(dir)
  const started = entries.find((entry) => entry.id === id && entry.state === "started")
  const settled = entries.find((entry) => entry.id === id && entry.state === "settled")
  if (!started?.path) return { restored: false, reason: "no such journal entry" }
  if (!settled) return { restored: false, reason: "the write never settled, so what the file holds is unknown" }
  const current = await fs.readFile(started.path, "utf8").catch(() => undefined)
  if ((current === undefined ? null : hash(current)) !== settled.after)
    return { restored: false, reason: "the file changed after that write; nothing was overwritten" }
  if (current === undefined && started.before === null) return { restored: true }
  if (started.before === null || started.before === undefined) {
    await fs.rm(started.path)
    return { restored: true }
  }
  await fs.writeFile(started.path, await fs.readFile(path.join(objects(dir), started.before), "utf8"))
  return { restored: true }
}
