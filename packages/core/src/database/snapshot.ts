export * as DatabaseSnapshot from "./snapshot.js"

import fs from "node:fs/promises"
import path from "node:path"

/**
 * The database as it was before an update changed its schema, so that the older version can still be used. The newest few
 * are kept in `before-update/` beside the database.
 */
export const KEEP = 2

const folder = (database: string) => path.join(path.dirname(database), "before-update")
const NAME = /^(.+)\.schema-(\d{14})\.db$/

export interface Snapshot {
  readonly file: string
  /** The newest migration the database had. */
  readonly schema: string
  readonly at: number
}

/** Newest first. */
export const list = async (database: string): Promise<ReadonlyArray<Snapshot>> => {
  const names = await fs.readdir(folder(database)).catch(() => [] as string[])
  const found = await Promise.all(
    names.flatMap((name) => {
      const match = NAME.exec(name)
      if (match?.[1] !== path.basename(database, ".db")) return []
      const file = path.join(folder(database), name)
      return [fs.stat(file).then((stat): Snapshot => ({ file, schema: match[2]!, at: stat.mtimeMs }))]
    }),
  )
  return found.toSorted((a, b) => b.at - a.at)
}

/** `copyInto` writes a consistent copy of the open database to a file that does not exist yet (`VACUUM INTO`). */
export const take = async (database: string, applied: ReadonlyArray<string>, copyInto: (file: string) => Promise<unknown>) => {
  const schema = applied.toSorted().at(-1)?.slice(0, 14)
  if (!schema || !/^\d{14}$/.test(schema)) return undefined
  // It holds every conversation, so only its owner may open the folder.
  await fs.mkdir(folder(database), { recursive: true, mode: 0o700 })
  const file = path.join(folder(database), `${path.basename(database, ".db")}.schema-${schema}.db`)
  const partial = `${file}.${process.pid}.partial`
  await fs.rm(partial, { force: true })
  await copyInto(partial).catch(async (error) => {
    await fs.rm(partial, { force: true })
    throw error
  })
  await fs.chmod(partial, 0o600)
  await fs.rename(partial, file)
  await Promise.all((await list(database)).slice(KEEP).map((old) => fs.rm(old.file, { force: true })))
  return file
}

/** The newest copy that code of `schema` can read. */
export const usable = async (database: string, schema: string) => (await list(database)).find((item) => item.schema <= schema)

/**
 * Puts a copy in the database's place. The present one is moved aside, never deleted. The caller has made sure that nothing
 * has the database open and that its log is written back. Returns where the present one went.
 */
export const swap = async (database: string, snapshot: Snapshot) => {
  const aside = path.join(folder(database), `${path.basename(database, ".db")}.replaced-${Date.now()}.db`)
  const incoming = `${database}.incoming`
  await fs.copyFile(snapshot.file, incoming)
  await fs.chmod(incoming, 0o600)
  await fs.rename(database, aside)
  await fs.rename(incoming, database)
  return aside
}
