export * as ControlAudit from "./audit.js"

import fs from "node:fs/promises"
import path from "node:path"
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { Context, Effect, Layer, Semaphore } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import type { Control } from "@opencode/schema/control"
import { OrchestrationHome } from "../orchestration/home.js"

/**
 * The tamper-evident audit log (`§9.8`): one line per operator action (stops, halts, backups, restores, imports,
 * forgetting, offline changes). Each line carries the hash of the line before it and an HMAC with a key kept beside the
 * log (owner-only), and a separate head file names the last line, so an edit, a deleted line or a cut tail is found by
 * `verify`. It is evidence for the person, not a lock: whoever holds the key can rewrite it, and verify says what broke.
 */

export interface Interface {
  readonly append: (action: string, detail: string) => Effect.Effect<Control.AuditEntry>
  readonly list: (input?: { readonly limit?: number }) => Effect.Effect<ReadonlyArray<Control.AuditEntry>>
  readonly verify: Effect.Effect<Control.AuditCheck>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ControlAudit") {}

interface Line extends Control.AuditEntry {
  readonly prev: string
}

const GENESIS = "0".repeat(64)

export const files = (home = OrchestrationHome.dir()) => {
  const dir = path.join(home, "control")
  return { dir, log: path.join(dir, "audit.log"), key: path.join(dir, "audit.key"), head: path.join(dir, "audit.head") }
}

const digest = (key: Buffer, line: Omit<Line, "hash">) =>
  createHmac("sha256", key)
    .update(JSON.stringify([line.sequence, line.at, line.action, line.detail, line.prev]))
    .digest("hex")

const same = (a: string, b: string) => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

const keyOf = async (file: string) => {
  const existing = await fs.readFile(file).catch(() => undefined)
  if (existing && existing.length >= 32) return existing
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const key = randomBytes(32)
  // `wx`: two writers never both create a key; the loser reads the winner's.
  await fs.writeFile(file, key, { mode: 0o600, flag: "wx" }).catch(() => undefined)
  return fs.readFile(file)
}

const parse = (text: string) =>
  text
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      // A damaged line reads as missing fields, which verify reports at its place.
      try {
        return JSON.parse(line) as Partial<Line>
      } catch {
        return {} as Partial<Line>
      }
    })

/** Checks the chain, every HMAC and the head. Pure over the inputs so the launcher-free tests can drive it. */
export const check = (key: Buffer, text: string, head: string | undefined): Control.AuditCheck => {
  const lines = parse(text)
  const state = { prev: GENESIS, sequence: 0 }
  const heads = new Set<string>()
  for (const [index, line] of lines.entries()) {
    const at = index + 1
    if (
      typeof line.sequence !== "number" ||
      typeof line.hash !== "string" ||
      typeof line.prev !== "string" ||
      typeof line.action !== "string" ||
      typeof line.detail !== "string" ||
      typeof line.at !== "number"
    )
      return { ok: false, entries: lines.length, brokenAt: at, problem: "a line is damaged" }
    if (line.sequence !== state.sequence + 1)
      return { ok: false, entries: lines.length, brokenAt: at, problem: "a line is missing or out of order" }
    if (line.prev !== state.prev)
      return { ok: false, entries: lines.length, brokenAt: at, problem: "the chain is broken here" }
    if (!same(digest(key, line as Line), line.hash))
      return { ok: false, entries: lines.length, brokenAt: at, problem: "a line was changed" }
    state.prev = line.hash
    state.sequence = line.sequence
    heads.add(`${line.sequence}:${line.hash}`)
  }
  const recorded = head?.trim()
  // A head one or more lines behind is a crash between writing a line and its head (every line still verifies);
  // a head naming a line that is not there means lines were cut off the end.
  if (recorded && recorded !== `${state.sequence}:${state.prev}` && !heads.has(recorded))
    return {
      ok: false,
      entries: lines.length,
      brokenAt: state.sequence + 1,
      problem: "lines after the last one shown were removed",
    }
  if (!recorded && lines.length > 0) return { ok: false, entries: lines.length, problem: "the head record is missing" }
  return { ok: true, entries: lines.length }
}

/** A lock file shared by every process writing the log, so two appends never fork the chain. */
const locked = async <A>(file: string, body: () => Promise<A>): Promise<A> => {
  const deadline = Date.now() + 10_000
  for (;;) {
    const handle = await fs.open(file, "wx", 0o600).catch(() => undefined)
    if (handle) {
      await handle.writeFile(String(process.pid))
      await handle.close()
      return body().finally(() => fs.rm(file, { force: true }))
    }
    // A lock older than a few seconds was left by a process that died mid-append.
    const stat = await fs.stat(file).catch(() => undefined)
    // The stale age is under the wait, so a waiter always outlives a dead holder's lock instead of giving up first.
    if (!stat || Date.now() - stat.mtimeMs > 5_000) await fs.rm(file, { force: true })
    if (Date.now() > deadline) throw new Error("the audit log stayed locked by another process")
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

export const makeLayer = (home: () => string = OrchestrationHome.dir) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const lock = yield* Semaphore.make(1)
      const append = (action: string, detail: string) =>
        lock.withPermit(
          Effect.promise(async () => {
            const where = files(home())
            await fs.mkdir(where.dir, { recursive: true, mode: 0o700 })
            return locked(`${where.log}.lock`, async () => {
              const key = await keyOf(where.key)
              const text = await fs.readFile(where.log, "utf8").catch(() => "")
              const last = parse(text).at(-1)
              const body = {
                sequence: (last?.sequence ?? 0) + 1,
                at: Date.now(),
                action,
                detail: detail.slice(0, 2000),
                prev: last?.hash ?? GENESIS,
              }
              const line: Line = { ...body, hash: digest(key, body) }
              await fs.appendFile(where.log, `${JSON.stringify(line)}\n`, { mode: 0o600 })
              const temporary = `${where.head}.${process.pid}.tmp`
              await fs.writeFile(temporary, `${line.sequence}:${line.hash}`, { mode: 0o600 })
              await fs.rename(temporary, where.head)
              return { sequence: line.sequence, at: line.at, action: line.action, detail: line.detail, hash: line.hash }
            })
          }),
        )
      const list = (input?: { readonly limit?: number }) =>
        Effect.promise(async () =>
          parse(await fs.readFile(files(home()).log, "utf8").catch(() => ""))
            .filter((line): line is Line => typeof line.sequence === "number")
            .slice(-(input?.limit ?? 100))
            .reverse()
            .map((line) => ({
              sequence: line.sequence,
              at: line.at,
              action: line.action,
              detail: line.detail,
              hash: line.hash,
            })),
        )
      const verify = Effect.promise(async () => {
        const where = files(home())
        const key = await fs.readFile(where.key).catch(() => undefined)
        const text = await fs.readFile(where.log, "utf8").catch(() => "")
        if (!key)
          return text.trim().length === 0
            ? { ok: true, entries: 0 }
            : { ok: false, entries: parse(text).length, problem: "the audit key is missing" }
        return check(key, text, await fs.readFile(where.head, "utf8").catch(() => undefined))
      })
      return Service.of({ append, list, verify })
    }),
  )

export const layer = makeLayer()

export const node = makeGlobalNode({ service: Service, layer, deps: [] })
