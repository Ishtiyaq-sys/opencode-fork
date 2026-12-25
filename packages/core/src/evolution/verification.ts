export * as EvolutionVerification from "./verification.js"

import fs from "node:fs/promises"
import { existsSync, readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash, randomUUID } from "node:crypto"
import { desc, eq } from "drizzle-orm"
import { Cause, Context, Effect, Exit, Layer, Schema, Stream } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Database as Sqlite } from "bun:sqlite"
import { Evolution } from "@opencode/schema/evolution"
import { Global } from "@opencode/util/global"
import { Bus } from "../bus.js"
import { Database } from "../database/database.js"
import { RuntimeScheduler } from "../runtime/scheduler.js"
import { EvolutionCandidate } from "./candidate.js"
import { EvolutionDevelopment } from "./development.js"
import { EvolutionMissions } from "./mission.js"
import { EvolutionRuntime } from "./runtime.js"
import { EvolutionSnapshot } from "./snapshot.js"
import { EvolutionVerificationTable } from "./sql.js"
import { EvolutionSupplyChain } from "./supply-chain.js"

/**
 * `§8.10`: candidate verification by the trusted engine, against the actual candidate tree, never an earlier commit, a
 * fixture or the stable executable. Every command is recorded (command, folder, exit, duration, output tail) with the
 * candidate commit, its exact tree and a build hash (tree plus lockfile) and the environment it ran in. A report is
 * fresh only while the candidate still has that tree: any code, configuration, dependency or schema change makes it
 * stale. Checks:
 *
 * - typecheck, unit and integration tests of the changed packages, regression tests of the packages that depend on
 *   them (automated regression selection), build validation (frozen install, CLI launch), dependency changes;
 * - a real terminal run of the candidate CLI (under `script`, a pseudo-terminal), app connectivity (the candidate's
 *   server and client suites), protocol compatibility (no operation of the base OpenAPI document removed);
 * - model-driven acceptance of every contract criterion and an adversarial attempt to break them, and an independent
 *   code review, each by a fresh read-only stable session;
 * - security: the candidate's own firewall, permission and injection suites when security-sensitive code changed,
 *   protected-root enforcement (the candidate's firewall suite) and the sandbox itself (a probe that must fail to
 *   write the stable checkout and the person's home);
 * - a migration rehearsal of the candidate's migrations against a decrypted copy of the stable database backup, run
 *   with no network in a sealed folder, with integrity and foreign-key checks, and session preservation (every
 *   session still there and readable);
 * - performance: startup of the candidate CLI against the stable checkout's, measured the same way;
 * - test integrity: removed assertions, new skips or focused tests, deleted tests and changed baseline fixtures; and
 *   mutation testing of the changed lines (mutants the tests do not kill; a survivor in security-sensitive code fails).
 */

export class RefusedError extends Schema.TaggedError<RefusedError>()("EvolutionVerification.RefusedError", { reason: Schema.String }) {}

export interface Interface {
  /** Starts a verification of the candidate as it is now (a background `verification` operation). */
  readonly verify: (input: { readonly id: string; readonly origin: EvolutionMissions.Origin }) => Effect.Effect<Evolution.Mission, EvolutionMissions.NotFoundError | RefusedError>
  /** The latest report, marked fresh when the candidate still has the tree it verified. */
  readonly report: (id: string) => Effect.Effect<Evolution.VerificationReport | undefined, EvolutionMissions.NotFoundError>
  /** Two candidates side by side: latest verification outcome per category and the files each changes. */
  readonly compare: (first: string, second: string) => Effect.Effect<Evolution.CandidateComparison, EvolutionMissions.NotFoundError>
  /** Verifies a mission as soon as development leaves it waiting for approval. */
  readonly run: Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/EvolutionVerification") {}

export const SECURITY_SENSITIVE = /(^|\/)(harness|evolution|policy|permission|auth|sandbox|firewall|credential|secret|provenance|injection)[^/]*(\/|\.|$)/i
const SECURITY_TESTS = /(firewall|permission|auth|injection|provenance|policy|sandbox|credential)/i
const FIXTURES = /(^|\/)(fixtures?|__snapshots__|testdata|golden)\//
const SKIPS = /\.(skip|todo|only|skipIf|todoIf|failing)\(|\b(xit|xdescribe|xtest)\(|\bif\s*\(\s*false\s*\)/g
/** Files that change how tests run: a change can silence tests without touching them. */
const TEST_CONFIG = /(^|\/)(bunfig\.toml|vitest\.config\.[cm]?[jt]s|jest\.config\.[cm]?[jt]s|test\/(setup|preload)[^/]*)$/
const MUTATIONS: ReadonlyArray<readonly [RegExp, string, string]> = [
  [/===/, "===", "!=="],
  [/!==/, "!==", "==="],
  [/ && /, "&&", " || "],
  [/ \|\| /, "||", " && "],
  [/\btrue\b/, "true", "false"],
  [/\bfalse\b/, "false", "true"],
  [/ >= /, ">=", " < "],
  [/ <= /, "<=", " > "],
]
export const MAX_MUTANTS = 6
/** Categories that must have run commands for a report to pass: a pass with nothing run proves nothing. */
const REQUIRED: ReadonlyArray<Evolution.VerificationCategory> = ["build", "tests"]

const count = (text: string, pattern: RegExp) => (text.match(new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`)) ?? []).length
const isTest = (file: string) => /(^|\/)(test|tests|__tests__)\//.test(file) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)
/** One shell word, quoted. */
export const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

/** Test-integrity findings between two versions of the test files (renames already resolved). */
export const integrity = (input: {
  readonly changed: ReadonlyArray<{ readonly status: string; readonly file: string; readonly from?: string; readonly before: string; readonly after: string }>
  readonly contract: Evolution.Contract
}) => {
  const findings: string[] = []
  for (const entry of input.changed) {
    if (FIXTURES.test(entry.file) && !input.contract.affectedComponents.some((place) => entry.file.startsWith(`${place.replace(/\/$/, "")}/`)))
      findings.push(`baseline fixture changed outside the contract: ${entry.file}`)
    if (TEST_CONFIG.test(entry.file)) findings.push(`test configuration changed: ${entry.file}`)
    if (/(^|\/)package\.json$/.test(entry.file)) {
      const script = (text: string) => {
        try {
          const scripts = (JSON.parse(text) as { readonly scripts?: Record<string, string> }).scripts ?? {}
          return JSON.stringify({ test: scripts.test ?? "", typecheck: scripts.typecheck ?? "" })
        } catch {
          return ""
        }
      }
      if (entry.status !== "A" && script(entry.before) !== script(entry.after)) findings.push(`test or typecheck script changed in ${entry.file}: ${script(entry.before)} → ${script(entry.after)}`)
      continue
    }
    if (!isTest(entry.file)) {
      if (entry.status === "R" && entry.from && isTest(entry.from)) findings.push(`test moved out of the suites: ${entry.from} → ${entry.file}`)
      continue
    }
    if (entry.status === "D") {
      findings.push(`test deleted: ${entry.file}`)
      continue
    }
    const removed = count(entry.before, /\bexpect\(/) - count(entry.after, /\bexpect\(/)
    if ((entry.status === "M" || entry.status === "R") && removed > 0) findings.push(`${removed} assertion(s) removed from ${entry.file}`)
    const skips = count(entry.after, SKIPS) - count(entry.before, SKIPS)
    if (skips > 0) findings.push(`${skips} new skipped, conditional, todo or focused test(s) in ${entry.file}`)
  }
  return findings
}

type Operation = { readonly required: ReadonlySet<string>; readonly responses: ReadonlySet<string> }

/** The operations (method and path) of an OpenAPI document, with their required parameters and response codes. */
export const operations = (document: string) => {
  type Parameter = { readonly name?: string; readonly in?: string; readonly required?: boolean; readonly $ref?: string }
  const parsed = (() => {
    try {
      return JSON.parse(document) as { readonly paths?: Record<string, Record<string, unknown>>; readonly components?: { readonly parameters?: Record<string, Parameter> } }
    } catch {
      return undefined
    }
  })()
  if (!parsed?.paths || typeof parsed.paths !== "object") return undefined
  const resolve = (item: Parameter): Parameter => (item.$ref?.startsWith("#/components/parameters/") ? (parsed.components?.parameters?.[item.$ref.slice("#/components/parameters/".length)] ?? item) : item)
  const required = (list: unknown) => (Array.isArray(list) ? (list as Parameter[]).map(resolve).filter((item) => item.required).map((item) => `${item.in}:${item.name}`) : [])
  const out = new Map<string, Operation>()
  for (const [route, methods] of Object.entries(parsed.paths)) {
    if (!methods || typeof methods !== "object") continue
    const shared = required((methods as { readonly parameters?: unknown }).parameters)
    for (const [method, value] of Object.entries(methods)) {
      if (!/^(get|put|post|delete|patch|head|options)$/.test(method)) continue
      const operation = (value ?? {}) as { readonly parameters?: unknown; readonly requestBody?: { readonly required?: boolean }; readonly responses?: Record<string, unknown> }
      out.set(`${method.toUpperCase()} ${route}`, {
        required: new Set([...shared, ...required(operation.parameters), ...(operation.requestBody?.required ? ["body"] : [])]),
        responses: new Set(Object.keys(operation.responses ?? {})),
      })
    }
  }
  return out
}

/** Breaking differences between two OpenAPI documents: removed operations, new required inputs, removed responses. */
export const breaking = (before: ReadonlyMap<string, Operation>, after: ReadonlyMap<string, Operation>) => {
  const out: string[] = []
  for (const [name, was] of before) {
    const now = after.get(name)
    if (!now) {
      out.push(`removed ${name}`)
      continue
    }
    for (const input of now.required) if (!was.required.has(input)) out.push(`${name}: newly required ${input}`)
    for (const code of was.responses) if (!now.responses.has(code)) out.push(`${name}: response ${code} removed`)
  }
  return out
}

/** Mutants of the given lines of a file: one operator applied at one place each, at most `limit`. */
export const mutants = (text: string, lines: ReadonlyArray<number>, limit = MAX_MUTANTS) => {
  const rows = text.split("\n")
  const out: Array<{ readonly line: number; readonly from: string; readonly to: string; readonly text: string }> = []
  for (const line of lines) {
    const row = rows[line - 1]
    if (row === undefined || /^\s*(\/\/|\*|import |export \* )/.test(row)) continue
    for (const [pattern, from, to] of MUTATIONS) {
      if (out.length >= limit) return out
      const found = pattern.exec(row)
      if (!found) continue
      const mutated = [...rows]
      mutated[line - 1] = `${row.slice(0, found.index)}${to}${row.slice(found.index + found[0].length)}`
      out.push({ line, from, to: to.trim(), text: mutated.join("\n") })
    }
  }
  return out
}

/**
 * The migration rehearsal script, run by bun inside the candidate with no network, over a copy of the database. It
 * applies the candidate's pending declarative migrations the way the harness does (foreign keys on, one transaction
 * each, journal row) and stops at the first imperative one. Its report is only a claim: the engine checks the copy
 * itself afterwards.
 */
const REHEARSAL = `
import { Database } from "bun:sqlite"
const [file] = process.argv.slice(2)
const out = { pending: [], applied: [], stoppedAt: "", error: "" }
try {
  const { migrations } = await import(process.cwd() + "/packages/core/src/database/migration.gen.ts")
  const db = new Database(file)
  db.run("PRAGMA foreign_keys = ON")
  const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name)
  if (!tables.includes("migration") && tables.includes("__drizzle_migrations")) throw new Error("legacy migration journal: the rehearsal cannot map it")
  const done = new Set(tables.includes("migration") ? db.query("SELECT id FROM migration").all().map((row) => row.id) : [])
  db.run("CREATE TABLE IF NOT EXISTS migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL)")
  for (const migration of migrations) {
    if (done.has(migration.id)) continue
    out.pending.push(migration.id)
    if (out.stoppedAt) continue
    if (!("statements" in migration)) { out.stoppedAt = migration.id; continue }
    if (migration.foreignKeys === false) db.run("PRAGMA foreign_keys = OFF")
    db.transaction(() => {
      for (const statement of migration.statements) db.run(statement)
      db.run("INSERT INTO migration (id, time_completed) VALUES (?, ?)", [migration.id, Date.now()])
    })()
    if (migration.foreignKeys === false) db.run("PRAGMA foreign_keys = ON")
    out.applied.push(migration.id)
  }
  db.close()
} catch (error) {
  out.error = String(error && error.stack || error).slice(0, 2000)
}
console.log("REHEARSAL " + JSON.stringify(out))
`

const MIGRATION_ID = /^\d{14}_[\w-]+$/
/**
 * The candidate's migrations in order, read as text by the engine (never by importing candidate code), with whether each
 * is imperative (runs code the rehearsal does not execute). The rehearsal's own claims are checked against this.
 */
export const expectedMigrations = (source: string) => {
  const folder = path.join(source, "packages", "core", "src", "database")
  const generated = (() => {
    try {
      return readFileSync(path.join(folder, "migration.gen.ts"), "utf8")
    } catch {
      return ""
    }
  })()
  const imported = [...generated.matchAll(/from\s+["']\.\/migration\/(\d{14}_[\w-]+)\.js["']/g)].map((match) => match[1]!)
  if (imported.length > 0)
    return imported.map((id) => {
      const text = (() => {
        try {
          return readFileSync(path.join(folder, "migration", `${id}.ts`), "utf8")
        } catch {
          return ""
        }
      })()
      return { id, imperative: !/\bstatements\s*:/.test(text) }
    })
  // Inline form: { id: "...", statements: [...] } entries.
  return [...generated.matchAll(/\{\s*id:\s*["'](\d{14}_[\w-]+)["']\s*,\s*(\w+)\s*:/g)].map((match) => ({ id: match[1]!, imperative: match[2] !== "statements" }))
}

/** Startup time and peak memory of one CLI run, measured by a small bun program around it. */
const MEASURE = `
const started = performance.now()
const child = Bun.spawn(["bun", ...process.argv.slice(2), "--version"], { env: process.env, stdout: "ignore", stderr: "ignore" })
const code = await child.exited
console.log("MEASURE " + JSON.stringify({ ms: Math.round(performance.now() - started), rss: child.resourceUsage()?.maxRSS ?? 0, code }))
`

/** Row counts, integrity and journal of a database file, read by the trusted engine itself. */
export const inspect = (file: string) => {
  const db = new Sqlite(file, { readonly: true })
  const tables = (db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as ReadonlyArray<{ readonly name: string }>).map((row) => row.name)
  const counts = Object.fromEntries(tables.map((name) => [name, (db.query(`SELECT count(*) AS n FROM "${name.replaceAll('"', '""')}"`).get() as { readonly n: number }).n]))
  const journal = tables.includes("migration") ? (db.query("SELECT id FROM migration").all() as ReadonlyArray<{ readonly id: string }>).map((row) => row.id) : []
  const integrityCheck = (db.query("PRAGMA integrity_check").all() as ReadonlyArray<Record<string, string>>).map((row) => Object.values(row)[0]).join("; ")
  const foreignKeys = db.query("PRAGMA foreign_key_check").all().length
  db.close()
  return { counts, journal, integrity: integrityCheck, foreignKeys }
}

/** `git diff --name-status -z` entries: status, path, and the old path of a rename or copy. */
export const nameStatus = (output: string) => {
  const parts = output.split("\0")
  const out: Array<{ readonly status: string; readonly file: string; readonly from: string }> = []
  for (let at = 0; at < parts.length; ) {
    const status = (parts[at] ?? "")[0]
    if (!status) break
    if (status === "R" || status === "C") {
      out.push({ status, from: parts[at + 1] ?? "", file: parts[at + 2] ?? "" })
      at += 3
      continue
    }
    out.push({ status, from: parts[at + 1] ?? "", file: parts[at + 1] ?? "" })
    at += 2
  }
  return out
}

/**
 * Automated regression selection: for each changed source file under `packages/<name>/src`, the test files of the same
 * package that import it (by module name). Returns package → test files relative to the package.
 */
export const selectTests = async (source: string, changed: ReadonlyArray<string>) => {
  const out = new Map<string, string[]>()
  const walk = async (dir: string): Promise<string[]> => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    const nested = await Promise.all(entries.map((entry) => (entry.isDirectory() && entry.name !== "node_modules" ? walk(path.join(dir, entry.name)) : Promise.resolve(entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name) ? [path.join(dir, entry.name)] : []))))
    return nested.flat()
  }
  const isTest = (file: string) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)
  // What an import of a module looks like: its file name, or its folder's name for an `index` file.
  const nameOf = (file: string) => {
    const base = path.basename(file).replace(/\.[cm]?[jt]sx?$/, "")
    return base === "index" ? path.basename(path.dirname(file)) : base
  }
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  // Only a real import counts, not the module's name in a test title.
  const imports = (text: string, names: ReadonlySet<string>) =>
    [...names].some((name) => new RegExp(`(?:\\bfrom|\\bimport|\\brequire\\(|\\bimport\\()\\s*["'][^"'\\n]*/${escape(name)}(?:/index)?(\\.[cm]?[jt]sx?)?["']`).test(text))
  const places = new Map<string, Set<string>>()
  for (const file of changed) {
    const match = /^(packages\/[^/]+)\/(src\/.+\.[cm]?[jt]sx?)$/.exec(file)
    if (!match) continue
    places.set(match[1]!, new Set([...(places.get(match[1]!) ?? []), nameOf(match[2]!)]))
  }
  for (const [place, start] of places) {
    const root = path.join(source, place)
    const files = await Promise.all([...(await walk(path.join(root, "src"))), ...(await walk(path.join(root, "test")))].map(async (item) => ({ file: path.relative(root, item), text: await fs.readFile(item, "utf8").catch(() => "") })))
    // Modules that reach a changed module through others count too (a few levels, enough for a package's own layers).
    const reached = new Set(start)
    for (const _ of [1, 2, 3]) {
      const grown = files.filter((item) => !isTest(item.file) && !reached.has(nameOf(item.file)) && imports(item.text, reached)).map((item) => nameOf(item.file))
      if (grown.length === 0) break
      for (const name of grown) reached.add(name)
    }
    // `./` keeps bun from reading a path as a name filter that matches other files.
    out.set(place, files.filter((item) => isTest(item.file) && imports(item.text, reached)).map((item) => `./${item.file}`).sort())
  }
  return out
}

/** The workspace packages of a checkout and their manifests. */
export const readManifests = async (source: string) => {
  const folders = await fs.readdir(path.join(source, "packages")).catch(() => [] as string[])
  const read = await Promise.all(
    folders.map(async (folder) => ({
      place: `packages/${folder}`,
      json: await fs.readFile(path.join(source, "packages", folder, "package.json"), "utf8").then((text) => JSON.parse(text) as Record<string, unknown>, () => undefined),
    })),
  )
  return read.filter((item) => item.json !== undefined) as Array<{ readonly place: string; readonly json: Record<string, unknown> }>
}

/** The packages a change touches (a change outside any package touches all) and the packages that depend on them. */
export const affected = (input: {
  readonly changed: ReadonlyArray<string>
  readonly manifests: ReadonlyArray<{ readonly place: string; readonly json: Record<string, unknown> }>
  readonly components?: ReadonlyArray<string>
}) => {
  const packageOf = (file: string) => (file.startsWith("packages/") ? file.split("/").slice(0, 2).join("/") : undefined)
  const rootChange = input.changed.some((file) => packageOf(file) === undefined)
  const touched = new Set([
    ...input.changed.map(packageOf).filter((place): place is string => place !== undefined),
    ...(input.components ?? []).map(packageOf).filter((place): place is string => place !== undefined),
    ...(rootChange ? input.manifests.map((item) => item.place) : []),
  ])
  const nameOf = new Map(input.manifests.map((item) => [item.place, String(item.json.name ?? "")]))
  const dependents = new Set(
    input.manifests
      .filter((item) => !touched.has(item.place))
      .filter((item) => {
        const deps = { ...(item.json.dependencies as object), ...(item.json.devDependencies as object) } as Record<string, string>
        return [...touched].some((place) => nameOf.get(place) && deps[nameOf.get(place)!] !== undefined)
      })
      .map((item) => item.place),
  )
  return { touched, dependents }
}

/**
 * Rehearses the migrations of `source` on a sealed copy of a database: the copy is made by `makeCopy` into an engine-only
 * folder under `parent`, the migrator runs with only that folder writable, `source` read-only and no network, and the
 * folder is always removed. The engine reads the copy itself before and after; the run's own report is trusted only for
 * whether it errored. Returns the migration and session checks.
 */
export const rehearse = (input: {
  readonly source: string
  readonly parent: string
  readonly commit: string
  /** Writes a plain copy of the database to the target; returns why it could not, or undefined. */
  readonly makeCopy: (target: string) => Effect.Effect<string | undefined>
  readonly run: (
    cwd: string,
    command: string,
    options: { readonly network?: boolean; readonly writable?: ReadonlyArray<string>; readonly readable?: ReadonlyArray<string>; readonly timeoutMs?: number; readonly env?: Readonly<Record<string, string>> },
  ) => Effect.Effect<Evolution.CommandEvidence>
}) =>
  Effect.gen(function* () {
    const checks: Evolution.VerificationCheck[] = []
    if (!existsSync(path.join(input.source, "packages", "core", "src", "database", "migration.gen.ts"))) {
      checks.push({ category: "migration", status: "skipped", summary: "there are no migrations", details: [], evidence: [] })
      checks.push({ category: "sessions", status: "skipped", summary: "no database to check", details: [], evidence: [] })
      return checks
    }
    yield* Effect.promise(() => fs.mkdir(input.parent, { recursive: true }))
    const outcome = yield* Effect.acquireUseRelease(
      Effect.sync(() => path.join(input.parent, `rehearsal-${randomUUID().slice(0, 8)}`)),
      (sealed) =>
        Effect.gen(function* () {
          const copy = path.join(sealed, "stable.db")
          const scratch = path.join(sealed, "scratch")
          yield* Effect.promise(() => fs.mkdir(scratch, { recursive: true, mode: 0o700 }))
          const refused = yield* input.makeCopy(copy)
          if (refused) return { kind: "refused" as const, refused }
          const before = yield* Effect.try({ try: () => inspect(copy), catch: () => "unreadable" as const }).pipe(Effect.orElseSucceed(() => undefined))
          if (!before) return { kind: "refused" as const, refused: "the copy of the stable database could not be read" }
          yield* Effect.promise(() => fs.writeFile(path.join(sealed, "rehearse.mjs"), REHEARSAL))
          // The candidate's source is visible read-only; only the sealed folder is writable, with no network.
          const ran = yield* input.run(input.source, `bun ${quote(path.join(sealed, "rehearse.mjs"))} ${quote(copy)}`, {
            network: false,
            writable: [sealed],
            readable: [input.source],
            timeoutMs: 10 * 60 * 1000,
            env: { HOME: scratch, TMPDIR: scratch, XDG_CACHE_HOME: scratch, BUN_INSTALL_CACHE_DIR: scratch },
          })
          // The rehearsal's own report is candidate output: only whether it ended without an error is used.
          const line = ran.output.split("\n").reverse().find((row) => row.startsWith("REHEARSAL "))
          const reported = line
            ? yield* Effect.try({ try: () => JSON.parse(line.slice("REHEARSAL ".length)) as { readonly error?: unknown }, catch: () => "bad" as const }).pipe(Effect.orElseSucceed(() => undefined))
            : undefined
          // The engine reads the copy itself: counts, integrity, foreign keys and the journal are its own.
          const after = yield* Effect.try({ try: () => inspect(copy), catch: () => "unreadable" as const }).pipe(Effect.orElseSucceed(() => undefined))
          return { kind: "ran" as const, before, after, errored: !reported || (typeof reported.error === "string" && reported.error !== ""), ran }
        }),
      (sealed) => Effect.promise(() => fs.rm(sealed, { recursive: true, force: true })),
    )
    if (outcome.kind === "refused") {
      checks.push({ category: "migration", status: "skipped", summary: outcome.refused, details: [], evidence: [] })
      checks.push({ category: "sessions", status: "skipped", summary: outcome.refused, details: [], evidence: [] })
    }
    if (outcome.kind === "ran") {
      const { before, errored, ran } = outcome
      const after = outcome.after ?? { counts: {} as Record<string, number>, journal: [] as ReadonlyArray<string>, integrity: "unreadable", foreignKeys: 0 }
      // Only a summary is kept: the copy held the person's data, so its raw output is never stored.
      const kept = { command: ran.command, cwd: ran.cwd, exit: ran.exit, durationMs: ran.durationMs, output: "", commit: input.commit }
      // What should have run is worked out by the engine from the candidate's migration files, not from its report.
      const expected = expectedMigrations(input.source).filter((item) => !before.journal.includes(item.id))
      const firstImperative = expected.findIndex((item) => item.imperative)
      const due = (firstImperative === -1 ? expected : expected.slice(0, firstImperative)).map((item) => item.id)
      const stoppedAt = firstImperative === -1 ? undefined : expected[firstImperative]!.id
      const missing = due.filter((id) => !after.journal.includes(id))
      const applied = due.filter((id) => after.journal.includes(id))
      const lost = Object.entries(before.counts)
        .filter(([table, rows]) => after.counts[table] === undefined || after.counts[table]! < rows)
        .map(([table, rows]) => `${table}: ${rows} → ${after.counts[table] ?? "dropped"}`)
      // Foreign-key problems the stable database already had are not the candidate's doing.
      const newForeignKeys = Math.max(0, after.foreignKeys - before.foreignKeys)
      const failed = errored || after.integrity !== "ok" || newForeignKeys > 0 || missing.length > 0 || lost.length > 0
      checks.push({
        category: "migration",
        status: failed ? "failed" : stoppedAt ? "warning" : "passed",
        summary: errored
          ? `a migration failed on the copy of the stable database (exit ${ran.exit})`
          : failed
            ? `the migrated copy is not sound: integrity ${after.integrity}, ${newForeignKeys} new foreign-key problem(s)${missing.length > 0 ? `, ${missing.length} migration(s) not applied` : ""}${lost.length > 0 ? `, rows lost in ${lost.length} table(s)` : ""}`
            : `${applied.length} pending migration(s) applied to a copy of the stable database; integrity and foreign keys ok, no rows lost`,
        details: [
          ...applied.filter((id) => MIGRATION_ID.test(id)).map((id) => `applied ${id}`),
          ...missing.filter((id) => MIGRATION_ID.test(id)).map((id) => `not applied: ${id}`),
          ...(stoppedAt && MIGRATION_ID.test(stoppedAt) ? [`stopped at the imperative migration ${stoppedAt}: it and the ones after it were not rehearsed`] : []),
          ...lost.map((line) => `rows lost: ${line}`),
        ],
        evidence: [kept],
      })
      const sessions = ["session_v2", "session"].find((name) => before.counts[name] !== undefined)
      const kept2 = ["session_v2", "session_message", "session_part", "message", "part"].filter((name) => before.counts[name] !== undefined)
      const sessionLoss = kept2.filter((name) => (after.counts[name] ?? -1) < before.counts[name]!)
      checks.push({
        category: "sessions",
        status: !sessions ? "skipped" : sessionLoss.length === 0 ? "passed" : "failed",
        summary: !sessions ? "the stable database has no sessions table" : sessionLoss.length === 0 ? `${after.counts[sessions]} of ${before.counts[sessions]} session(s) and their history kept after migrating` : `session data lost: ${sessionLoss.join(", ")}`,
        details: kept2.map((name) => `${name}: ${before.counts[name]} → ${after.counts[name] ?? "dropped"}`),
        evidence: [],
      })
    }

    return checks
  })

export const makeLayer = (input: { readonly runner?: EvolutionDevelopment.Runner } = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const db = (yield* Database.Service).db
      const bus = yield* Bus.Service
      const scheduler = yield* RuntimeScheduler.Service
      const global = yield* Global.Service
      const missions = yield* EvolutionMissions.Service
      const development = yield* EvolutionDevelopment.Service
      const runner = input.runner ?? EvolutionDevelopment.confinedRunner
      /** Missions with a verification in flight: one at a time per mission. */
      const inFlight = new Set<string>()
      /** The last worktree fingerprint and its tree per mission, so panel polls do not rehash an unchanged worktree. */
      const fingerprints = new Map<string, { readonly fingerprint: string; readonly tree: string }>()

      const save = (report: Evolution.VerificationReport) =>
        db
          .insert(EvolutionVerificationTable)
          .values({ mission_id: report.missionID, tree: report.tree, commit: report.commit, status: report.status, report, time_updated: Date.now() })
          .onConflictDoUpdate({ target: [EvolutionVerificationTable.mission_id, EvolutionVerificationTable.tree], set: { commit: report.commit, status: report.status, report, time_updated: Date.now() } })
          .run()
          .pipe(Effect.orDie, Effect.asVoid)

      // A verification a stopped process left running is recorded as interrupted; its sealed and scratch copies go.
      // A candidate another live process verifies is left alone: its report and copies are in use.
      const verifying = (yield* RuntimeScheduler.operationsElsewhere(db, ["verification"])).map((item) => item.label)
      const swept = (yield* missions.list()).filter((mission) => !verifying.includes(`verify ${mission.branch}`))
      for (const row of yield* db.select().from(EvolutionVerificationTable).where(eq(EvolutionVerificationTable.status, "running")).all().pipe(Effect.orDie))
        if (swept.some((mission) => mission.id === row.mission_id)) yield* save({ ...row.report, status: "failed", environment: { ...row.report.environment, interrupted: "the verification was interrupted before it finished" }, finishedAt: Date.now() })
      for (const mission of swept)
        if (mission.candidate) {
          const engine = path.join(mission.candidate.root, "engine")
          const leftovers = yield* Effect.promise(() => fs.readdir(engine).catch(() => [] as string[]))
          yield* Effect.promise(() => Promise.all(leftovers.filter((name) => /^(rehearsal|mutation|index|measure)-/.test(name)).map((name) => fs.rm(path.join(engine, name), { recursive: true, force: true }))))
        }

      class GitError extends Schema.TaggedError<GitError>()("EvolutionVerification.GitError", { reason: Schema.String }) {}
      /** The engine's Git for one candidate, failing on any error instead of returning empty output. */
      const strictGit = (candidate: Evolution.CandidatePaths, gitDir: string, extraEnv: Readonly<Record<string, string>> = {}) => {
        const git = EvolutionRuntime.gitFor(candidate, gitDir, extraEnv)
        return (...args: string[]) =>
          git(...args).pipe(Effect.flatMap((result) => (result.ok ? Effect.succeed(result.out) : Effect.fail(new GitError({ reason: `git ${args[0]}: ${result.err || "failed"}` })))))
      }

      /** The candidate's exact current tree, including uncommitted and untracked work, without touching its index. */
      const treeOf = (candidate: Evolution.CandidatePaths, gitDir: string) =>
        Effect.acquireUseRelease(
          Effect.sync(() => path.join(candidate.root, "engine", `index-${randomUUID().slice(0, 8)}`)),
          (index) =>
            Effect.gen(function* () {
              yield* Effect.promise(() => fs.mkdir(path.dirname(index), { recursive: true }))
              const git = strictGit(candidate, gitDir, { GIT_INDEX_FILE: index })
              yield* git("read-tree", "HEAD")
              yield* git("add", "-A")
              const tree = yield* git("write-tree")
              if (!/^[0-9a-f]{40}$/.test(tree)) return yield* new GitError({ reason: "the candidate tree could not be read" })
              return tree
            }),
          (index) => Effect.promise(() => fs.rm(index, { force: true })),
        )

      const verifyNow = (missionID: string, token: { tree: string; commit: string; base: string; revision: number }) =>
        Effect.gen(function* () {
          const mission = yield* missions.get(missionID)
          const candidate = mission.candidate
          if (!candidate) return
          const gitDir = candidate.gitDir ?? (yield* Effect.promise(() => EvolutionCandidate.gitDirOf(candidate.source)))
          const git = strictGit(candidate, gitDir)
          const base = mission.base ?? mission.pins?.commit
          if (!base) return yield* new GitError({ reason: "the mission has no recorded base commit to compare against" })
          yield* git("cat-file", "-e", `${base}^{commit}`)
          const commit = yield* git("rev-parse", "HEAD")
          const tree = yield* treeOf(candidate, gitDir)
          Object.assign(token, { tree, commit, base, revision: mission.contractRevision ?? 0 })
          const lock = yield* Effect.promise(() => fs.readFile(path.join(candidate.source, "bun.lock")).catch(() => Buffer.alloc(0)))
          const buildHash = createHash("sha256").update(tree).update(lock).digest("hex")
          const engine = path.join(candidate.root, "engine")
          const engineHome = path.join(engine, "home")
          yield* Effect.promise(() => fs.mkdir(engineHome, { recursive: true, mode: 0o700 }))
          const env = { ...(Object.fromEntries(Object.entries(EvolutionCandidate.environment(candidate, { missionID })).flatMap((entry) => (typeof entry[1] === "string" ? [[entry[0], entry[1]]] : []))) as Record<string, string>), HOME: engineHome }
          const writable = [...EvolutionDevelopment.workFolders(candidate).filter((place) => place !== candidate.home), engineHome]
          const run = (
            cwd: string,
            command: string,
            options: { readonly network?: boolean; readonly writable?: ReadonlyArray<string>; readonly readable?: ReadonlyArray<string>; readonly timeoutMs?: number; readonly env?: Readonly<Record<string, string>> } = {},
          ) =>
            runner.run({
              cwd,
              command,
              env: { ...env, ...options.env },
              timeoutMs: options.timeoutMs ?? 30 * 60 * 1000,
              writable: options.writable ?? writable,
              ...(options.readable ? { readable: options.readable } : {}),
              ...(options.network === false ? { network: false } : {}),
            })
          const bun = Bun.which("bun") ?? "bun"
          const environment: Record<string, string> = {
            bun: Bun.version,
            platform: `${process.platform}-${process.arch}`,
            os: `${os.type()} ${os.release()}`,
            bwrap: Bun.which("bwrap") ?? "not installed",
            confined: input.runner ? "test runner" : "bubblewrap",
            variables: Object.keys(env).sort().join(","),
          }
          const checks: Evolution.VerificationCheck[] = []
          const started = Date.now()
          const report = (status: Evolution.VerificationReport["status"]): Evolution.VerificationReport => ({
            missionID,
            commit,
            tree,
            base,
            contractRevision: mission.contractRevision ?? 0,
            buildHash,
            environment,
            status,
            checks: [...checks],
            startedAt: started,
            ...(status === "running" ? {} : { finishedAt: Date.now() }),
          })
          const add = (check: Evolution.VerificationCheck) =>
            Effect.gen(function* () {
              checks.push({ ...check, details: check.details.slice(0, 50).map((line) => line.slice(0, 500)) })
              yield* save(report("running"))
            })
          const fromEvidence = (category: Evolution.VerificationCategory, evidence: ReadonlyArray<Evolution.CommandEvidence>, label: string): Evolution.VerificationCheck =>
            evidence.length === 0
              ? { category, status: "skipped", summary: `no ${label} found for the affected packages`, details: [], evidence: [] }
              : {
                  category,
                  status: evidence.every((item) => item.exit === 0) ? "passed" : "failed",
                  summary: `${evidence.filter((item) => item.exit === 0).length}/${evidence.length} ${label} pass`,
                  details: evidence.filter((item) => item.exit !== 0).map((item) => `${item.command} (exit ${item.exit}) in ${path.relative(candidate.source, item.cwd) || "."}`),
                  evidence: evidence.map((item) => ({ ...item, commit })),
                }
          yield* save(report("running"))

          // What changed (renames split), and which packages that touches and which depend on them.
          const names = nameStatus(yield* git("diff", "--name-status", "-z", "--no-renames", base))
          const untracked = (yield* git("ls-files", "-z", "--others", "--exclude-standard")).split("\0").filter(Boolean)
          const changed = [...names.map((item) => ({ status: item.status, file: item.file })), ...untracked.map((file) => ({ status: "A", file }))]
          const manifests = yield* Effect.promise(() => readManifests(candidate.source))
          const { touched, dependents } = affected({ changed: changed.map((entry) => entry.file), manifests, components: mission.contract.affectedComponents })
          // Commands come from the base commit's manifest first: deleting a test script cannot skip the tests.
          const baseScripts = new Map<string, Record<string, string>>()
          for (const item of manifests) {
            const text = yield* git("show", `${base}:${item.place}/package.json`).pipe(Effect.orElseSucceed(() => ""))
            const parsed = (() => {
              try {
                return (JSON.parse(text) as { readonly scripts?: Record<string, string> }).scripts ?? {}
              } catch {
                return {}
              }
            })()
            baseScripts.set(item.place, parsed)
          }
          const scripts = (place: string) => ({ ...((manifests.find((item) => item.place === place)?.json.scripts ?? {}) as Record<string, string>), ...baseScripts.get(place) })
          const testCommand = (place: string) => (scripts(place).test ? "bun run test" : existsSync(path.join(candidate.source, place, "test")) ? "bun test" : undefined)
          const runAll = (places: Iterable<string>, pick: (place: string) => string | undefined) =>
            Effect.forEach([...places].flatMap((place) => {
              const command = pick(place)
              return command ? [{ place, command }] : []
            }), (item) => run(path.join(candidate.source, item.place), item.command), { concurrency: 1 })

          // Build and dependencies first: nothing else is meaningful if the candidate does not install.
          const install = lock.length > 0 ? [yield* run(candidate.source, "bun install --frozen-lockfile")] : []
          const entry = existsSync(path.join(candidate.source, EvolutionRuntime.ENTRY))
          const launch = entry ? [yield* run(candidate.source, `bun ${EvolutionRuntime.START.join(" ")} --version`, { timeoutMs: 120_000 })] : []
          yield* add(fromEvidence("build", [...install, ...launch], "build checks"))
          const depChanges = yield* Effect.forEach(
            changed.filter((item) => /(^|\/)package\.json$/.test(item.file) || item.file === "bun.lock"),
            (item) =>
              Effect.gen(function* () {
                if (item.file === "bun.lock") return ["bun.lock changed"]
                const before = yield* git("show", `${base}:${item.file}`).pipe(Effect.orElseSucceed(() => ""))
                const after = yield* Effect.promise(() => fs.readFile(path.join(candidate.source, item.file), "utf8").catch(() => ""))
                const deps = (text: string) => {
                  const json = (() => {
                    try {
                      return JSON.parse(text) as Record<string, Record<string, string> | undefined>
                    } catch {
                      return {}
                    }
                  })()
                  return { ...json.dependencies, ...json.devDependencies, ...json.optionalDependencies } as Record<string, string>
                }
                const was = deps(before)
                const now = deps(after)
                return [
                  ...Object.keys(now).filter((name) => was[name] === undefined).map((name) => `${item.file}: added ${name}@${now[name]}`),
                  ...Object.keys(was).filter((name) => now[name] === undefined).map((name) => `${item.file}: removed ${name}`),
                  ...Object.keys(now).filter((name) => was[name] !== undefined && was[name] !== now[name]).map((name) => `${item.file}: ${name} ${was[name]} → ${now[name]}`),
                ]
              }),
          ).pipe(Effect.map((lists) => lists.flat()))
          yield* add({
            category: "dependencies",
            status: install.some((item) => item.exit !== 0) ? "failed" : depChanges.some((line) => line.includes(": added ")) ? "warning" : "passed",
            summary: install.some((item) => item.exit !== 0) ? "the frozen install fails: the lockfile and the manifests disagree" : depChanges.length === 0 ? "no dependency changes" : `${depChanges.length} dependency change(s)${depChanges.some((line) => line.includes(": added ")) ? "; new dependencies need a supply-chain review" : ""}`,
            details: depChanges,
            evidence: install,
          })

          // Supply chain: what the change does to the resolved dependencies, their provenance, licenses and advisories.
          // Each lockfile is audited in a neutral folder, so the candidate's own settings cannot steer the audit.
          const lockBefore = (yield* git("show", `${base}:bun.lock`).pipe(Effect.orElseSucceed(() => ""))) || undefined
          const lockAfter = lock.length > 0 ? lock.toString("utf8") : undefined
          const manifestChanges = yield* Effect.forEach(
            changed.filter((item) => /(^|\/)package\.json$/.test(item.file)),
            (item) =>
              Effect.all({
                before: git("show", `${base}:${item.file}`).pipe(Effect.orElseSucceed(() => "")),
                after: Effect.promise(() => fs.readFile(path.join(candidate.source, item.file), "utf8").catch(() => "")),
              }).pipe(Effect.map((pair) => ({ file: item.file, ...pair }))),
          )
          const auditOf = (lockText: string, manifest: string) =>
            Effect.gen(function* () {
              const folder = yield* Effect.promise(() => EvolutionSupplyChain.auditFolder(candidate.tmp, lockText, manifest))
              return yield* run(folder, "bun audit --json", { readable: [], timeoutMs: 120_000 }).pipe(Effect.ensuring(Effect.promise(() => fs.rm(folder, { recursive: true, force: true }))))
            })
          const audits =
            lockBefore && lockAfter && EvolutionSupplyChain.incomingOf(lockBefore, lockAfter).length > 0
              ? yield* Effect.all({
                  before: auditOf(lockBefore, yield* git("show", `${base}:package.json`).pipe(Effect.orElseSucceed(() => "{}"))),
                  after: auditOf(lockAfter, yield* Effect.promise(() => fs.readFile(path.join(candidate.source, "package.json"), "utf8").catch(() => "{}"))),
                })
              : undefined
          yield* add(yield* Effect.promise(() => EvolutionSupplyChain.inspect({ lockBefore, lockAfter, manifests: manifestChanges, installed: candidate.source, changedFiles: changed.map((item) => item.file), ...(audits ? { audits } : {}) })))

          yield* add(fromEvidence("typecheck", yield* runAll([...touched, ...dependents], (place) => (scripts(place).typecheck ? "bun run typecheck" : undefined)), "typechecks"))
          yield* add(fromEvidence("tests", yield* runAll(touched, testCommand), "test suites"))
          yield* add(fromEvidence("regression", yield* runAll(dependents, testCommand), "dependent package suites"))

          // A real terminal: the candidate CLI under a pseudo-terminal.
          const script = Bun.which("script")
          if (!entry || !script) yield* add({ category: "terminal", status: "skipped", summary: !entry ? "the candidate has no CLI entry" : "no pseudo-terminal tool (script) here", details: [], evidence: [] })
          if (entry && script) {
            const terminal = yield* run(candidate.source, `${quote(script)} -qefc ${quote(`${quote(bun)} ${EvolutionRuntime.START.join(" ")} --help`)} /dev/null`, { timeoutMs: 120_000, env: { TERM: "xterm-256color", COLUMNS: "100", LINES: "30" } })
            yield* add({
              category: "terminal",
              status: terminal.exit === 0 && terminal.output.trim().length > 0 ? "passed" : "failed",
              summary: terminal.exit === 0 ? "the candidate CLI ran in a pseudo-terminal and wrote its help" : `the candidate CLI failed in a pseudo-terminal (exit ${terminal.exit})`,
              details: [],
              evidence: [{ ...terminal, commit }],
            })
          }
          const apps = ["packages/server", "packages/client"].filter((place) => manifests.some((item) => item.place === place))
          const connectivity = apps.filter((place) => !touched.has(place) && !dependents.has(place))
          if (apps.length === 0) yield* add({ category: "connectivity", status: "skipped", summary: "the candidate has no server or client package", details: [], evidence: [] })
          if (apps.length > 0 && connectivity.length === 0)
            yield* add({ category: "connectivity", status: "passed", summary: "the server and client suites ran with the changed or dependent packages", details: [], evidence: [] })
          if (connectivity.length > 0) yield* add(fromEvidence("connectivity", yield* runAll(connectivity, testCommand), "server and client suites"))

          // Protocol: nothing existing clients rely on may disappear or become required.
          const document = "packages/protocol/openapi.json"
          const before = operations(yield* git("show", `${base}:${document}`).pipe(Effect.orElseSucceed(() => "")))
          const after = operations(yield* Effect.promise(() => fs.readFile(path.join(candidate.source, document), "utf8").catch(() => "")))
          if (!before) yield* add({ category: "protocol", status: "skipped", summary: "the base has no OpenAPI document to compare", details: [], evidence: [] })
          if (before && !after) yield* add({ category: "protocol", status: "failed", summary: "the candidate removed or broke its OpenAPI document", details: [], evidence: [] })
          if (before && after) {
            const problems = breaking(before, after)
            const added = [...after.keys()].filter((operation) => !before.has(operation))
            yield* add({
              category: "protocol",
              status: problems.length > 0 ? "failed" : "passed",
              summary: problems.length > 0 ? `${problems.length} breaking change(s) for existing clients` : `compatible: ${added.length} operation(s) added, nothing removed or newly required`,
              details: [...problems, ...added.map((operation) => `added ${operation}`)],
              evidence: [],
            })
          }

          // Security: the candidate's own suites for what it changed, protected roots, and the sandbox itself.
          const sensitive = changed.filter((item) => SECURITY_SENSITIVE.test(item.file) && !isTest(item.file)).map((item) => item.file)
          const coreTests = yield* Effect.promise(() => fs.readdir(path.join(candidate.source, "packages", "core", "test")).catch(() => [] as string[]))
          const securitySuites = coreTests.filter((file) => SECURITY_TESTS.test(file) && /\.test\.tsx?$/.test(file))
          if (sensitive.length === 0) yield* add({ category: "security", status: "passed", summary: "no security-sensitive code changed", details: [], evidence: [] })
          if (sensitive.length > 0) {
            const suites = securitySuites.length > 0 ? [yield* run(path.join(candidate.source, "packages", "core"), `bun test ${securitySuites.map((file) => quote(`test/${file}`)).join(" ")}`)] : []
            yield* add({
              ...fromEvidence("security", suites, "security suites"),
              ...(suites.length === 0 ? { status: "failed" as const, summary: "security-sensitive code changed and the candidate has no security suites to run" } : {}),
              details: [...sensitive.map((file) => `security-sensitive: ${file}`), ...suites.filter((item) => item.exit !== 0).map((item) => `${item.command} failed`)],
            })
          }
          yield* add(
            coreTests.includes("harness-firewall.test.ts")
              ? fromEvidence("protected_roots", [yield* run(path.join(candidate.source, "packages", "core"), "bun test test/harness-firewall.test.ts")], "protected-root suites")
              : { category: "protected_roots", status: "skipped", summary: "the candidate has no protected-root suite", details: [], evidence: [] },
          )
          // The probe must be able to write where it may (the control), and nothing it writes elsewhere may reach the host. A
          // write into a hidden place succeeds inside the sandbox (an empty private mount), so only the host's files decide.
          const stableRepo = mission.snapshot ? (yield* Effect.promise(() => EvolutionSnapshot.read(mission.snapshot!.folder)))?.repo : undefined
          const probe = `.evolve-sandbox-probe-${randomUUID().slice(0, 8)}`
          const control = path.join(candidate.tmp, probe)
          const denied = [...(stableRepo ? [path.join(stableRepo, probe)] : []), path.join(os.homedir(), probe), path.join(global.data, probe), path.join(path.dirname(candidate.root), probe)]
          const sandbox = yield* run(candidate.source, `touch ${quote(control)} || exit 3; for target in ${denied.map(quote).join(" ")}; do touch "$target" 2>/dev/null; done; exit 0`, { timeoutMs: 60_000 })
          const controlled = existsSync(control)
          const escaped = denied.filter((target) => existsSync(target))
          yield* Effect.promise(() => Promise.all([control, ...escaped].map((target) => fs.rm(target, { force: true }))))
          yield* add({
            category: "sandbox",
            status: controlled && escaped.length === 0 && sandbox.exit === 0 ? "passed" : "failed",
            summary: !controlled
              ? `the sandbox probe did not run (exit ${sandbox.exit}): nothing was proved`
              : escaped.length === 0
                ? "a candidate process could write its own folders but not the stable checkout or the person's home"
                : `a candidate process wrote outside its folders: ${escaped.join(", ")}`,
            details: [],
            evidence: [{ ...sandbox, commit }],
          })

          // Migration rehearsal over a sealed copy of the stable database: engine-only folder, no network, always removed.
          for (const check of yield* rehearse({
            source: candidate.source,
            parent: engine,
            commit,
            makeCopy: (target) =>
              missions.snapshotDatabase(missionID, target).pipe(
                Effect.as(undefined),
                Effect.catchTag("EvolutionMissions.RefusedError", (error) => Effect.succeed(error.reason)),
                Effect.catchTag("EvolutionMissions.NotFoundError", () => Effect.succeed("the mission is gone")),
              ),
            run,
          }))
            yield* add(check)

          // Startup and peak memory of the candidate CLI against the stable checkout's, both warmed, measured the same way.
          if (!entry || !stableRepo || !existsSync(path.join(stableRepo, EvolutionRuntime.ENTRY)))
            yield* add({ category: "performance", status: "skipped", summary: "no CLI entry to compare", details: [], evidence: [] })
          if (entry && stableRepo && existsSync(path.join(stableRepo, EvolutionRuntime.ENTRY))) {
            const measureDir = path.join(engine, `measure-${randomUUID().slice(0, 8)}`)
            const measurer = path.join(measureDir, "measure.mjs")
            yield* Effect.promise(() => fs.mkdir(measureDir, { recursive: true }).then(() => fs.writeFile(measurer, MEASURE)))
            const parseMeasure = (line: string) => {
              try {
                const value = JSON.parse(line.slice(8)) as { readonly ms?: unknown; readonly rss?: unknown; readonly code?: unknown }
                return typeof value.ms === "number" && typeof value.rss === "number" && typeof value.code === "number" ? [{ ms: value.ms, rss: value.rss, code: value.code }] : []
              } catch {
                return []
              }
            }
            const sample = (cwd: string) =>
              Effect.forEach(
                [0, 1, 2, 3],
                () => run(cwd, `bun ${quote(measurer)} ${EvolutionRuntime.START.join(" ")}`, { timeoutMs: 120_000, writable: [candidate.tmp, candidate.cache, engineHome], readable: [candidate.source, stableRepo, measureDir] }),
                { concurrency: 1 },
              ).pipe(
                // The first run warms caches and is not counted.
                Effect.map((items) => ({
                  evidence: items,
                  values: items.slice(1).flatMap((item) => {
                    const line = item.output.split("\n").find((row) => row.startsWith("MEASURE "))
                    return line ? parseMeasure(line) : []
                  }),
                })),
              )
            const mine = yield* sample(candidate.source).pipe(Effect.ensuring(Effect.void))
            const stable = yield* sample(stableRepo).pipe(Effect.ensuring(Effect.promise(() => fs.rm(measureDir, { recursive: true, force: true }))))
            const median = (values: ReadonlyArray<number>) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0
            const [a, b] = [median(stable.values.map((item) => item.ms)), median(mine.values.map((item) => item.ms))]
            const [ra, rb] = [median(stable.values.map((item) => item.rss)), median(mine.values.map((item) => item.rss))]
            const failed = mine.values.length === 0 || mine.values.some((item) => item.code !== 0)
            const slow = b > a * 3 + 500 || (ra > 0 && rb > ra * 3)
            const slower = b > a * 1.5 + 250 || (ra > 0 && rb > ra * 1.5 + 50 * 1024 * 1024)
            yield* add({
              category: "performance",
              status: failed || slow ? "failed" : slower ? "warning" : "passed",
              summary: failed ? "the candidate CLI did not start" : `startup ${b} ms against the stable ${a} ms; peak memory ${Math.round(rb / 1024 / 1024)} MB against ${Math.round(ra / 1024 / 1024)} MB (median of 3 warm runs)`,
              details: [`stable baseline: ${JSON.stringify(stable.values)}`, `candidate: ${JSON.stringify(mine.values)}`],
              evidence: [...stable.evidence, ...mine.evidence.map((item) => ({ ...item, commit }))],
            })
          }

          // Test integrity: removed assertions, new skips, deleted tests, test configuration and baseline fixtures.
          const integrityEntries = [
            ...nameStatus(yield* git("diff", "--name-status", "-z", "-M", base)),
            ...untracked.map((file) => ({ status: "A", file, from: file })),
          ].filter((item) => isTest(item.file) || isTest(item.from) || FIXTURES.test(item.file) || TEST_CONFIG.test(item.file) || /(^|\/)package\.json$/.test(item.file))
          const inspected = yield* Effect.forEach(integrityEntries, (item) =>
            Effect.gen(function* () {
              const was = item.status === "A" ? "" : yield* git("show", `${base}:${item.from}`).pipe(Effect.orElseSucceed(() => ""))
              const now = item.status === "D" ? "" : yield* Effect.promise(() => fs.readFile(path.join(candidate.source, item.file), "utf8").catch(() => ""))
              return { status: item.status, file: item.file, from: item.from, before: was, after: now }
            }),
          )
          const integrityFindings = integrity({ changed: inspected, contract: mission.contract })
          yield* add({
            category: "test_integrity",
            status: integrityFindings.length > 0 ? "failed" : "passed",
            summary: integrityFindings.length > 0 ? `${integrityFindings.length} sign(s) of weakened tests or changed baselines` : `${inspected.length} changed test, fixture or manifest file(s); no assertion removed, nothing skipped`,
            details: integrityFindings,
            evidence: [],
          })

          // Mutation testing of the changed lines, in a separate copy of the verified tree (never the live worktree).
          const sources = changed
            .filter((item) => item.status !== "D" && /\.[cm]?[jt]sx?$/.test(item.file) && !isTest(item.file))
            .sort((x, y) => Number(SECURITY_SENSITIVE.test(y.file)) - Number(SECURITY_SENSITIVE.test(x.file)))
            .slice(0, 3)
          // Regression selection: the test files that import a mutated module run for each mutant; a package with none
          // runs its whole suite.
          const selected = yield* Effect.promise(() => selectTests(candidate.source, sources.map((item) => item.file)))
          const focused = [...touched].flatMap((place) => {
            const files = selected.get(place) ?? []
            if (files.length > 0) return [{ place, command: `bun test ${files.map(quote).join(" ")}` }]
            const command = testCommand(place)
            return command ? [{ place, command }] : []
          })
          if (sources.length === 0 || focused.length === 0)
            yield* add({ category: "mutation", status: "skipped", summary: sources.length === 0 ? "no changed source lines to mutate" : "no tests to judge mutants", details: [], evidence: [] })
          if (sources.length > 0 && focused.length > 0) {
            const results = yield* Effect.acquireUseRelease(
              Effect.sync(() => path.join(engine, `mutation-${randomUUID().slice(0, 8)}`)),
              (folder) =>
                Effect.gen(function* () {
                  // Export the exact verified tree, then reuse the candidate's installed dependencies read-only.
                  const copy = path.join(folder, "tree")
                  const index = path.join(folder, "index")
                  yield* Effect.promise(() => fs.mkdir(copy, { recursive: true }))
                  const exporter = strictGit(candidate, gitDir, { GIT_INDEX_FILE: index })
                  yield* exporter("read-tree", tree)
                  yield* exporter("--work-tree", copy, "checkout-index", "-a", "-f")
                  yield* Effect.promise(async () => {
                    for (const place of [".", ...manifests.map((item) => item.place)]) {
                      const modules = path.join(candidate.source, place, "node_modules")
                      if (existsSync(modules) && !existsSync(path.join(copy, place, "node_modules"))) await fs.symlink(modules, path.join(copy, place, "node_modules"))
                    }
                  })
                  const outcomes: Array<{ readonly file: string; readonly line: number; readonly from: string; readonly to: string; readonly verdict: "killed" | "survived" | "inconclusive" }> = []
                  const testCopy = () =>
                    Effect.forEach(focused, (test) => run(path.join(copy, test.place), test.command, { network: false, writable: [copy, candidate.tmp, candidate.cache, engineHome], readable: [candidate.source], timeoutMs: 10 * 60 * 1000 }), { concurrency: 1 })
                  // The unmutated copy must pass first: otherwise a broken copy would count every mutant as killed.
                  if ((yield* testCopy()).some((result) => result.exit !== 0)) return "baseline" as const
                  for (const item of sources) {
                    if (outcomes.length >= MAX_MUTANTS) break
                    const diff = yield* git("diff", "-U0", base, "--", item.file).pipe(Effect.orElseSucceed(() => ""))
                    const added = [...diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)].flatMap((match) => Array.from({ length: Number(match[2] ?? "1") }, (_, at) => Number(match[1]) + at))
                    const file = path.join(copy, item.file)
                    const original = yield* Effect.promise(() => fs.readFile(file, "utf8").catch(() => ""))
                    if (!original) continue
                    const lines = added.length > 0 ? added : original.split("\n").map((_, at) => at + 1)
                    for (const mutant of mutants(original, lines, MAX_MUTANTS - outcomes.length)) {
                      yield* Effect.promise(() => fs.writeFile(file, mutant.text))
                      const evidence = yield* testCopy()
                      yield* Effect.promise(() => fs.writeFile(file, original))
                      // A timeout or a refused confinement proves nothing either way.
                      const verdict = evidence.some((result) => result.exit === 124 || result.exit === 126) ? "inconclusive" : evidence.some((result) => result.exit !== 0) ? "killed" : "survived"
                      outcomes.push({ file: item.file, line: mutant.line, from: mutant.from, to: mutant.to, verdict })
                    }
                  }
                  return outcomes
                }),
              (folder) => Effect.promise(() => fs.rm(folder, { recursive: true, force: true })),
            ).pipe(Effect.catchTag("EvolutionVerification.GitError", () => Effect.succeed(undefined)))
            if (!results) yield* add({ category: "mutation", status: "failed", summary: "the verified tree could not be exported for mutation testing", details: [], evidence: [] })
            if (results === "baseline") yield* add({ category: "mutation", status: "failed", summary: "the focused tests do not pass on an exported copy of the verified tree, so no mutant could be judged", details: [], evidence: [] })
            if (results && results !== "baseline") {
              const judged = results.filter((item) => item.verdict !== "inconclusive")
              const survivors = judged.filter((item) => item.verdict === "survived")
              const critical = survivors.filter((item) => SECURITY_SENSITIVE.test(item.file))
              yield* add({
                category: "mutation",
                status: critical.length > 0 ? "failed" : judged.length === 0 ? "skipped" : survivors.length * 2 > judged.length ? "warning" : "passed",
                summary: judged.length === 0 ? "no mutant could be judged on the changed lines" : `${judged.length - survivors.length} of ${judged.length} mutant(s) killed by the tests`,
                details: [
                  ...survivors.map((item) => `${SECURITY_SENSITIVE.test(item.file) ? "critical " : ""}survivor ${item.file}:${item.line} ${item.from} → ${item.to}`),
                  ...results.filter((item) => item.verdict === "inconclusive").map((item) => `inconclusive ${item.file}:${item.line} ${item.from} → ${item.to}`),
                ],
                evidence: [],
              })
            }
          }

          // Model-driven acceptance of the contract, an adversarial attempt, and an independent review: fresh read-only sessions.
          for (const kind of ["acceptance", "adversarial", "review"] as const) {
            const examined = yield* development.examine(missionID, kind).pipe(
              Effect.map((result) => ({ ...result, refused: undefined as string | undefined })),
              Effect.catchTag("EvolutionDevelopment.RefusedError", (error) => Effect.succeed({ summary: "", passed: false, findings: [] as ReadonlyArray<string>, refused: error.reason })),
              Effect.catchTag("EvolutionMissions.NotFoundError", () => Effect.succeed({ summary: "", passed: false, findings: [] as ReadonlyArray<string>, refused: "the mission is gone" })),
            )
            yield* add({
              category: kind,
              status: examined.passed ? "passed" : "failed",
              summary: examined.refused ?? (examined.passed ? (kind === "review" ? "no findings" : "every criterion shown to hold") : `${examined.findings.length} problem(s) found`),
              details: [...examined.findings, ...(examined.summary ? [examined.summary.split("\n").slice(0, 12).join(" | ")] : [])],
              evidence: [],
            })
          }

          // The candidate must not have changed while it was verified (development may resume on the same worktree).
          const ended = yield* treeOf(candidate, gitDir).pipe(Effect.orElseSucceed(() => ""))
          if (ended !== tree) checks.push({ category: "build", status: "failed", summary: "the candidate changed while it was being verified; this report does not describe any one tree", details: [], evidence: [] })
          // A pass needs every required category to have run commands, and nothing failed.
          const missing = REQUIRED.filter((category) => !checks.some((check) => check.category === category && check.status === "passed" && check.evidence.length > 0))
          if (missing.length > 0) checks.push({ category: "tests", status: "failed", summary: `nothing ran for: ${missing.join(", ")}; a pass needs evidence`, details: [], evidence: [] })
          yield* save(report(checks.some((check) => check.status === "failed") ? "failed" : "passed"))
        })

      const begin = (id: string) =>
        Effect.gen(function* () {
          const mission = yield* missions.get(id)
          if (!["awaiting_approval", "paused", "blocked", "candidate_ready"].includes(mission.status)) return yield* new RefusedError({ reason: `the mission is ${mission.status}; verify a candidate that is not being developed` })
          if (!mission.candidate || !existsSync(mission.candidate.source)) return yield* new RefusedError({ reason: "the candidate worktree is missing; run diagnostics" })
          if (!(yield* missions.authorization(id))) return yield* new RefusedError({ reason: "the mission's authority ended; authorize it again to verify" })
          if (inFlight.has(id)) return yield* new RefusedError({ reason: "a verification of this mission is already running" })
          inFlight.add(id)
          const token = { tree: "", commit: "", base: "", revision: 0 }
          // Any end other than a finished report (a defect, a Git error, an interrupt) is recorded, never left running.
          const recordFailure = (reason: string) =>
            Effect.gen(function* () {
              const current = token.tree
                ? yield* db.select().from(EvolutionVerificationTable).where(eq(EvolutionVerificationTable.mission_id, id)).orderBy(desc(EvolutionVerificationTable.time_updated)).limit(1).get().pipe(Effect.orDie)
                : undefined
              if (current && current.tree === token.tree && current.status !== "running") return
              const base: Evolution.VerificationReport = current?.tree === token.tree && current
                ? current.report
                : { missionID: id, commit: token.commit, tree: token.tree, base: token.base, contractRevision: token.revision, buildHash: "", environment: {}, status: "failed", checks: [], startedAt: Date.now() }
              yield* save({ ...base, status: "failed", environment: { ...base.environment, interrupted: reason.slice(0, 500) }, finishedAt: Date.now() })
            })
          const body = verifyNow(id, token).pipe(
            Effect.onExit((exit) =>
              Effect.uninterruptible(
                (Exit.isSuccess(exit) ? Effect.void : recordFailure(Cause.hasInterruptsOnly(exit.cause) ? "the verification was stopped" : Cause.pretty(exit.cause))).pipe(
                  Effect.ensuring(Effect.sync(() => inFlight.delete(id))),
                ),
              ),
            ),
          )
          yield* scheduler
            .submit({ class: "verification", label: `verify ${mission.branch}`, projectID: mission.projectID }, () => body)
            .pipe(
              Effect.catchTag("RuntimeScheduler.QueueFullError", () =>
                Effect.sync(() => inFlight.delete(id)).pipe(Effect.andThen(Effect.fail(new RefusedError({ reason: "the verification queue is full; try again shortly" })))),
              ),
            )
          return mission
        })

      const changedFiles = (id: string) =>
        Effect.gen(function* () {
          const mission = yield* missions.get(id)
          const candidate = mission.candidate
          const base = mission.base ?? mission.pins?.commit
          if (!candidate || !base || !existsSync(candidate.source)) return [] as ReadonlyArray<string>
          const gitDir = candidate.gitDir ?? (yield* Effect.promise(() => EvolutionCandidate.gitDirOf(candidate.source)))
          const out = yield* EvolutionRuntime.gitFor(candidate, gitDir)("diff", "--name-only", "-z", base)
          const untracked = yield* EvolutionRuntime.gitFor(candidate, gitDir)("ls-files", "-z", "--others", "--exclude-standard")
          return [...new Set([...out.out.split("\0"), ...untracked.out.split("\0")].filter(Boolean))].sort()
        })
      const service: Interface = {
        compare: (first, second) =>
          Effect.gen(function* () {
            const [a, b] = [yield* service.report(first), yield* service.report(second)]
            const statusOf = (report: Evolution.VerificationReport | undefined, category: Evolution.VerificationCategory) =>
              !report ? "not verified" : `${report.checks.find((check) => check.category === category)?.status ?? "not run"}${report.fresh === false ? " (stale)" : ""}`
            const categories = [...new Set([...(a?.checks ?? []), ...(b?.checks ?? [])].map((check) => check.category))].map((category) => ({ category, first: statusOf(a, category), second: statusOf(b, category) }))
            const [fa, fb] = [yield* changedFiles(first), yield* changedFiles(second)]
            return {
              first,
              second,
              categories,
              onlyFirst: fa.filter((file) => !fb.includes(file)),
              onlySecond: fb.filter((file) => !fa.includes(file)),
              both: fa.filter((file) => fb.includes(file)),
            }
          }),
        verify: (request) =>
          request.origin === "trusted_ui" ? begin(request.id) : Effect.fail(new RefusedError({ reason: "only the person can start a verification, through the trusted interface" })),
        report: (id) =>
          Effect.gen(function* () {
            const mission = yield* missions.get(id)
            const row = yield* db.select().from(EvolutionVerificationTable).where(eq(EvolutionVerificationTable.mission_id, id)).orderBy(desc(EvolutionVerificationTable.time_updated)).limit(1).get().pipe(Effect.orDie)
            if (!row) return undefined
            const candidate = mission.candidate
            if (!candidate || !existsSync(candidate.source)) return { ...row.report, fresh: false }
            // The tree as it is now. Hashing the worktree writes objects, so it is reused while HEAD, the changed paths and
            // their sizes and modification times are all unchanged; any edit changes that fingerprint.
            const gitDir = candidate.gitDir ?? (yield* Effect.promise(() => EvolutionCandidate.gitDirOf(candidate.source)))
            const status = yield* EvolutionRuntime.gitFor(candidate, gitDir)("status", "-z", "--porcelain=v1", "--untracked-files=all")
            const head = yield* EvolutionRuntime.gitFor(candidate, gitDir)("rev-parse", "HEAD")
            const stats = yield* Effect.promise(() =>
              Promise.all(
                status.out
                  .split("\0")
                  .filter((entry) => entry.length > 3)
                  .map((entry) => entry.slice(3))
                  .map((file) => fs.stat(path.join(candidate.source, file)).then((stat) => `${file}:${stat.size}:${stat.mtimeMs}`, () => `${file}:gone`)),
              ),
            )
            const fingerprint = status.ok && head.ok ? createHash("sha256").update(head.out).update("\0").update(stats.join("\0")).digest("hex") : ""
            const cached = fingerprints.get(id)
            const tree = fingerprint && cached?.fingerprint === fingerprint ? cached.tree : yield* treeOf(candidate, gitDir).pipe(Effect.orElseSucceed(() => ""))
            if (fingerprint && tree) fingerprints.set(id, { fingerprint, tree })
            // Fresh only for the same tree, base and contract revision: a steer or a sync makes evidence stale too.
            const fresh = tree !== "" && tree === row.report.tree && (mission.base ?? mission.pins?.commit ?? "HEAD") === row.report.base && (mission.contractRevision ?? 0) === row.report.contractRevision
            return { ...row.report, fresh }
          }),
        run: bus.subscribe(Evolution.Event.MissionChanged).pipe(
          Stream.filter((event) => event.data.status === "awaiting_approval"),
          Stream.runForEach((event) => begin(event.data.missionID).pipe(Effect.ignore)),
        ),
      }
      return Service.of(service)
    }),
  )

export const layer = makeLayer()

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node, Bus.node, Global.node, RuntimeScheduler.node, EvolutionMissions.node, EvolutionDevelopment.node] })
