#!/usr/bin/env bun
/**
 * The untouchable outer supervisor (`H1.3.1`). It runs one of two harness slots, revives the stable one when the other
 * crashes, swaps slots atomically, watches live telemetry after a swap, and honours a kill switch (`H5.5.1`).
 *
 * It is deliberately self-contained (Bun and Node built-ins only) and is installed read-only outside the agent's
 * repository, so no change the agent makes to the harness can alter or break it.
 *
 *   OPENCODE_HARNESS_HOME (default ~/.opencode-harness)
 *     revive.ts            this file, read-only
 *     slots/blue, green    harness checkouts
 *     current              symlink to the live slot
 *     evolution.json       swaps, telemetry, quarantine
 *     crash.log            crash traces
 *     KILL                 present = stop everything
 */
import { spawn } from "node:child_process"
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

type Slot = "blue" | "green"

interface Evolution {
  /** Format version of this file. Changes only add fields, so an older reader keeps working (`CH-100`). */
  readonly version?: number
  readonly stable: Slot
  readonly current: Slot
  readonly greenRuns: number
  readonly swaps: ReadonlyArray<{ readonly to: Slot; readonly reason: string; readonly at: number }>
  readonly runs: ReadonlyArray<{
    readonly slot: Slot
    readonly cost: number
    readonly tokens?: number
    readonly ok: boolean
    /** Whether the run's own checks passed (`CH-07`). Absent when none ran; an exit code of 0 is not proof the work is right. */
    readonly verified?: boolean
    readonly at: number
  }>
  readonly quarantine: ReadonlyArray<{ readonly fingerprint: string; readonly detail: string; readonly at: number }>
  readonly upgrades: number
  /** When the last background evolution scan was started (`due` and `scanned`). */
  readonly lastScan?: number
}

export const PROBATION_RUNS = 5
export const WATCH_WINDOW = 10
export const COST_SPIKE = 1.5
export const ERROR_RATE = 0.2
export const MAX_RESTARTS = 3
export const SCAN_INTERVAL_MS = 86_400_000
const KILLED = 3

// Self-contained on purpose (Bun and Node built-ins only); keep the check in step with orchestration/home.ts.
const home = () => {
  const configured = process.env.OPENCODE_HARNESS_HOME
  if (configured === undefined) return path.join(os.homedir(), ".opencode-harness")
  if (!path.isAbsolute(configured)) throw new Error(`OPENCODE_HARNESS_HOME must be an absolute path, got ${JSON.stringify(configured)}`)
  return configured
}
const file = (...parts: string[]) => path.join(home(), ...parts)
const slotDir = (slot: Slot) => file("slots", slot)

const initial: Evolution = { stable: "blue", current: "blue", greenRuns: 0, swaps: [], runs: [], quarantine: [], upgrades: 0 }
const other = (slot: Slot): Slot => (slot === "blue" ? "green" : "blue")

async function readEvolution(): Promise<Evolution> {
  const text = await fs.readFile(file("evolution.json"), "utf8").catch(() => undefined)
  return text === undefined ? initial : { ...initial, ...(JSON.parse(text) as Partial<Evolution>) }
}

/** The newest entries of each list the watchdog or a reader needs; older ones move to `evolution.archive.jsonl` (`CH-08`). */
const KEEP_RUNS_PER_SLOT = 50
const KEEP_SWAPS = 50

async function writeEvolution(next: Evolution) {
  const keptRuns = new Set(
    (["blue", "green"] as const).flatMap((slot) => next.runs.filter((run) => run.slot === slot).slice(-KEEP_RUNS_PER_SLOT)),
  )
  const runs = next.runs.filter((run) => keptRuns.has(run))
  const swaps = next.swaps.slice(-KEEP_SWAPS)
  const older = [
    ...next.runs.filter((run) => !keptRuns.has(run)).map((run) => ({ kind: "run", ...run })),
    ...next.swaps.slice(0, next.swaps.length - swaps.length).map((swap) => ({ kind: "swap", ...swap })),
  ]
  if (older.length > 0) await fs.appendFile(file("evolution.archive.jsonl"), older.map((item) => `${JSON.stringify(item)}\n`).join(""))
  // Write-then-rename so a crash never leaves a half-written ledger.
  const temp = file(`evolution.json.${process.pid}`)
  await fs.writeFile(temp, `${JSON.stringify({ ...next, version: 1, runs, swaps }, null, 2)}\n`)
  await fs.rename(temp, file("evolution.json"))
}

/** Repoints `current` atomically (`H1.3.1.2`): readers see the old or the new slot, never a missing link. */
export async function swap(to: Slot, reason: string) {
  await fs.mkdir(home(), { recursive: true })
  const temp = file(`current.${process.pid}.${Date.now()}`)
  await fs.symlink(slotDir(to), temp)
  await fs.rename(temp, file("current"))
  const evolution = await readEvolution()
  await writeEvolution({
    ...evolution,
    current: to,
    greenRuns: to === "green" ? 0 : evolution.greenRuns,
    swaps: [...evolution.swaps, { to, reason, at: Date.now() }],
  })
}

async function quarantine(fingerprint: string, detail: string) {
  const evolution = await readEvolution()
  await writeEvolution({
    ...evolution,
    quarantine: [...evolution.quarantine, { fingerprint, detail, at: Date.now() }],
  })
  await history("Quarantined", fingerprint, [`Failure fingerprint: \`${fingerprint}\``, `What happened: ${detail}`, "Do not retry this approach."])
}

/** Appends one entry to UPGRADE_HISTORY.md, the human-readable genealogy of every upgrade attempt (`H1.3.4`). */
export async function history(status: string, title: string, lines: ReadonlyArray<string>) {
  const evolution = await readEvolution()
  const number = evolution.upgrades + 1
  await writeEvolution({ ...evolution, upgrades: number })
  const target = file("UPGRADE_HISTORY.md")
  const header = existsSync(target) ? "" : "# Upgrade history\n\nEvery attempt to change the harness, what it scored, and why it was kept or refused.\n\n"
  await fs.appendFile(target, `${header}## #${number} ${status}: ${title}\n\n- When: ${new Date().toISOString()}\n${lines.map((line) => `- ${line}`).join("\n")}\n\n`)
}

/** An unlocked quarantine entry for a fingerprint, if one exists. */
export async function quarantined(fingerprint: string) {
  return (await readEvolution()).quarantine.find((entry) => entry.fingerprint === fingerprint)
}

export async function record(slot: Slot, cost: number, ok: boolean, tokens?: number, verified?: boolean) {
  const evolution = await readEvolution()
  const greenRuns = slot === "green" ? evolution.greenRuns + 1 : evolution.greenRuns
  // A promoted slot that survives its probation becomes the stable one; the old stable slot is the next upgrade's workbench.
  const graduated = slot === "green" && evolution.current === "green" && evolution.stable !== "green" && ok && greenRuns >= PROBATION_RUNS
  await writeEvolution({
    ...evolution,
    greenRuns,
    ...(graduated ? { stable: "green" as const } : {}),
    runs: [
      ...evolution.runs,
      { slot, cost, ...(tokens === undefined ? {} : { tokens }), ok, ...(verified === undefined ? {} : { verified }), at: Date.now() },
    ],
  })
  // A slot that passed its probation is known good: mark the newest intact captured version, in the repository already named.
  if (graduated) {
    const pointer = await readKnownGood().catch(() => undefined)
    const newest = (await fs.readdir(file("versions")).catch(() => [] as string[])).filter((name) => /^hv_\d{4,}$/.test(name)).toSorted().at(-1)
    if (pointer && newest) await markKnownGood(newest, pointer.repo).catch(() => undefined)
  }
}

/** Post-swap watchdog (`H1.3.1.3`): a green slot that costs 1.5x blue or fails 20% of runs is swapped back. */
export async function watch() {
  const evolution = await readEvolution()
  if (evolution.current !== "green") return { action: "none" as const, reason: "blue is live" }
  const green = evolution.runs.filter((run) => run.slot === "green").slice(-WATCH_WINDOW)
  const blue = evolution.runs.filter((run) => run.slot === "blue").slice(-WATCH_WINDOW)
  if (green.length === 0) return { action: "none" as const, reason: "no green telemetry yet" }
  const mean = (runs: typeof green) => runs.reduce((total, run) => total + run.cost, 0) / Math.max(1, runs.length)
  // A run whose checks failed counts as failed even when the process exited 0.
  const errorRate = green.filter((run) => !run.ok || run.verified === false).length / green.length
  const spike = blue.length > 0 && mean(green) > COST_SPIKE * mean(blue)
  if (!spike && errorRate <= ERROR_RATE) return { action: "none" as const, reason: "green is within limits" }
  const detail = spike
    ? `cost ${mean(green).toFixed(4)} > ${COST_SPIKE}x blue ${mean(blue).toFixed(4)}`
    : `error rate ${errorRate.toFixed(2)} > ${ERROR_RATE}`
  await swap(evolution.stable, `watchdog: ${detail}`)
  await quarantine(spike ? "cost-spike" : "error-rate", detail)
  return { action: "reverted" as const, reason: detail }
}

/**
 * Background evolution schedule (`H1.3.5`): a scan is due daily, or sooner when a run failed since the last one. The
 * supervisor only keeps the clock; the harness decides what a scan may do, and it never promotes a high-risk change.
 */
export async function due(now = Date.now()) {
  if (existsSync(file("KILL"))) return { due: false, reason: "kill switch" }
  const evolution = await readEvolution()
  const last = evolution.lastScan ?? 0
  if (now - last >= SCAN_INTERVAL_MS) return { due: true, reason: "daily" }
  if (evolution.runs.some((run) => !run.ok && run.at > last)) return { due: true, reason: "post-failure" }
  return { due: false, reason: "scanned recently" }
}

/** Marks a scan as started, before it runs, so a scan that crashes is not retried in a loop. */
export async function scanned(now = Date.now()) {
  await writeEvolution({ ...(await readEvolution()), lastScan: now })
}

/**
 * `V5`: puts `ref` from `repo` in the idle slot, installs it, and makes it the stable and live slot. The slot it replaces is
 * the one not running, so a failure here leaves the live slot untouched.
 */
export async function activate(repo: string, ref: string, reason: string) {
  const target = other((await readEvolution()).current)
  // The idle slot can hold the only copy of a candidate that waits for approval: it is set aside, and put back on failure.
  const aside = `${slotDir(target)}.replaced`
  if (existsSync(slotDir(target))) {
    await fs.rm(aside, { recursive: true, force: true })
    await fs.rename(slotDir(target), aside)
  }
  try {
    await fs.mkdir(slotDir(target), { recursive: true })
    await git(slotDir(target), ["init", "--quiet"])
    await git(slotDir(target), ["fetch", "--quiet", repo, ref])
    await git(slotDir(target), ["checkout", "--quiet", "--detach", "FETCH_HEAD"])
    if (existsSync(path.join(slotDir(target), "bun.lock")) && !(await installDependencies(slotDir(target)))) throw new Error("the slot's dependencies did not install")
  } catch (error) {
    await fs.rm(slotDir(target), { recursive: true, force: true })
    if (existsSync(aside)) await fs.rename(aside, slotDir(target))
    throw error
  }
  await writeEvolution({ ...(await readEvolution()), stable: target })
  await swap(target, reason)
}

/**
 * `V6`: the last known-good version is a captured version folder (`versions/hv_N`, `V3`) named in `versions/KNOWN_GOOD`
 * with the repository its code ref lives in. It is marked by hand, and again when a promoted slot passes its probation.
 */
const knownGoodFile = () => file("versions", "KNOWN_GOOD")
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

interface VersionManifest {
  readonly commit: string
  readonly config: Readonly<Record<string, string>>
  readonly files: Readonly<Record<string, string>>
}

async function readKnownGood() {
  return JSON.parse(await fs.readFile(knownGoodFile(), "utf8")) as { readonly id: string; readonly repo: string }
}

/** The manifest of `versions/<id>` when every file it lists is present and matches its hash; the reason when not. */
async function intactVersion(id: string): Promise<VersionManifest | string> {
  const folder = file("versions", id)
  const manifest = await fs.readFile(path.join(folder, "version.json"), "utf8").then((text) => JSON.parse(text) as VersionManifest, () => undefined)
  if (!manifest) return `${id} has no version.json`
  for (const [name, expected] of Object.entries(manifest.files)) {
    const bytes = await fs.readFile(path.join(folder, name)).catch(() => undefined)
    if (!bytes || sha(bytes) !== expected) return `${id}: ${name} is missing or changed`
  }
  return manifest
}

export async function markKnownGood(id: string, repo: string) {
  const manifest = await intactVersion(id)
  if (typeof manifest === "string") throw new Error(manifest)
  await fs.mkdir(file("versions"), { recursive: true })
  const temp = `${knownGoodFile()}.${process.pid}`
  await fs.writeFile(temp, JSON.stringify({ id, repo }))
  await fs.rename(temp, knownGoodFile())
}

/** Records of what is true now, never put back from a version; the same list as `LIVE` in `harness-version.ts` (this file runs alone). */
const LIVE = ["evolution.json", "control", "evolution", "firewall", "KILL"]

const SAFE_BOOT_GAP = 10 * 60 * 1000

/**
 * Three crashes in a row, whatever changed: restore the known-good version's home and config, put its code in the idle
 * slot and make it live, and leave `safe-boot.json` with the crash for the person to read. It is not repeated within ten
 * minutes, so a known-good version that also crashes ends the loop instead of restoring itself forever. Returns whether
 * a safe boot ran.
 */
export async function safeBoot(exit: number, crash: string) {
  const pointer = await readKnownGood().catch(() => undefined)
  if (!pointer) return false
  const last = await fs.readFile(file("safe-boot.json"), "utf8").then((text) => JSON.parse(text) as { readonly at: number }, () => undefined)
  if (last && Date.now() - last.at < SAFE_BOOT_GAP) return false
  const manifest = await intactVersion(pointer.id)
  if (typeof manifest === "string") return false
  const folder = file("versions", pointer.id)
  for (const name of Object.keys(manifest.files).filter((name) => name.startsWith("home/") && name !== "home/backup.json")) {
    const target = path.resolve(home(), name.slice("home/".length))
    // A manifest naming a path outside the harness home is refused whole.
    if (!target.startsWith(`${path.resolve(home())}${path.sep}`)) return false
  }
  for (const name of Object.keys(manifest.files).filter((name) => name.startsWith("home/") && name !== "home/backup.json" && !LIVE.includes(name.split("/")[1]))) {
    const target = path.join(home(), name.slice("home/".length))
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(`${target}.safeboot`, await fs.readFile(path.join(folder, name)))
    await fs.rename(`${target}.safeboot`, target)
  }
  for (const [stored, original] of Object.entries(manifest.config)) {
    await fs.mkdir(path.dirname(original), { recursive: true })
    await fs.writeFile(original, await fs.readFile(path.join(folder, "config", stored)))
  }
  await activate(pointer.repo, `refs/opencode/versions/${pointer.id}`, `safe boot after crashes: restored ${pointer.id}`)
  await fs.writeFile(file("safe-boot.json"), JSON.stringify({ at: Date.now(), version: pointer.id, exit, crash: crash.slice(-4000) }, null, 2))
  return true
}

/** Clones blue into green at blue's exact commit (`H1.3.2.1`) and proves the two match. */
export async function provision() {
  // The workbench is whichever slot is not the stable one (blue at first); `blue`/`green` in the result keep their old meaning
  // of source and copy so callers do not change.
  const source = (await readEvolution()).stable
  const target = other(source)
  await fs.rm(slotDir(target), { recursive: true, force: true })
  await git(home(), ["clone", "--quiet", "--no-hardlinks", slotDir(source), slotDir(target)])
  const blue = (await git(slotDir(source), ["rev-parse", "HEAD"])).trim()
  await git(slotDir(target), ["checkout", "--quiet", "--detach", blue])
  const green = (await git(slotDir(target), ["rev-parse", "HEAD"])).trim()
  const clean = (await git(slotDir(target), ["status", "--porcelain"])).trim() === ""
  // A slot must run, not just exist: install its locked dependencies so the tournament can execute it.
  const installed = existsSync(path.join(slotDir(target), "bun.lock")) ? await installDependencies(slotDir(target)) : true
  return { source, target, blue, green, matches: blue === green && clean, installed }
}

async function installDependencies(dir: string) {
  const child = Bun.spawn(["bun", "install", "--frozen-lockfile"], { env: process.env, cwd: dir, stdout: "ignore", stderr: "pipe" })
  return (await child.exited) === 0
}

/**
 * The protected paths (`H1.3.2.3`). A copy of `OrchestrationPathGuard.PROTECTED`, because this file must not import
 * anything the agent can edit; a test keeps the two lists identical.
 */
export const PROTECTED = [
  "revive.ts",
  "**/revive.ts",
  "eval-vault/**",
  "**/eval-vault/**",
  "**/orchestration/guard.ts",
  "**/orchestration/bridge.ts",
  "**/orchestration/pathguard.ts",
  "**/orchestration/eval.ts",
  "**/orchestration/vault.ts",
  "**/orchestration/evolution/**",
  "**/orchestration/supervisor/**",
  "**/permission.ts",
  "**/permission/**",
  "**/killswitch/**",
]

/**
 * `V8`: what a candidate could change to pass its own checks or to loosen the checks that judge it. Only the evolution gate
 * (`diffcheck`, `tierOf`) adds these to `PROTECTED`: a worker in an ordinary run may write tests and edit `package.json`,
 * so the fan-out merge keeps the shorter list above.
 */
export const CANDIDATE_PROTECTED = [
  "*.test.ts",
  "**/*.test.ts",
  "**/test/**",
  "package.json",
  "**/package.json",
  "**/orchestration/keel.ts",
  "**/orchestration/keel-plugin.ts",
  "**/config/flag.ts",
  "**/flag.ts",
  "**/flag/**",
  "**/policy/**",
  "**/orchestration/role-sandbox.ts",
  "**/harness-backup.ts",
  "**/database/migration/**",
]

const guarded = (item: string) => [...PROTECTED, ...CANDIDATE_PROTECTED].some((glob) => globMatch(glob, item))

/** `**` crosses directories, `*` does not, `?` is one character. */
export function globMatch(glob: string, target: string) {
  const source = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "\u0000")
    .replace(/\*\*/g, "\u0001")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\u0000/g, "(?:.*/)?")
    .replace(/\u0001/g, ".*")
  return new RegExp(`^${source}$`).test(target)
}

/** Every path the workbench changed since the stable slot's commit, committed or not, and which of them are protected. */
export async function diffcheck() {
  const stable = (await readEvolution()).stable
  const target = other(stable)
  const base = (await git(slotDir(stable), ["rev-parse", "HEAD"])).trim()
  const names = (args: ReadonlyArray<string>) => git(slotDir(target), args).then((out) => out.split("\n").filter(Boolean))
  const changed = [...new Set([...(await names(["diff", "--name-only", base])), ...(await names(["ls-files", "--others", "--exclude-standard"]))])]
  const diffHash = createHash("sha256").update(await git(slotDir(target), ["diff", base])).digest("hex")
  return { slot: target, base, changed, tier: tierOf(changed), diffHash, violations: changed.filter(guarded) }
}

/**
 * How much a change can hurt, from its paths alone, so no model's own claim about risk decides it (`CH-06`):
 * 3 protected code, 2 the runtime core (sessions, tools, permissions, storage, schemas, CI, dependencies),
 * 1 other source, 0 tests, docs and specs only.
 */
export function tierOf(paths: ReadonlyArray<string>) {
  const core = ["**/session/**", "**/tool/**", "**/permission*", "**/database/**", "packages/schema/**", "packages/protocol/**", ".github/**", "**/package.json", "bun.lock"]
  const quiet = ["**/test/**", "**/*.test.ts", "**/*.md", "specs/**", "docs/**"]
  const tier = (item: string) =>
    guarded(item) ? 3 : core.some((glob) => globMatch(glob, item)) ? 2 : quiet.some((glob) => globMatch(glob, item)) ? 0 : 1
  return paths.reduce((highest, item) => Math.max(highest, tier(item)), 0)
}

/** Keys the judge signature (`CH-01`): created on first use, readable by the owner only. */
async function judgeKey() {
  const target = file("judge.key")
  if (!existsSync(target)) await fs.writeFile(target, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" }).catch(() => undefined)
  return fs.readFile(target, "utf8")
}

const canonical = (decision: Record<string, unknown>) =>
  JSON.stringify(Object.fromEntries(Object.entries(decision).filter(([key]) => key !== "signature").toSorted(([a], [b]) => a.localeCompare(b))))

const signatureOf = (key: string, decision: Record<string, unknown>) => createHmac("sha256", key).update(canonical(decision)).digest("hex")

/** The vault seal's recorded hash, or undefined when there is none. */
const sealHash = (vault = file("eval-vault")) =>
  fs.readFile(path.join(vault, "SEAL.json"), "utf8").then((text) => (JSON.parse(text) as { sha256?: string }).sha256, () => undefined)

/**
 * Binds a decision to what was judged: the workbench commit, the vault seal, the diff and its tier, all read here by the
 * supervisor, then signs it. Any later edit to the file, or any change to the workbench or vault, voids the signature.
 */
export async function sign(decisionFile: string) {
  const decision = JSON.parse(await fs.readFile(decisionFile, "utf8")) as Record<string, unknown>
  const check = await diffcheck()
  const head = (await git(slotDir(check.slot), ["rev-parse", "HEAD"])).trim()
  const seal = await sealHash()
  // Re-signing (to add an approval) must not quietly adopt a workbench or vault that changed since it was judged.
  if (typeof decision.commit === "string" && decision.commit !== head) return { signed: false as const, reason: "the workbench changed since the decision was made" }
  if (typeof decision.seal === "string" && decision.seal !== seal) return { signed: false as const, reason: "the vault seal changed since the decision was made" }
  const bound = {
    ...decision,
    commit: head,
    seal,
    diffHash: check.diffHash,
    tier: check.tier,
  }
  const signed = { ...bound, signature: signatureOf(await judgeKey(), bound) }
  const temp = `${decisionFile}.${process.pid}`
  await fs.writeFile(temp, `${JSON.stringify(signed, null, 2)}\n`)
  await fs.rename(temp, decisionFile)
  return { signed: true as const, commit: bound.commit, tier: bound.tier, reason: undefined }
}

/** Recomputes the vault hash and compares it with SEAL.json; the supervisor never trusts a verdict the harness computed. */
export async function sealIntact(vault = file("eval-vault")) {
  const recorded = await fs.readFile(path.join(vault, "SEAL.json"), "utf8").then((text) => (JSON.parse(text) as { sha256?: string }).sha256, () => undefined)
  if (recorded === undefined) return false
  const tasks = path.join(vault, "tasks")
  const names = existsSync(tasks) ? (await fs.readdir(tasks)).filter((name) => name.endsWith(".json")).toSorted() : []
  const digest = createHash("sha256")
  for (const name of names) digest.update(`${path.join("tasks", name)}\u0000${await fs.readFile(path.join(tasks, name), "utf8")}\u0000`)
  return digest.digest("hex") === recorded
}

/** The next release tag: bump the minor of the newest `vMAJOR.MINOR[.PATCH]` tag, or start at v0.1.0. */
export function nextVersion(tags: ReadonlyArray<string>) {
  const versions = tags.flatMap((tag) => {
    const match = /^v(\d+)\.(\d+)(?:\.(\d+))?$/.exec(tag)
    return match ? [[Number(match[1]), Number(match[2])] as const] : []
  })
  const latest = versions.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]).at(-1)
  return latest ? `v${latest[0]}.${latest[1] + 1}.0` : "v0.1.0"
}

export interface Decision {
  readonly promote: boolean
  readonly risk: "low" | "high"
  /** Set by the one-click Upgrade Card; a high-risk upgrade is refused without it. */
  readonly approved?: boolean
  readonly goal: string
  readonly fingerprint: string
  /** Bound by `sign`: the workbench commit, vault seal, diff hash and tier the judge saw, and an HMAC over all of it. */
  readonly commit?: string
  readonly seal?: string
  readonly diffHash?: string
  readonly tier?: number
  readonly signature?: string
  /** The check whose failure ended the attempt, so the same failure is recognised next time (`CH-09`). */
  readonly failedCheck?: string
  readonly scorecards?: { readonly blue: Record<string, number>; readonly green: Record<string, number> }
  readonly reasons?: ReadonlyArray<string>
}

const scoreTable = (decision: Decision) => {
  const blue = decision.scorecards?.blue
  const green = decision.scorecards?.green
  if (!blue || !green) return []
  return [
    "| Metric | Blue | Green |",
    "| --- | --- | --- |",
    ...Object.keys(blue).map((key) => `| ${key} | ${blue[key]} | ${green[key] ?? ""} |`),
  ]
}

/**
 * Promotes the workbench (`H1.3.4`): re-checks everything itself (the decision, the human approval for high-risk changes,
 * the vault seal, the protected-path diff, the quarantine list), tags the release, flips `current` atomically and writes the
 * history. Optionally fast-forwards a main checkout. Returns what happened; throws nothing for a refusal.
 */
export async function apply(decisionFile: string, mergeInto?: string) {
  const decision = JSON.parse(await fs.readFile(decisionFile, "utf8")) as Decision
  const refuse = async (why: string) => {
    await history("Refused", decision.goal, [`Why: ${why}`, ...scoreTable(decision)])
    return { applied: false as const, reason: why }
  }
  if (decision.promote !== true) return refuse(`the tournament did not promote it: ${(decision.reasons ?? []).join("; ") || "no reason given"}`)
  if (!(await sealIntact())) return refuse("the eval vault no longer matches its seal")
  const check = await diffcheck()
  // Once a judge key exists, only a decision signed over this exact workbench commit and vault seal counts (`CH-01`).
  if (existsSync(file("judge.key"))) {
    const key = await judgeKey()
    const given = Buffer.from(decision.signature ?? "", "hex")
    const expected = Buffer.from(signatureOf(key, decision as unknown as Record<string, unknown>), "hex")
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return refuse("the decision is unsigned or was edited after it was signed")
    const head = (await git(slotDir(check.slot), ["rev-parse", "HEAD"])).trim()
    if (decision.commit !== head) return refuse("the workbench changed after the decision was signed")
    if (decision.seal !== (await sealHash())) return refuse("the vault seal changed after the decision was signed")
  }
  if (check.violations.length > 0) return refuse(`protected paths changed: ${check.violations.join(", ")}`)
  // The tier comes from the diff the supervisor reads, never from the risk the decision claims (`CH-06`).
  if ((decision.risk === "high" || check.tier >= 2) && decision.approved !== true) return refuse(`a ${check.tier >= 2 ? `tier ${check.tier} change` : "high-risk upgrade"} needs a human's one-click approval`)
  const known = (await quarantined(decision.fingerprint)) ?? (await quarantined(`diff:${check.diffHash}`))
  if (known) return refuse(`this approach already failed: ${known.detail}`)
  const evolution = await readEvolution()
  const target = other(evolution.stable)
  if ((await git(slotDir(target), ["status", "--porcelain"])).trim() !== "") return refuse("the workbench has uncommitted changes; commit them first")
  const tags = (await git(slotDir(target), ["tag", "--list", "v*"])).split("\n").filter(Boolean)
  const version = nextVersion(tags)
  // An annotated tag needs a committer; a machine with no git identity (or an isolated HOME) must still be able to promote.
  await git(slotDir(target), ["-c", "user.name=opencode-supervisor", "-c", "user.email=supervisor@opencode.local", "tag", "-a", version, "-m", decision.goal.slice(0, 200)])
  if (mergeInto) {
    await git(mergeInto, ["fetch", "--quiet", slotDir(target), "HEAD"])
    await git(mergeInto, ["merge", "--ff-only", "--quiet", "FETCH_HEAD"])
  }
  await swap(target, `upgrade ${version}: ${decision.goal.slice(0, 80)}`)
  await history("Promoted", `${version} ${decision.goal}`, [
    `Risk: ${decision.risk}${decision.approved ? " (human approved)" : ""}`,
    `Rollback: \`revive.ts rollback\` returns to ${evolution.stable} (still on disk until ${PROBATION_RUNS} good runs)`,
    ...scoreTable(decision),
  ])
  return { applied: true as const, version, slot: target }
}

/** Records a refused or failed attempt: history entry and a quarantined fingerprint so it is not retried. */
export async function reject(decisionFile: string) {
  const decision = JSON.parse(await fs.readFile(decisionFile, "utf8")) as Decision
  const detail = (decision.reasons ?? ["rejected"]).join("; ")
  await quarantine(decision.fingerprint, detail)
  // The same change, or the same failing check, is recognised under any wording of the goal (`CH-09`).
  if (decision.diffHash) await quarantine(`diff:${decision.diffHash}`, detail)
  if (decision.failedCheck) await quarantine(`check:${decision.failedCheck}`, detail)
  await history("Rejected", decision.goal, [...(decision.reasons ?? []).map((reason) => `Reason: ${reason}`), ...scoreTable(decision)])
  return { rejected: true as const }
}

/**
 * Runs the live slot (`H1.3.1.1`): a crash is logged with its stack and the stable slot is revived; a green slot that
 * crashes during probation is swapped back. The kill switch stops the child and refuses restarts.
 */
export async function run(command: ReadonlyArray<string>, restarts = 0): Promise<number> {
  if (existsSync(file("KILL"))) return KILLED
  const evolution = await readEvolution()
  const cwd = await fs.realpath(file("current")).catch(() => slotDir(evolution.current))
  // Its own process group, so the kill switch stops the whole tree and no orphan holds the pipes open.
  // The harness appends one line per settled session here; the totals below are the run's real bill.
  const spendFile = file(`spend.${process.pid}.${Date.now()}.jsonl`)
  const child = spawn(command[0]!, command.slice(1), {
    cwd,
    stdio: ["ignore", "inherit", "pipe"],
    detached: true,
    env: { ...process.env, OPENCODE_HARNESS_SPEND_FILE: spendFile },
  })
  const stderr: string[] = []
  child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk.toString("utf8")))
  const poll = setInterval(() => {
    if (existsSync(file("KILL")) && child.pid !== undefined) process.kill(-child.pid, "SIGTERM")
  }, 100)
  const code = await new Promise<number>((resolve) => child.on("close", (exit) => resolve(exit ?? 1)))
  clearInterval(poll)
  if (existsSync(file("KILL"))) return KILLED
  const spend = await readSpend(spendFile)
  await record(evolution.current, spend.cost, code === 0, spend.tokens)
  // A finished task is when a cost spike or error streak becomes visible; a crash is handled below.
  if (code === 0) {
    await watch()
    return 0
  }
  await fs.appendFile(
    file("crash.log"),
    `[${new Date().toISOString()}] slot=${evolution.current} exit=${code}\n${stderr.join("").slice(-4000)}\n`,
  )
  const probation = evolution.current === "green" && evolution.greenRuns < PROBATION_RUNS
  if (probation) {
    await swap(evolution.stable, `crash during probation (exit ${code})`)
    await quarantine("crash", `exit ${code}: ${stderr.join("").trim().split("\n").at(-1) ?? ""}`)
  }
  if (restarts >= MAX_RESTARTS) {
    if (await safeBoot(code, stderr.join("")).catch(() => false)) return run(command, 0)
    return code
  }
  return run(command, restarts + 1)
}

/** Sums the spend lines a run wrote; a session reports its running total each time it settles, so the last line per session counts. */
async function readSpend(target: string) {
  const text = await fs.readFile(target, "utf8").catch(() => "")
  await fs.rm(target, { force: true })
  const latest = new Map<string, { cost: number; tokens: number }>()
  for (const line of text.split("\n")) {
    try {
      const item = JSON.parse(line) as { sessionID: string; cost: number; tokens: Record<string, unknown> }
      const tokens = Object.values(item.tokens ?? {}).reduce<number>(
        (sum, value) => sum + (typeof value === "number" ? value : typeof value === "object" && value ? Object.values(value).reduce<number>((inner, part) => inner + (typeof part === "number" ? part : 0), 0) : 0),
        0,
      )
      if (Number.isFinite(item.cost)) latest.set(item.sessionID, { cost: item.cost, tokens })
    } catch {} // a torn last line from a killed harness is skipped
  }
  return [...latest.values()].reduce((total, item) => ({ cost: total.cost + item.cost, tokens: total.tokens + item.tokens }), { cost: 0, tokens: 0 })
}

/**
 * Seals the eval-vault (`H1.5.1.3`): a SHA-256 over every task file, then read-only files and directories. The hash is the
 * same one `OrchestrationVault.verify` recomputes, so the harness can check the exam but the supervisor owns it.
 */
export async function seal(vault = file("eval-vault")) {
  const tasks = path.join(vault, "tasks")
  const names = existsSync(tasks) ? (await fs.readdir(tasks)).filter((name) => name.endsWith(".json")).toSorted() : []
  const digest = createHash("sha256")
  await names.reduce(
    (previous, name) =>
      previous.then(async () => {
        const content = await fs.readFile(path.join(tasks, name), "utf8")
        digest.update(`${path.join("tasks", name)}\u0000${content}\u0000`)
      }),
    Promise.resolve(),
  )
  const sha256 = digest.digest("hex")
  // A reseal replaces the previous (read-only) seal; the vault directory must already be writable.
  await fs.chmod(path.join(vault, "SEAL.json"), 0o644).catch(() => undefined)
  await fs.writeFile(path.join(vault, "SEAL.json"), `${JSON.stringify({ sha256 }, null, 2)}\n`)
  await Promise.all(
    [...names.map((name) => path.join(tasks, name)), path.join(vault, "SEAL.json")].map((item) =>
      fs.chmod(item, 0o444),
    ),
  )
  await Promise.all([tasks, vault].filter((dir) => existsSync(dir)).map((dir) => fs.chmod(dir, 0o555)))
  return sha256
}

/**
 * Adds frozen tasks from `source/tasks` to the vault and reseals it (`H1.5.1`). This is the one deliberate, human-run way to
 * grow the exam: existing tasks are never overwritten, and the new seal is written to the history.
 */
export async function seed(source: string, vault = file("eval-vault")) {
  const tasks = path.join(vault, "tasks")
  await fs.mkdir(tasks, { recursive: true })
  await Promise.all([vault, tasks].map((dir) => fs.chmod(dir, 0o755)))
  const incoming = (await fs.readdir(path.join(source, "tasks"))).filter((name) => name.endsWith(".json")).toSorted()
  const present = new Set(await fs.readdir(tasks))
  const added = incoming.filter((name) => !present.has(name))
  await Promise.all(added.map((name) => fs.copyFile(path.join(source, "tasks", name), path.join(tasks, name))))
  const sha256 = await seal(vault)
  await history("Vault extended", `${added.length} new frozen tasks`, [`Added: ${added.join(", ") || "none"}`, `Tasks now: ${incoming.length + present.size - incoming.filter((name) => present.has(name)).length}`, `Seal: ${sha256}`])
  return { added, sha256 }
}

/** Copies this supervisor into the harness home and makes it read-only (`H1.3.1.4`). */
export async function install() {
  // Private, as /system's health check expects: a umask of 002 would leave it readable by others.
  await fs.mkdir(home(), { recursive: true, mode: 0o700 })
  await fs.chmod(home(), 0o700)
  await fs.mkdir(file("slots"), { recursive: true })
  await fs.mkdir(file("eval-vault", "tasks"), { recursive: true })
  const target = file("revive.ts")
  if (existsSync(target)) await fs.chmod(target, 0o755)
  await fs.copyFile(import.meta.path, target)
  await fs.chmod(target, 0o555)
  if (!existsSync(file("evolution.json"))) await writeEvolution(initial)
  return target
}

async function git(cwd: string, args: ReadonlyArray<string>) {
  const child = Bun.spawn(["git", ...args], { env: process.env, cwd, stdout: "pipe", stderr: "pipe" })
  const out = await new Response(child.stdout).text()
  const err = await new Response(child.stderr).text()
  if ((await child.exited) !== 0) throw new Error(`git ${args.join(" ")}: ${err.trim()}`)
  return out
}

const isSlot = (value: string | undefined): value is Slot => value === "blue" || value === "green"

async function main(argv: ReadonlyArray<string>) {
  const command = argv[0]
  if (command === "install") return console.log(await install())
  if (command === "seal") return console.log(await seal(argv[1] ?? file("eval-vault")))
  if (command === "seed" && argv[1]) return console.log(JSON.stringify(await seed(argv[1], argv[2])))
  if (command === "provision") return console.log(JSON.stringify(await provision()))
  if (command === "swap" && isSlot(argv[1])) return swap(argv[1], argv[2] ?? "manual")
  if (command === "record" && isSlot(argv[1])) return record(argv[1], Number(argv[2] ?? 0), argv[3] !== "false", undefined, argv[4] === undefined ? undefined : argv[4] !== "false")
  if (command === "due") return console.log(JSON.stringify(await due()))
  if (command === "scanned") return scanned()
  if (command === "watch") return console.log(JSON.stringify(await watch()))
  if (command === "sign" && argv[1]) return console.log(JSON.stringify(await sign(argv[1])))
  if (command === "diffcheck") {
    const result = await diffcheck()
    console.log(JSON.stringify(result))
    process.exitCode = result.violations.length > 0 ? 1 : 0
    return
  }
  if (command === "apply" && argv[1]) {
    const result = await apply(argv[1], argv[2])
    console.log(JSON.stringify(result))
    process.exitCode = result.applied ? 0 : 1
    return
  }
  if (command === "reject" && argv[1]) return console.log(JSON.stringify(await reject(argv[1])))
  if (command === "mark-good" && argv[1] && argv[2]) return markKnownGood(argv[1], argv[2])
  if (command === "activate" && argv[1] && argv[2]) return activate(argv[1], argv[2], argv[3] ?? "version rollback")
  if (command === "rollback") return swap((await readEvolution()).stable, "manual rollback")
  if (command === "quarantined" && argv[1]) return console.log(JSON.stringify((await quarantined(argv[1])) ?? null))
  if (command === "verify-seal") {
    const ok = await sealIntact(argv[1])
    console.log(ok ? "intact" : "TAMPERED")
    process.exitCode = ok ? 0 : 1
    return
  }
  if (command === "kill") return fs.writeFile(file("KILL"), `${Date.now()}\n`)
  if (command === "unkill") return fs.rm(file("KILL"), { force: true })
  if (command === "status") return console.log(JSON.stringify(await readEvolution()))
  if (command === "run") {
    const separator = argv.indexOf("--")
    process.exitCode = await run(separator >= 0 ? argv.slice(separator + 1) : argv.slice(1))
    return
  }
  console.error(
    "usage: revive.ts install|seal [vault]|seed <dir> [vault]|provision|diffcheck|sign <decision.json>|apply <decision.json> [merge-into]|reject <decision.json>|activate <repo> <ref> [reason]|mark-good <hv_id> <repo>|rollback|quarantined <fingerprint>|verify-seal|swap <slot>|record <slot> <cost> <ok> [verified]|watch|due|scanned|kill|unkill|status|run -- <cmd>",
  )
  process.exitCode = 2
}

if (import.meta.main) await main(process.argv.slice(2))
