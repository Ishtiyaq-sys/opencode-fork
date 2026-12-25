export * as ControlDatabaseCheck from "./database-check.js"

import path from "node:path"

/**
 * SQLite's own checks read the whole file and answer only when they are done. On the server's thread a database of a few gigabytes
 * froze every request for a minute, so they run in a worker with its own read-only connection.
 */

export interface Result {
  readonly integrity: ReadonlyArray<string>
  readonly orphans: ReadonlyArray<Record<string, unknown>>
}
interface Stored extends Result {
  readonly at: number
  readonly tookMs: number
}

const DAY = 24 * 60 * 60 * 1000
/** A check slower than this is reused for a day; a quick one is run every time it is asked for. */
const SLOW_MS = 2_000
/** How long a page waits for a running check before it is told that there is no answer yet. */
const PATIENCE_MS = 1_000

const SOURCE = `
const { Database } = require("bun:sqlite")
self.onmessage = (event) => {
  try {
    const db = new Database(event.data, { readonly: true })
    const integrity = db.query("PRAGMA quick_check").all().map((row) => String(Object.values(row)[0]))
    const orphans = db.query("PRAGMA foreign_key_check").all()
    db.close()
    self.postMessage({ integrity, orphans })
  } catch (error) {
    self.postMessage({ failed: String(error) })
  }
}
`

const scan = (file: string) => {
  const url = URL.createObjectURL(new Blob([SOURCE], { type: "application/javascript" }))
  const worker = new Worker(url)
  worker.unref()
  return new Promise<Result>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<Result | { readonly failed: string }>) =>
      "failed" in event.data ? reject(new Error(event.data.failed)) : resolve(event.data)
    worker.onerror = (event) => reject(new Error(event.message))
    worker.postMessage(file)
  }).finally(() => {
    worker.terminate()
    URL.revokeObjectURL(url)
  })
}

export const make = (input: { readonly file: string; readonly folder: () => string }) => {
  const record = () => path.join(input.folder(), "database-check.json")
  let last: Promise<Stored | undefined> | undefined
  let running: Promise<Stored> | undefined

  const fresh = () =>
    (running ??= (async () => {
      const started = Date.now()
      const found = { ...(await scan(input.file)), at: started, tookMs: Date.now() - started }
      last = Promise.resolve(found)
      if (found.tookMs > SLOW_MS) await Bun.write(record(), JSON.stringify(found), { mode: 0o600 }).catch(() => undefined)
      return found
    })().finally(() => (running = undefined)))

  /** What is known without making anyone wait: this check if it is quick, else the last one, else nothing yet. */
  const known = async (): Promise<Stored | undefined> => {
    last ??= Bun.file(record()).json().then((value) => value as Stored, () => undefined)
    const before = await last
    if (before && before.tookMs > SLOW_MS && Date.now() - before.at < DAY) return before
    return Promise.race([fresh().catch(() => before), Bun.sleep(PATIENCE_MS).then(() => before)])
  }

  return { fresh, known }
}
