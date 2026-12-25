export * as HarnessFirewall from "./firewall.js"

import { createHash, randomUUID } from "crypto"
import fs from "fs"
import os from "os"
import path from "path"
import { fileURLToPath } from "url"
import { Context, Effect, Stream } from "effect"
import { Account } from "@opencode/util/account"
import { Global } from "@opencode/util/global"
import { Failed, type Files } from "../environment/files.js"
import { OrchestrationHome } from "../orchestration/home.js"
import { OrchestrationKeel } from "../orchestration/keel.js"
import { LaptopSandbox } from "../orchestration/laptop/sandbox.js"

/**
 * Task-only execution firewall (item 0.6). During ordinary work the running harness never writes its own source, Git
 * metadata, installation, Keel code and policy, release controller or global config. The inventory below is computed once
 * from process facts (this module's own file, the executable, the environment at start) and held in memory, so nothing a
 * session writes can change what is protected.
 *
 * Enforcement points, outermost first:
 * - the tool gate (`toolRefusal`, called from `tool.ts` for every call, plugin and MCP tools included): a clear refusal before
 *   anything runs. It reads arguments and command text, so it is a first check, not isolation.
 * - the host file seam (`guardFiles`, wrapped around `localFiles`): every file mutation a tool, Code Mode or a server endpoint
 *   makes is judged on its canonical path at the moment it runs (symlinks, aliases, hard links, renames, deletes).
 * - the operating system (`confineShell`, `confineCommand`, the tail of `LaptopSandbox.bwrapArgs`): shells, their children,
 *   local MCP servers and every bubblewrap profile see protected roots read-only. Where that cannot be guaranteed the route
 *   fails closed.
 * - Git run by the harness itself (`gitDenial`): orchestration worktrees, merges and resets never touch a protected repository.
 *
 * Only a manually authorized `/evolve` candidate may ever hold write authority, through a grant minted by the trusted
 * controller (`claimIssuer`, held by the item 3.4 controller): a grant needs a live manual authorization for its mission and
 * worktree, never overlaps a protected root, expires, and is revoked with its mission.
 */

export type Category = "source" | "git" | "installation" | "keel" | "release" | "config" | "operator" | "unconfined"
export type FileOperation = "write" | "append" | "remove" | "move" | "mkdir"
export type Operation = FileOperation | "git" | "shell" | "evolve" | "computer_use"

/**
 * `both`: judged by the file seam and read-only at the OS boundary. `top`: OS boundary only; the folder's top level is
 * read-only while its existing subfolders that are not themselves protected stay writable (the global config folder, so a new
 * `opencode.jsonc` cannot appear beside the protected one while `skills/` and `agents/` stay usable).
 */
export interface Root {
  readonly path: string
  readonly category: Category
  readonly enforce?: "both" | "top"
  /** For a `top` root: the file seam also refuses names like this directly in the folder, so a file created later is covered. */
  readonly files?: RegExp
  /** For a `top` root: the subfolder evolution candidates live in, which does not count as overlapping it. */
  readonly candidates?: string
}

export interface Denial {
  readonly category: Category
  readonly operation: Operation
  /** The target relative to its protected root; never an absolute path. */
  readonly relative: string
  readonly reason: string
  readonly message: string
}

const LABEL: Record<Category, string> = {
  source: "harness source",
  git: "harness Git metadata",
  installation: "the installed harness",
  keel: "Keel's protected files",
  release: "the release controller",
  config: "the global harness config",
  operator: "an operator-protected path",
  unconfined: "an execution route no sandbox confines",
}

const GUIDANCE =
  "Normal tasks run with task-only authority: OpenCode's own source, Git metadata, installation, Keel files, release controller and global config are read-only here, enforced outside the model. " +
  "Continue the user's task without this change, or report what is blocked. If OpenCode itself needs a fix, describe the defect to the user; harness code changes only through a manually started /evolve."

/** The person-facing name of a protected category (`§9.9` Protected resources). */
export const label = (category: Category) => LABEL[category]

export const message = (category: Category, operation: Operation, relative: string) =>
  `Harness protection refused to ${operation} ${LABEL[category]} (${category}:${relative}). ${GUIDANCE}`

// ---------------------------------------------------------------- canonical paths

const within = (target: string, root: string) => target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep)

/** The path every link on the way resolved, a dangling final link included, so a link into a protected root is judged by where it leads. */
export const canonical = (target: string, depth = 0): string => {
  const absolute = path.resolve(target)
  try {
    return fs.realpathSync(absolute)
  } catch {}
  if (depth > 40) return absolute
  try {
    if (fs.lstatSync(absolute).isSymbolicLink()) return canonical(path.resolve(path.dirname(absolute), fs.readlinkSync(absolute)), depth + 1)
  } catch {}
  const parent = path.dirname(absolute)
  return parent === absolute ? absolute : path.join(canonical(parent, depth + 1), path.basename(absolute))
}

// ---------------------------------------------------------------- inventory

/** The checkout this module runs from: the nearest folder above it holding `.git`, when the module sits under its `packages/`. */
export const checkoutOf = (moduleFile: string) => {
  if (!path.isAbsolute(moduleFile) || moduleFile.startsWith("/$bunfs")) return undefined
  for (let dir = path.dirname(moduleFile); dir !== path.dirname(dir); dir = path.dirname(dir))
    if (fs.existsSync(path.join(dir, ".git"))) return within(moduleFile, path.join(dir, "packages")) ? dir : undefined
  return undefined
}

const read = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8").trim()
  } catch {
    return undefined
  }
}

/** The Git common dir of a checkout and every worktree it lists, so a linked worktree elsewhere is protected too. */
const gitRoots = (checkout: string): Root[] => {
  const dotGit = path.join(checkout, ".git")
  const linked = fs.statSync(dotGit, { throwIfNoEntry: false })?.isFile()
  const gitdir = linked ? path.resolve(checkout, read(dotGit)?.replace(/^gitdir:\s*/, "") ?? dotGit) : dotGit
  const commondir = read(path.join(gitdir, "commondir"))
  const common = commondir ? path.resolve(gitdir, commondir) : gitdir
  const worktrees = (() => {
    try {
      return fs.readdirSync(path.join(common, "worktrees"))
    } catch {
      return []
    }
  })().flatMap((name) => {
    const entry = read(path.join(common, "worktrees", name, "gitdir"))
    return entry ? [path.dirname(path.resolve(common, "worktrees", name, entry))] : []
  })
  return [
    { path: common, category: "git" },
    ...(path.basename(common) === ".git" ? [{ path: path.dirname(common), category: "source" as const }] : []),
    // A candidate worktree of a manual /evolve mission (`<data>/evolve/evolve-a-b-c/source`) is candidate code, not
    // stable source: it stays writable for its development session, which is itself confined to it (`restrictSession`).
    ...worktrees.filter((dir) => !CANDIDATE_WORKTREE.test(dir)).map((dir) => ({ path: dir, category: "source" as const })),
  ]
}

const CANDIDATE_WORKTREE = /[\\/]evolve[\\/]evolve-[a-z0-9]+-[a-z0-9]+-[a-z0-9]+[\\/]source$/

const SHARED_BIN = new Set(["/bin", "/sbin", "/usr/bin", "/usr/sbin", "/usr/local/bin", path.join(os.homedir(), ".local", "bin")])

// The release controller's own files inside the harness home. Laptop workspaces, sandboxes and journals there stay writable.
const RELEASE = ["revive.ts", "slots", "current", "versions", "eval-vault", "evolution.json", "decision.json", "quarantine", "scout.json", "UPGRADE_HISTORY.md", "panic-shortcut.js", "firewall", "evolution", "project-plugins.json", "control", "backups", "recover.ts", "upgrades", "asset-backups", "archive", "receipts", "releases", "secrets"]
const DATABASE_FILE = /\.db(-wal|-shm)?$/

const registeredCheckout = (candidate: string | undefined) => {
  if (!candidate || !path.isAbsolute(candidate)) return undefined
  const resolved = canonical(candidate)
  const hasGit = fs.existsSync(path.join(resolved, ".git"))
  const hasPackages = fs.statSync(path.join(resolved, "packages"), { throwIfNoEntry: false })?.isDirectory() === true
  return hasGit && hasPackages ? resolved : undefined
}

export const discover = (input: {
  readonly moduleFile: string
  readonly execPath: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly home: string
  readonly configDir: string
  readonly dataDir?: string
}): ReadonlyArray<Root> => {
  const harnessHome = input.env.OPENCODE_HARNESS_HOME && path.isAbsolute(input.env.OPENCODE_HARNESS_HOME) ? input.env.OPENCODE_HARNESS_HOME : path.join(input.home, ".opencode-harness")
  // Collect the deduplicated union of all discovered checkouts so OPENCODE_HARNESS_SOURCE can only narrow, never shadow.
  const checkouts = [
    ...new Set(
      [
        checkoutOf(input.moduleFile),
        registeredCheckout(path.join(harnessHome, "current")),
        registeredCheckout(input.env.OPENCODE_HARNESS_SOURCE),
      ].filter((dir): dir is string => dir !== undefined),
    ),
  ]
  const installed = /^opencode/i.test(path.basename(input.execPath))
    ? [input.execPath, ...(SHARED_BIN.has(path.dirname(input.execPath)) ? [] : [path.dirname(input.execPath)])]
    : []
  const keel = OrchestrationKeel.roots(input.env, input.home)
  // The databases hold saved permissions, `/evolve` authorizations and releases: a task that writes them grants itself all of that.
  const { dataDir } = input
  const databases = [
    ...(dataDir && fs.existsSync(dataDir) ? fs.readdirSync(dataDir) : [])
      .filter((name) => DATABASE_FILE.test(name))
      .map((name) => path.join(dataDir!, name)),
    ...(input.env.OPENCODE_DB && path.isAbsolute(input.env.OPENCODE_DB) ? ["", "-wal", "-shm"].map((end) => input.env.OPENCODE_DB + end) : []),
  ]
  const configs = [...new Set([input.configDir, ...(input.env.OPENCODE_CONFIG_DIR && path.isAbsolute(input.env.OPENCODE_CONFIG_DIR) ? [input.env.OPENCODE_CONFIG_DIR] : [])])]
  const listed: Root[] = [
    ...checkouts.flatMap((checkout) => [{ path: checkout, category: "source" as const }, ...gitRoots(checkout)]),
    ...installed.map((item) => ({ path: item, category: "installation" as const })),
    ...RELEASE.map((name) => ({ path: path.join(harnessHome, name), category: "release" as const })),
    ...databases.map((item) => ({ path: item, category: "release" as const })),
    ...(dataDir ? [{ path: dataDir, category: "release" as const, enforce: "top" as const, files: DATABASE_FILE, candidates: path.join(dataDir, "evolve") }] : []),
    // Whole, not by name: a policy file that does not exist yet (`extensions.json`, `safe-boot.json`) could otherwise be planted.
    { path: harnessHome, category: "release", enforce: "top", files: /./ },
    // All of Keel, its database and evidence included, is read-only to sessions: the harness writes Keel records through its
    // authorized interface (`keel.call`), which runs outside any sandbox, so a shell cannot forge or erase them.
    ...keel.map((root) => ({ path: root, category: "keel" as const })),
    ...configs.flatMap((dir): Root[] => [
      ...["opencode.json", "opencode.jsonc", "config.json", "package.json", "plugin", "plugins"].map((name) => ({ path: path.join(dir, name), category: "config" as const })),
      { path: dir, category: "config", enforce: "top" },
    ]),
    ...(input.env.OPENCODE_PROTECTED_ROOTS ?? "").split(path.delimiter).filter((item) => path.isAbsolute(item)).map((item) => ({ path: item, category: "operator" as const })),
  ]
  const seen = new Set<string>()
  return Object.freeze(
    listed
      .flatMap((root) => [...new Set([path.resolve(root.path), canonical(root.path)])].map((item) => ({ ...root, path: item })))
      .filter((root) => {
        const key = `${root.path}\0${root.enforce ?? "both"}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .map((root) => Object.freeze(root)),
  )
}

let computed: ReadonlyArray<Root> | undefined
/** This process's inventory, computed on first use from facts a session cannot change, then never again. */
export const inventory = (): ReadonlyArray<Root> =>
  (computed ??= discover({
    moduleFile: fileURLToPath(import.meta.url),
    execPath: process.execPath,
    env: { ...process.env },
    home: os.homedir(),
    configDir: Global.Path.config,
    dataDir: Global.Path.data,
  }))

// ---------------------------------------------------------------- execution purpose and candidate grants

export type Purpose = "task" | "evolution_candidate"

/** Every session runs as a normal task. A candidate purpose exists only inside a grant the trusted controller mints. */
export const purpose = (): Purpose => "task"

export interface CandidateGrant {
  readonly purpose: "evolution_candidate"
  readonly userAction: string
  readonly candidateRoot: string
  readonly mission: string
  readonly revision: number
  readonly expiresAt: number
  readonly worker: string
}

/**
 * `§8.17`: a person's manual evolution authorization, issued only through the trusted issuer (the trusted UI path of
 * item 3.4 claims it at startup). It names the mission, the candidate worktree and how long the authority may last. A
 * grant can be minted only against a live authorization, so no chat message, skill, tool, flag or candidate process can
 * produce write authority: none of them holds the issuer or the authorization object.
 */
export interface EvolutionAuthorization {
  readonly id: string
  readonly mission: string
  readonly userAction: string
  readonly candidateRoot: string
  readonly issuedAt: number
  readonly expiresAt: number
}

/** The longest a single candidate grant may last before it must be minted again under a live authorization. */
export const MAX_GRANT_MS = 4 * 60 * 60 * 1000
/** The longest a manual authorization may last; a longer mission is authorized again by the person. */
export const MAX_AUTHORIZATION_MS = 24 * 60 * 60 * 1000

// The authoritative state of grants and authorizations lives here, keyed by the frozen object handed out, so a copy,
// a hand-built object or an edited one authorizes nothing: every decision reads this record, never the object's fields.
// In memory only, so a restart revokes everything.
interface GrantRecord {
  readonly mission: string
  readonly candidateRoot: string
  readonly expiresAt: number
}
interface AuthorizationRecord {
  readonly mission: string
  readonly userAction: string
  readonly candidateRoot: string
  readonly expiresAt: number
}
const grants = new WeakMap<CandidateGrant, GrantRecord>()
const authorizations = new WeakMap<EvolutionAuthorization, AuthorizationRecord>()
const byMission = new Map<string, { readonly authorizations: Set<EvolutionAuthorization>; readonly grants: Set<CandidateGrant> }>()
let issued = false

const missionOf = (mission: string) => {
  const found = byMission.get(mission)
  if (found) return found
  const created = { authorizations: new Set<EvolutionAuthorization>(), grants: new Set<CandidateGrant>() }
  byMission.set(mission, created)
  return created
}

const prune = () => {
  const now = Date.now()
  for (const [mission, entry] of byMission) {
    for (const authorization of entry.authorizations) if ((authorizations.get(authorization)?.expiresAt ?? 0) <= now) entry.authorizations.delete(authorization)
    for (const grant of entry.grants) if ((grants.get(grant)?.expiresAt ?? 0) <= now) entry.grants.delete(grant)
    if (entry.authorizations.size === 0 && entry.grants.size === 0) byMission.delete(mission)
  }
}

/** `§9.9` Active grants: each mission's live authorizations and candidate grants, from this process's record (expired ones pruned). */
export const activeGrants = () => {
  prune()
  return [...byMission].map(([mission, entry]) => ({
    mission,
    authorizations: entry.authorizations.size,
    grants: entry.grants.size,
    expiresAt: Math.max(
      0,
      ...[...entry.authorizations].map((item) => authorizations.get(item)?.expiresAt ?? 0),
      ...[...entry.grants].map((item) => grants.get(item)?.expiresAt ?? 0),
    ),
  }))
}

export interface Issuer {
  /** Records a person's manual authorization for one mission's candidate worktree. */
  readonly authorize: (input: {
    readonly mission: string
    readonly userAction: string
    readonly candidateRoot: string
    readonly ttlMs: number
    /** More roots to keep out of the candidate root, on top of the process inventory (never fewer). */
    readonly roots?: ReadonlyArray<Root>
  }) => { readonly ok: true; readonly authorization: EvolutionAuthorization } | { readonly ok: false; readonly reason: string }
  /** Ends a mission's authority: its authorizations and every grant minted from them stop authorizing at once. */
  readonly revokeMission: (mission: string) => void
}

const protectedRoots = (extra?: ReadonlyArray<Root>) => [...inventory(), ...(extra ?? [])]

/** Why a candidate root is not acceptable: it must be its own real folder, apart from every protected root. */
const rootProblem = (candidateRoot: string, roots: ReadonlyArray<Root>) => {
  if (!path.isAbsolute(candidateRoot)) return "the candidate root must be an absolute path"
  const real = canonical(candidateRoot)
  if (real !== path.resolve(candidateRoot)) return "the candidate root must be a real folder, not reached through a link"
  const overlap = roots.find((root) => {
    const place = canonical(root.path)
    if (within(place, real)) return true
    return within(real, place) && !(root.candidates && within(real, canonical(root.candidates)))
  })
  if (overlap) return `the candidate root overlaps ${LABEL[overlap.category]}`
  return undefined
}

/**
 * The one issuer of evolution authority for this process. `harness/issuer.ts` claims it as it loads, and the server
 * entry imports that module before anything else, so it is taken before any plugin, MCP server or Code Mode script
 * can run; every later call gets nothing. In-process code cannot be isolated from other in-process code, so the hard
 * boundary is the process: a candidate build, its tests and its servers run apart and never hold the issuer.
 */
export const claimIssuer = (): Issuer | undefined => {
  if (issued) return undefined
  issued = true
  return {
    authorize: (input) => {
      prune()
      if (!input.mission.trim() || !input.userAction.trim()) return { ok: false, reason: "an authorization needs a mission and the person's action" }
      if (!(input.ttlMs > 0) || input.ttlMs > MAX_AUTHORIZATION_MS) return { ok: false, reason: `an authorization lasts more than 0 ms and at most ${MAX_AUTHORIZATION_MS} ms` }
      const problem = rootProblem(input.candidateRoot, protectedRoots(input.roots))
      if (problem) return { ok: false, reason: problem }
      const now = Date.now()
      const record: AuthorizationRecord = { mission: input.mission, userAction: input.userAction, candidateRoot: canonical(input.candidateRoot), expiresAt: now + input.ttlMs }
      const authorization: EvolutionAuthorization = Object.freeze({ id: `evauth_${randomUUID()}`, ...record, issuedAt: now })
      authorizations.set(authorization, record)
      missionOf(input.mission).authorizations.add(authorization)
      return { ok: true, authorization }
    },
    revokeMission: (mission) => {
      const found = byMission.get(mission)
      if (!found) return
      for (const authorization of found.authorizations) authorizations.delete(authorization)
      for (const grant of found.grants) grants.delete(grant)
      byMission.delete(mission)
    },
  }
}

/**
 * Mints a narrowly scoped, revocable grant for one worker inside the authorized candidate worktree. It never outlives
 * its authorization or `MAX_GRANT_MS`, and a grant cannot be extended or transferred: a longer or different scope needs
 * a new grant against a live authorization, which only the trusted controller holds.
 */
export const mintCandidateGrant = (input: {
  readonly authorization?: EvolutionAuthorization
  readonly candidateRoot: string
  readonly revision: number
  readonly ttlMs: number
  readonly worker: string
  /** More roots to keep out, on top of the process inventory (never fewer). */
  readonly roots?: ReadonlyArray<Root>
}): { readonly ok: true; readonly grant: CandidateGrant } | { readonly ok: false; readonly reason: string } => {
  const authority = input.authorization ? authorizations.get(input.authorization) : undefined
  if (!authority || authority.expiresAt <= Date.now())
    return { ok: false, reason: "No live manual /evolve authorization: candidate write authority comes only from the trusted controller." }
  const problem = rootProblem(input.candidateRoot, protectedRoots(input.roots)) ?? rootProblem(authority.candidateRoot, protectedRoots(input.roots))
  if (problem) return { ok: false, reason: problem }
  const root = canonical(input.candidateRoot)
  if (!within(root, authority.candidateRoot)) return { ok: false, reason: "the grant's root is outside the authorized candidate worktree" }
  if (!(input.ttlMs > 0) || !input.worker.trim()) return { ok: false, reason: "a grant needs a positive lifetime and a worker" }
  const record: GrantRecord = { mission: authority.mission, candidateRoot: root, expiresAt: Math.min(authority.expiresAt, Date.now() + Math.min(input.ttlMs, MAX_GRANT_MS)) }
  const grant: CandidateGrant = Object.freeze({
    purpose: "evolution_candidate" as const,
    userAction: authority.userAction,
    revision: input.revision,
    worker: input.worker,
    ...record,
  })
  grants.set(grant, record)
  missionOf(authority.mission).grants.add(grant)
  return { ok: true, grant }
}

export const revoke = (grant: CandidateGrant) => {
  const record = grants.get(grant)
  grants.delete(grant)
  if (record) byMission.get(record.mission)?.grants.delete(grant)
}

/**
 * Whether a live grant covers the target. The root compared is the one recorded at mint time; a worktree since replaced
 * by a link (or now overlapping a protected root) authorizes nothing.
 */
export const authorizes = (grant: CandidateGrant | undefined, target: string) => {
  const record = grant ? grants.get(grant) : undefined
  if (!record || record.expiresAt <= Date.now()) return false
  if (canonical(record.candidateRoot) !== record.candidateRoot || rootProblem(record.candidateRoot, inventory())) return false
  return within(canonical(target), record.candidateRoot)
}

// ---------------------------------------------------------------- session confinement

// Sessions confined to a set of folders (an evolution mission's development and review sessions to their candidate).
// Narrowing only: confining a session can never let it write anything the inventory protects, so this needs no authority.
const confined = new Map<string, { readonly roots: ReadonlyArray<string>; readonly readable: ReadonlyArray<string> }>()
/** How many sessions run confined to their own folders now. */
export const confinedCount = () => confined.size
// Candidate folders of evolution missions: only a session confined inside one may write there (the trusted engine writes
// with its own process, outside the file seam). Narrowing only, like confinement.
const candidates = new Set<string>()

/**
 * Confines a session's file writes and shell to the given folders, on top of every protection. Empty: no writes at all.
 * `readable`: folders its shell may read, never write, even inside a place hidden from confined shells.
 */
export const restrictSession = (sessionID: string, roots: ReadonlyArray<string>, readable: ReadonlyArray<string> = []) => {
  confined.set(sessionID, { roots: roots.map((root) => canonical(root)), readable })
}

export const releaseSession = (sessionID: string) => {
  confined.delete(sessionID)
}

/** A session created by (or under) a confined session is confined to the same folders: subagents never widen it. */
export const inheritConfinement = (from: ReadonlyArray<string | undefined>, to: string) => {
  const held = from.map((id) => (id === undefined ? undefined : confined.get(id))).find((item) => item !== undefined)
  if (held) confined.set(to, held)
}

/** The folders a session is confined to, or undefined when it is not confined. */
export const confinedRoots = (sessionID: string | undefined) => (sessionID === undefined ? undefined : confined.get(sessionID)?.roots)

/** Marks an evolution candidate's folder: ordinary sessions and tasks may not write inside it. */
export const protectCandidate = (root: string) => {
  candidates.add(canonical(root))
}

/** Why the session may not write the target, or undefined: outside its confinement, or inside a candidate not its own. */
export const confinement = (sessionID: string | undefined, target: string, operation: Operation): Denial | undefined => {
  const roots = confinedRoots(sessionID)
  const real = canonical(target)
  if (roots && !roots.some((root) => within(real, root)))
    return {
      category: "source",
      operation,
      relative: path.basename(real),
      reason: "outside the folders this session is confined to",
      message: `Harness protection: this session may write only inside its evolution candidate${roots.length > 0 ? ` (${roots.join(", ")})` : " (it is read-only)"}; ${path.basename(real)} is outside it.`,
    }
  const candidate = [...candidates].find((root) => within(real, root))
  if (candidate && !(roots ?? []).some((root) => within(root, candidate)))
    return {
      category: "source",
      operation,
      relative: path.relative(candidate, real) || path.basename(real),
      reason: "inside an evolution candidate that this session does not develop",
      message: `Harness protection: ${path.basename(real)} belongs to an evolution candidate; only that mission's development session may change it.`,
    }
  return undefined
}

/**
 * The files that hold the background server's password. Whoever has it can act as the person (install, change settings, start
 * and authorize), so no task may read them, by shell, local program or file tool.
 */
export const isServerPassword = (target: string) => {
  const file = canonical(target)
  if (inGateway(file) || otherRequests().some((item) => canonical(item) === file)) return true
  return /^service.*\.json/.test(path.basename(file)) && serverFolders().some((dir) => canonical(dir) === path.dirname(file))
}
/** Where OmniRoute keeps the person's account sign-ins and the token that manages it: hidden whole, like the password. */
const gatewayFolders = () =>
  [
    ...(process.env.DATA_DIR && path.isAbsolute(process.env.DATA_DIR) && fs.existsSync(path.join(process.env.DATA_DIR, "storage.sqlite")) ? [process.env.DATA_DIR] : []),
    path.join(os.homedir(), ".omniroute"),
    path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "omniroute"),
    ...otherProfiles(),
  ]
    .filter((dir) => fs.existsSync(dir))
    .map((dir) => canonical(dir))
/** Everything that belongs to the profiles this process does not run as: their conversations, sign-ins and passwords. */
const otherProfiles = () => {
  const home = os.homedir()
  const root = Account.profilesRoot(home)
  if (!process.env.OPENCODE_PROFILE || !fs.existsSync(root)) return [root]
  return [
    ...fs.readdirSync(root).filter((name) => name !== process.env.OPENCODE_PROFILE).map((name) => path.join(root, name)),
    ...[".local/share/opencode", ".local/state/opencode", ".config/opencode", ".opencode-harness"].map((name) => path.join(home, name)),
  ]
}
/** The requests Keel wrote down for the usual setup, whose folder a profile still needs for Keel's program. */
const otherRequests = () =>
  process.env.OPENCODE_PROFILE ? ["keel.db", "keel.db-wal", "keel.db-shm"].map((name) => path.join(os.homedir(), ".local", "share", "keel", name)) : []
const inGateway = (file: string) => gatewayFolders().some((dir) => within(file, dir))
const serverFolders = () => [
  path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "opencode"),
  path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "opencode"),
  ...(process.env.OPENCODE_CONFIG_DIR ? [process.env.OPENCODE_CONFIG_DIR] : []),
]
const serverPasswords = () =>
  serverFolders()
    .filter((dir) => fs.existsSync(dir))
    .flatMap((dir) => fs.readdirSync(dir).map((name) => canonical(path.join(dir, name))))
    .concat(otherRequests().filter((file) => fs.existsSync(file)).map((file) => canonical(file)))
    .filter(isServerPassword)
/**
 * Every folder above `targets` that this user could rename, bound onto itself: a mount point cannot be renamed, so a shell
 * cannot move a protected or hidden folder to a name the next shell does not know.
 */
const pinned = (targets: ReadonlyArray<string>) => {
  const above = (dir: string): ReadonlyArray<string> => (path.dirname(dir) === dir ? [] : [...above(path.dirname(dir)), path.dirname(dir)])
  const writable = (dir: string) => {
    try {
      fs.accessSync(dir, fs.constants.W_OK)
      return true
    } catch {
      return false
    }
  }
  return [...new Set(targets.flatMap(above))]
    .filter((dir) => path.dirname(dir) !== dir && writable(path.dirname(dir)) && fs.existsSync(dir))
    .toSorted((x, y) => x.length - y.length)
    .flatMap((dir) => ["--bind", dir, dir])
}

/** Credentials and live services a confined process must not read or reach, hidden behind empty mounts. */
export const secretPlaces = () => {
  const home = os.homedir()
  const runtime = process.env.XDG_RUNTIME_DIR ?? (typeof process.getuid === "function" ? `/run/user/${process.getuid()}` : undefined)
  const data = process.env.XDG_DATA_HOME ?? path.join(home, ".local", "share")
  const state = process.env.XDG_STATE_HOME ?? path.join(home, ".local", "state")
  const folders = [".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".password-store", path.join(".config", "gh"), path.join(".config", "gcloud"), path.join(".config", "opencode")]
    .map((name) => path.join(home, name))
    // The evolution engine's own state (snapshot keys, release checkpoints and stages) is never readable by confined code.
    .concat([path.join(data, "opencode"), path.join(state, "opencode"), path.join(OrchestrationHome.dir(), "evolution"), ...(runtime ? [runtime] : []), ...gatewayFolders()])
  const files = [".netrc", ".git-credentials", ".npmrc", ".pypirc"].map((name) => path.join(home, name)).concat(["/var/run/docker.sock", "/run/docker.sock"])
    .concat(serverPasswords().filter((file) => !folders.some((dir) => within(file, canonical(dir)))))
  return {
    folders: folders.filter((place) => fs.existsSync(place) && fs.statSync(place).isDirectory()).map((place) => canonical(place)),
    files: files.filter((place) => fs.existsSync(place)).map((place) => canonical(place)),
  }
}

/**
 * bubblewrap arguments for a confined session's shell or the engine's checks: the host read-only, credentials and live
 * service sockets (the user's runtime folder, Docker) hidden, the harness data folder hidden, the confined folders
 * writable (bound after the masks, so a candidate inside the data folder stays reachable), protected roots read-only
 * again inside them, a private /tmp, and private process, IPC and terminal sessions. The network stays: installs need it.
 */
export const confinedArgs = (
  roots: ReadonlyArray<string>,
  protectedRoots: ReadonlyArray<Root>,
  secrets = secretPlaces(),
  options: { readonly terminal?: boolean; readonly network?: boolean; readonly readable?: ReadonlyArray<string> } = {},
): ReadonlyArray<string> => {
  const writable = roots.map((root) => canonical(root))
  const readable = (options.readable ?? []).map((root) => canonical(root))
  return [
    "--die-with-parent",
    // A program that owns a terminal (the launched candidate) keeps its controlling terminal, so resize and job-control
    // signals reach it; everything else gets a new session, so it cannot inject keystrokes into the host terminal.
    ...(options.terminal ? [] : ["--new-session"]),
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-cgroup-try",
    // Without network, nothing it reads (a database copy, credentials it was given) can leave the machine.
    ...(options.network === false ? ["--unshare-net"] : []),
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
    ...secrets.folders.flatMap((place) => ["--tmpfs", place]),
    ...secrets.files.flatMap((place) => ["--ro-bind", "/dev/null", place]),
    // Folders it may read inside a hidden place (a candidate's source under the harness data folder), read-only.
    ...readable.flatMap((root) => ["--ro-bind-try", root, root]),
    ...writable.flatMap((root) => ["--bind-try", root, root]),
    ...sandboxTail(writable, protectedRoots),
  ]
}

// ---------------------------------------------------------------- the decision

const deepest = (candidates: ReadonlyArray<string>, roots: ReadonlyArray<Root>) =>
  roots
    .filter((root) => root.enforce !== "top" && candidates.some((item) => within(item, root.path)))
    .toSorted((a, b) => b.path.length - a.path.length)[0]

const deny = (root: Root, operation: Operation, target: string, reason: string): Denial => {
  const relative = path.relative(root.path, target) || "."
  return { category: root.category, operation, relative, reason, message: message(root.category, operation, relative) }
}

const judge = (target: string, operation: Operation, roots: ReadonlyArray<Root>, destroys: boolean): Denial | undefined => {
  const resolved = path.resolve(target)
  const real = canonical(target)
  const hit = deepest([resolved, real], roots)
  if (hit) return deny(hit, operation, within(real, hit.path) ? real : resolved, `inside ${LABEL[hit.category]}`)
  const beside = roots.find((root) => root.files && [resolved, real].some((item) => path.dirname(item) === root.path && root.files!.test(path.basename(item))))
  if (beside) return deny(beside, operation, real, `inside ${LABEL[beside.category]}`)
  // Removing or renaming a folder that holds a protected root removes the root without naming it.
  const held = destroys ? roots.find((root) => root.enforce !== "top" && (within(root.path, resolved) || within(root.path, real))) : undefined
  if (held) return { category: held.category, operation, relative: ".", reason: `would ${operation} a folder holding ${LABEL[held.category]}`, message: message(held.category, operation, ".") }
  return undefined
}

/** Whether writing this file in place would also change another name for the same bytes (a hard link). */
export const shared = (target: string) => {
  try {
    const stat = fs.statSync(canonical(target), { throwIfNoEntry: false })
    // A folder's link count counts its subfolders; only a regular file can be another name for the same bytes.
    return stat !== undefined && stat.isFile() && stat.nlink > 1
  } catch {
    // ENOTDIR and the like: let the real write report its own error.
    return false
  }
}

export const check = (input: {
  readonly target: string
  readonly operation: FileOperation
  readonly roots: ReadonlyArray<Root>
  /** The destination of a move; the source is judged as a removal. */
  readonly to?: string
  readonly grant?: CandidateGrant
}): Denial | undefined => {
  const destroys = input.operation === "remove" || input.operation === "move"
  const source = authorizes(input.grant, input.target) ? undefined : judge(input.target, input.operation, input.roots, destroys)
  if (source || input.to === undefined) return source
  return authorizes(input.grant, input.to) ? undefined : judge(input.to, input.operation, input.roots, true)
}

// ---------------------------------------------------------------- evidence

/** The call a file operation runs for, provided by the tool runtime so a denial at the file seam names its task. */
export const CurrentTask = Context.Reference<{ readonly sessionID: string; readonly callID: string; readonly tool: string } | undefined>(
  "@opencode/HarnessFirewall/CurrentTask",
  { defaultValue: () => undefined },
)

export const evidenceFile = () => path.join(OrchestrationHome.dir(), "firewall", "denials.jsonl")

// The count of recorded denials, kept per file and extended by the bytes appended since, so the log is read whole once.
const denialCounts = new Map<string, { readonly size: number; readonly lines: number }>()
const TAIL_BYTES = 64 * 1024

/**
 * `§9.9` Denied operations: the newest recorded denials (redacted lines, never contents), newest first, and how many there
 * are in all. Only the file's tail is parsed; a damaged line is skipped, and a log that cannot be read reads as empty with
 * the reason, never as an error.
 */
export const recentDenials = (limit: number, file = evidenceFile()) => {
  const empty = (problem?: string) => ({ total: 0, recent: [] as Array<Denied>, ...(problem ? { problem } : {}) })
  try {
    if (!fs.existsSync(file)) return empty()
    const stat = fs.statSync(file)
    // An empty folder has size 0 on some filesystems (btrfs), so reading it would look like an empty log.
    if (!stat.isFile()) return empty("the denial log could not be read: it is not a file")
    const size = stat.size
    const known = denialCounts.get(file)
    const from = known && known.size <= size ? known.size : 0
    const fd = fs.openSync(file, "r")
    try {
      const count = (start: number) => {
        const chunk = Buffer.alloc(1024 * 1024)
        let lines = 0
        for (let offset = start; offset < size; offset += chunk.length) {
          const read = fs.readSync(fd, chunk, 0, Math.min(chunk.length, size - offset), offset)
          for (let index = 0; index < read; index++) if (chunk[index] === 10) lines++
        }
        return lines
      }
      const total = (from > 0 ? known!.lines : 0) + count(from)
      denialCounts.set(file, { size, lines: total })
      const start = Math.max(0, size - TAIL_BYTES)
      const tail = Buffer.alloc(size - start)
      fs.readSync(fd, tail, 0, tail.length, start)
      const lines = tail.toString("utf8").split("\n").slice(start > 0 ? 1 : 0).filter((line) => line.trim() !== "")
      const recent = lines.slice(-limit).toReversed().flatMap((line): Array<Denied> => {
        const value = parse(line)
        if (!value) return []
        return [
          {
            time: String(value.time ?? ""),
            category: String(value.category ?? ""),
            operation: String(value.operation ?? ""),
            path: String(value.path ?? ""),
            reason: String(value.reason ?? ""),
            ...(typeof value.tool === "string" ? { tool: value.tool } : {}),
            ...(typeof value.sessionID === "string" ? { sessionID: value.sessionID } : {}),
          },
        ]
      })
      return { total, recent }
    } finally {
      fs.closeSync(fd)
    }
  } catch (error) {
    return empty(`the denial log could not be read: ${error instanceof Error ? error.message : String(error)}`)
  }
}
interface Denied {
  readonly time: string
  readonly category: string
  readonly operation: string
  readonly path: string
  readonly reason: string
  readonly tool?: string
  readonly sessionID?: string
}
const parse = (line: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(line)
    return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/**
 * One redacted line per denial: task, category, operation, reason and the path relative to its root, never contents or an
 * absolute path. It lives in the release controller's protected folder, so a session cannot forge or erase it, and it is the
 * defect queue a manual /evolve reads. Recording never blocks or reverses the denial.
 */
export const record = (
  denial: Denial,
  context: { readonly file?: string; readonly sessionID?: string; readonly callID?: string; readonly tool?: string } = {},
) => {
  try {
    const file = context.file ?? evidenceFile()
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    fs.appendFileSync(
      file,
      JSON.stringify({
        kind: "harness_protection_denial",
        time: new Date().toISOString(),
        ...(context.sessionID ? { sessionID: context.sessionID } : {}),
        ...(context.callID ? { callID: context.callID } : {}),
        ...(context.tool ? { tool: context.tool } : {}),
        category: denial.category,
        operation: denial.operation,
        path: `${denial.category}:${denial.relative}`,
        reason: denial.reason,
        proposal: "A normal task was stopped from changing OpenCode itself. If this points to a harness defect, the user can review it and start a manual /evolve.",
      }) + "\n",
      { mode: 0o600 },
    )
  } catch {}
}

// ---------------------------------------------------------------- the host file seam

/** Host files whose mutations are judged first. A refusal is an `Environment.Failed` whose cause carries the actionable message. */
export const guardFiles = (files: Files, roots: () => ReadonlyArray<Root>): Files => {
  const locked = (file: string) =>
    new Failed({ path: file, cause: new Error(`Harness protection: ${path.basename(file)} holds ${inGateway(canonical(file)) ? "account sign-ins or another profile" : "the server's password"}, which no task may read or change. ${GUIDANCE}`) })
  const secret = (file: string) => (isServerPassword(file) ? locked(file) : undefined)
  const holdsServer = (file: string) => ([...serverFolders(), ...gatewayFolders()].some((dir) => within(canonical(dir), canonical(file))) ? locked(file) : undefined)
  const guarded =
    (operation: FileOperation, target: string, to?: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.flatMap(CurrentTask, (task): Effect.Effect<A, E | Failed, R> => {
        const denial =
          check({ target, operation, roots: roots(), ...(to === undefined ? {} : { to }) }) ??
          confinement(task?.sessionID, target, operation) ??
          (to === undefined ? undefined : confinement(task?.sessionID, to, operation))
        const held = [target, ...(to === undefined ? [] : [to])].map((file) => secret(file) ?? (operation === "move" || operation === "remove" ? holdsServer(file) : undefined)).find((item) => item)
        if (held) return Effect.fail(held)
        if (!denial) return effect
        record(denial, task ?? {})
        return Effect.fail(new Failed({ path: target, cause: new Error(denial.message) }))
      })
  /**
   * `§9.2` race safety: prevent, never detect and delete. A write is judged on its canonical path, staged in a uniquely
   * named temporary file in that path's folder, and renamed into place only after the folder is confirmed to be the same
   * folder (device and inode) that was judged and still resolves to itself. A folder swapped for a link at any moment
   * makes the rename miss (the staged file is not where the swapped path points), so the write fails; the only file
   * ever cleaned up is the staged one this call created. Renaming also means a hard-linked file is replaced, never written
   * in place, so another name for the same bytes (a protected file, a package store's) keeps them.
   */
  const identity = (dir: string) => {
    const stat = fs.statSync(dir, { throwIfNoEntry: false })
    return stat?.isDirectory() ? `${stat.dev}:${stat.ino}` : undefined
  }
  const refuse = (operation: Operation, file: string, real: string, task: Parameters<typeof record>[1], why: string) => {
    const denial: Denial = judge(real, operation, roots(), false) ?? {
      category: "source",
      operation,
      relative: path.basename(real),
      reason: why,
      message: `Harness protection refused to ${operation} ${path.basename(real)}: ${why}. ${GUIDANCE}`,
    }
    record({ ...denial, reason: `${denial.reason} (${why})` }, task)
    return new Failed({ path: file, cause: new Error(denial.message) })
  }
  /** Creates missing folders one level at a time, each judged as it is made; returns the folders it created. */
  const ensureFolder = (dir: string, task: Parameters<typeof record>[1], file: string) =>
    Effect.suspend((): Effect.Effect<ReadonlyArray<string>, Failed> => {
      const missing: string[] = []
      for (let at = dir; !fs.existsSync(at) && path.dirname(at) !== at; at = path.dirname(at)) missing.unshift(at)
      const created: string[] = []
      for (const folder of missing) {
        const parent = path.dirname(folder)
        if (canonical(parent) !== parent || judge(folder, "mkdir", roots(), false)) {
          for (const made of created.toReversed()) fs.rmdirSync(made, { maxRetries: 0 })
          return Effect.fail(refuse("mkdir", file, folder, task, "a parent folder changed while it was being created"))
        }
        fs.mkdirSync(folder)
        created.push(folder)
      }
      return Effect.succeed(created)
    })
  const staged = <E>(operation: "write" | "append", file: string, stage: (real: string, temporary: string) => Effect.Effect<void, E>) =>
    guarded(operation, file)(
      Effect.flatMap(CurrentTask, (current) =>
        Effect.gen(function* () {
          const task = current ?? {}
          const real = canonical(file)
          const dir = path.dirname(real)
          yield* ensureFolder(dir, task, file)
          const before = identity(dir)
          if (!before || canonical(dir) !== dir) return yield* refuse(operation, file, real, task, "its folder is not a plain folder")
          const temporary = path.join(dir, `.oc-guard-${process.pid}-${randomUUID()}.tmp`)
          const mode = fs.statSync(real, { throwIfNoEntry: false })?.mode
          const cleanup = Effect.sync(() => fs.rmSync(temporary, { force: true }))
          yield* stage(real, temporary).pipe(Effect.onError(() => cleanup))
          // The folder must still be the one judged; otherwise the staged file is left out of place and removed.
          if (identity(dir) !== before || canonical(dir) !== dir) {
            yield* cleanup
            return yield* refuse(operation, file, real, task, "its folder changed during the write")
          }
          yield* Effect.try({
            try: () => {
              // The new file keeps the old one's permissions (an executable script stays executable), never its
              // setuid, setgid or sticky bits.
              if (mode !== undefined) fs.chmodSync(temporary, mode & 0o777)
              fs.renameSync(temporary, real)
            },
            catch: (cause) => new Failed({ path: file, cause }),
          }).pipe(Effect.onError(() => cleanup))
        }),
      ),
    )
  const pinnedParent = (file: string) => {
    const parent = canonical(path.dirname(path.resolve(file)))
    return { target: path.join(parent, path.basename(path.resolve(file))), parent, before: identity(parent) }
  }
  const unchanged = (pinned: ReturnType<typeof pinnedParent>) => pinned.before !== undefined && identity(pinned.parent) === pinned.before && canonical(pinned.parent) === pinned.parent
  const stream = files.stream
  return {
    ...files,
    read: (file, range) => Effect.suspend(() => secret(file) ?? files.read(file, range)),
    ...(stream ? { stream: (file: string, options?: Parameters<typeof stream>[1]) => Stream.suspend(() => { const refused = secret(file); return refused ? Stream.fail(refused) : stream(file, options) }) } : {}),
    write: (file, bytes) => staged("write", file, (_real, temporary) => files.write(temporary, bytes)),
    append: (file, bytes) =>
      staged("append", file, (real, temporary) =>
        Effect.gen(function* () {
          const existing = fs.existsSync(real) ? (yield* files.read(real).pipe(Effect.mapError((error) => new Failed({ path: file, cause: error })))).bytes : new Uint8Array()
          yield* files.write(temporary, new Uint8Array([...existing, ...bytes]))
        }),
      ),
    // A removal or move acts on the name inside the folder judged, and only while that folder is still the same one.
    remove: (file) =>
      guarded("remove", file)(
        Effect.suspend(() => {
          const pinned = pinnedParent(file)
          if (!unchanged(pinned)) return files.remove(file)
          return files.remove(pinned.target)
        }),
      ),
    move: (from, to) =>
      guarded("move", from, to)(
        Effect.suspend(() => {
          const source = pinnedParent(from)
          const destination = pinnedParent(to)
          return unchanged(source) && unchanged(destination) ? files.move(source.target, destination.target) : files.move(from, to)
        }),
      ),
    mkdir: (file) =>
      guarded("mkdir", file)(Effect.flatMap(CurrentTask, (task) => ensureFolder(canonical(file), task ?? {}, file).pipe(Effect.asVoid))),
    ...(files.writeStream ? { writeStream: (file, chunks) => staged("write", file, (_real, temporary) => files.writeStream!(temporary, chunks)) } : {}),
  }
}

// ---------------------------------------------------------------- the operating-system boundary

// Canonical, because bwrap cannot mount onto a symlink (a skills folder linked elsewhere); the read-only bind then covers its target.
const enforced = (roots: ReadonlyArray<Root>, enforce: Root["enforce"]) => [...new Set(roots.filter((root) => (root.enforce ?? "both") === enforce).map((root) => canonical(root.path)))]

const HOLDS_PASSWORD = /(?:^|\0)OPENCODE_(?:SERVER_)?PASSWORD=[^\0]/

/**
 * Processes that were started with the server's password in their environment (`--standalone`, or a person who sets it). `/proc`
 * shows that environment for as long as they run, also after they drop the variable, and with the password a script could
 * answer the person's permission requests. Their folders in `/proc` are covered; the processes themselves stay reachable.
 */
export const passwordProcesses = (proc = "/proc"): ReadonlyArray<string> => {
  if (process.platform !== "linux") return []
  return fs.readdirSync(proc).flatMap((name) => {
    if (!/^\d+$/.test(name)) return []
    try {
      return HOLDS_PASSWORD.test(fs.readFileSync(path.join(proc, name, "environ"), "latin1")) ? [path.join(proc, name)] : []
    } catch {
      return []
    }
  })
}

/**
 * bubblewrap arguments for a process that keeps the whole host as it is, except that protected roots are read-only. Later
 * mounts win, so a read-only root also covers a writable folder bound inside it. Existing subfolders of a `top` root that are
 * not protected are bound back writable.
 */
export const shellArgs = (roots: ReadonlyArray<Root>, processes: ReadonlyArray<string> = passwordProcesses()): ReadonlyArray<string> => {
  const strict = enforced(roots, "both")
  const tops = enforced(roots, "top").flatMap((dir) => {
    const subdirs = (() => {
      try {
        return fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(dir, entry.name))
      } catch {
        return []
      }
      // A protected root inside the subfolder is mounted read-only after it; one that does not exist yet cannot be.
    })().filter((sub) => !strict.some((root) => within(sub, root) || (within(root, sub) && !fs.existsSync(root))))
    return [["--ro-bind-try", dir, dir], ...subdirs.map((sub) => ["--bind-try", sub, sub])].flat()
  })
  // The server's state folder is hidden whole: a file hidden on its own shows again once the server replaces it.
  const [state, ...configs] = serverFolders().map(canonical) as [string, ...string[]]
  const gateway = gatewayFolders()
  const hidden = [...(fs.existsSync(state) ? [state] : []), ...gateway].flatMap((dir) => ["--tmpfs", dir, "--remount-ro", dir])
  // Covered with its own `fdinfo`, which goes when the process does: one that ended meanwhile is skipped and the command still starts.
  const covered = processes.flatMap((dir) => ["--ro-bind-try", path.join(dir, "fdinfo"), dir])
  const pins = pinned([...strict, state, ...configs, ...gateway].filter((dir) => fs.existsSync(dir)))
  return ["--die-with-parent", "--bind", "/", "/", "--dev-bind", "/dev", "/dev", ...pins, ...tops, ...strict.flatMap((root) => ["--ro-bind-try", root, root]), ...hidden, ...covered, ...serverPasswords().filter((file) => !within(file, state)).flatMap((file) => ["--ro-bind", "/dev/null", file])]
}

/**
 * Read-only mounts that keep a bubblewrap profile from reaching protected roots it can see: a root inside one of its writable
 * folders, and a writable folder inside a root. A root the profile hides stays hidden.
 */
export const sandboxTail = (readWrite: ReadonlyArray<string>, roots: ReadonlyArray<Root>, hidden: ReadonlyArray<string> = []): ReadonlyArray<string> => {
  const strict = enforced(roots, "both")
  const writable = readWrite.map((item) => canonical(item))
  const masked = hidden.map((item) => canonical(item))
  // A path the profile hides is never bound back; the caller re-applies masks that lie inside a bound folder.
  const shown = (item: string) => !masked.some((mask) => within(item, mask))
  return [...new Set([...strict.filter((root) => writable.some((dir) => within(root, dir))), ...writable.filter((dir) => strict.some((root) => within(dir, root)))])].filter(shown).flatMap((item) => ["--ro-bind-try", item, item])
}

const UNCONFINED = "Harness protection: this cannot run because bubblewrap (bwrap) is not installed or cannot start here, and without it OpenCode's own files cannot be kept read-only. Install bubblewrap (for example `pacman -S bubblewrap` or `apt install bubblewrap`) and try again."

/** A shell named like `shell` that runs it with protected roots read-only, or one that refuses when that is impossible. */
export const confineShell = (input: {
  readonly shell: string
  readonly roots: ReadonlyArray<Root>
  readonly dir: string
  readonly bwrap: string | undefined
  readonly usable: boolean
  /** GNU env (coreutils 9+), so the shell keeps its own SIGTERM handling; see `LaptopSandbox.shellWrapper`. */
  readonly env?: string
}) => {
  if (!input.bwrap || !input.usable) return LaptopSandbox.refusingShell(input.dir, path.basename(input.shell), UNCONFINED)
  const args = shellArgs(input.roots)
  const key = createHash("sha256").update(JSON.stringify([input.shell, input.bwrap, args])).digest("hex").slice(0, 16)
  return LaptopSandbox.shellWrapper({ dir: path.join(input.dir, key), shell: input.shell, bwrap: input.bwrap, args, relayTerm: input.env })
}

let probe: Promise<boolean> | undefined
const bwrapPath = () => Bun.which("bwrap") ?? undefined
/**
 * `§9.9`: whether the OS boundary can confine shells here, from the same probes the shell wrappers use: the plain profile
 * for ordinary sessions and the folder-confined profile (pid namespace, /proc, tmpfs) for confined ones. Linux only;
 * elsewhere protected files are guarded by the file seam alone, and that is what it says.
 */
export const sandboxStatus = async (): Promise<{ readonly available: boolean; readonly detail: string }> => {
  if (process.platform !== "linux") return { available: false, detail: `no OS sandbox on ${process.platform}: protected files are guarded by the file seam only` }
  const bwrap = bwrapPath()
  if (!bwrap) return { available: false, detail: "bubblewrap (bwrap) is not installed: shell commands are refused" }
  if (!(await usable(bwrap))) return { available: false, detail: `bubblewrap at ${bwrap} cannot start here: shell commands are refused` }
  const confinedWorks = await profileWorks(bwrap, confinedArgs([os.tmpdir()], inventory()))
  return {
    available: true,
    detail: `bubblewrap at ${bwrap} confines shells; ${confinedWorks ? "folder-confined sessions are confined too" : "the folder-confined profile cannot start here, so confined sessions' shells are refused"}`,
  }
}
/** The answer is kept, so it must not depend on what `PATH` is at that moment. */
export const probeEnvironment = () => ({ PATH: `${process.env.PATH ?? ""}:/usr/bin:/bin` })
const usable = (bwrap: string | undefined) =>
  (probe ??= bwrap
    ? Bun.spawn([bwrap, "--bind", "/", "/", "--dev-bind", "/dev", "/dev", "true"], { env: probeEnvironment(), stdout: "ignore", stderr: "ignore" }).exited.then((code) => code === 0, () => false)
    : Promise.resolve(false))

// The confined profile needs features (a pid namespace, /proc, tmpfs) an unprivileged bwrap may lack: probe it exactly.
const profiles = new Map<string, Promise<boolean>>()
const profileWorks = (bwrap: string, args: ReadonlyArray<string>) => {
  const key = JSON.stringify(args)
  const known = profiles.get(key)
  if (known) return known
  const probed = Bun.spawn([bwrap, ...args, "--", "true"], { env: probeEnvironment(), stdout: "ignore", stderr: "ignore" }).exited.then((code) => code === 0, () => false)
  profiles.set(key, probed)
  return probed
}

// The relay needs GNU env's signal options (coreutils 9+); busybox or BSD env gets the plain exec wrapper instead.
let envProbe: Promise<string | undefined> | undefined
const gnuEnv = () =>
  (envProbe ??= (async () => {
    const env = Bun.which("env")
    if (!env) return undefined
    const code = await Bun.spawn([env, "--ignore-signal=TERM", "--default-signal", "true"], { stdout: "ignore", stderr: "ignore" }).exited.catch(() => 1)
    return code === 0 ? env : undefined
  })())

const neighbours = new Map<string, () => ReadonlyArray<string>>()
/**
 * Files of the agents that work in the same folder as this session: its shell sees them read-only. Each agent used to tidy up what it
 * had not written itself, and deleted another's finished work.
 */
export const shield = (sessionID: string, files: () => ReadonlyArray<string>) => void neighbours.set(sessionID, files)
export const unshield = (sessionID: string) => void neighbours.delete(sessionID)

/**
 * The shell for a local command. The wrapper lives in the protected `firewall` folder, so a session cannot rewrite it. A
 * confined session's shell sees the host read-only except its own folders.
 */
export const confineLocalShell = (shell: string, sessionID?: string) =>
  Effect.promise(async () => {
    const bwrap = bwrapPath()
    const roots = confinedRoots(sessionID)
    const ready = await usable(bwrap)
    const dir = path.join(OrchestrationHome.dir(), "firewall", "bin")
    // Any other shell sees the inventory and every evolution candidate read-only.
    if (!roots) return confineShell({ shell, roots: [...inventory(), ...[...candidates, ...((sessionID && neighbours.get(sessionID)?.()) || [])].map((root) => ({ path: root, category: "source" as const }))], dir, bwrap, usable: ready, env: await gnuEnv() })
    const args = confinedArgs(roots, inventory(), secretPlaces(), { readable: confined.get(sessionID!)?.readable ?? [] })
    if (!bwrap || !ready || !(await profileWorks(bwrap, args))) return LaptopSandbox.refusingShell(dir, path.basename(shell), UNCONFINED)
    const key = createHash("sha256").update(JSON.stringify([shell, bwrap, args])).digest("hex").slice(0, 16)
    return LaptopSandbox.shellWrapper({ dir: path.join(dir, key), shell, bwrap, args, relayTerm: await gnuEnv() })
  })

/**
 * A command line that runs confined to the given folders, or the reason it cannot be confined (fail closed). The
 * environment is never put on the command line (it would be visible to anyone who can list processes or terminals):
 * the caller starts the process with the environment it intends. `terminal` keeps the controlling terminal for an
 * interactive program run in a PTY.
 */
export const confineToFolders = (
  roots: ReadonlyArray<string>,
  argv: ReadonlyArray<string>,
  options: { readonly chdir?: string; readonly terminal?: boolean; readonly network?: boolean; readonly readable?: ReadonlyArray<string> } = {},
) =>
  Effect.promise(async (): Promise<{ readonly argv: ReadonlyArray<string> } | { readonly refused: string }> => {
    const bwrap = bwrapPath()
    // A release is staged inside the protected harness home (`evolution/releases/<id>/…`): the one place there that the
    // engine's own checks may write, so it is bound again after the protections. Sessions never come through here.
    const releases = path.join(canonical(OrchestrationHome.dir()), "evolution", "releases")
    const staged = roots.map((root) => canonical(root)).filter((root) => path.dirname(root) !== releases && root !== releases && within(root, releases))
    const args = [
      ...confinedArgs(roots, inventory(), secretPlaces(), { terminal: options.terminal ?? false, network: options.network ?? true, readable: options.readable ?? [] }),
      ...staged.flatMap((root) => ["--bind-try", root, root]),
    ]
    if (!bwrap || !(await usable(bwrap)) || !(await profileWorks(bwrap, args))) return { refused: UNCONFINED }
    return { argv: [bwrap, ...args, ...(options.chdir ? ["--chdir", options.chdir] : []), "--", ...argv] }
  })

/** A local command line run with protected roots read-only, or undefined when that cannot be guaranteed. */
export const confinedArgv = async (argv: ReadonlyArray<string>): Promise<ReadonlyArray<string> | undefined> => {
  const bwrap = bwrapPath()
  return bwrap && (await usable(bwrap)) ? [bwrap, ...shellArgs(inventory()), "--", ...argv] : undefined
}

/**
 * The same for a local program started through Effect. For anything that runs a project's own code beside the shell tool: an
 * MCP server, a formatter, a command's shell. It fails when the program cannot be confined.
 */
export const confineCommand = (command: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const argv = yield* Effect.promise(() => confinedArgv([command, ...args]))
    if (!argv) return yield* Effect.fail(new Error(UNCONFINED))
    return { command: argv[0]!, args: argv.slice(1) }
  })

// ---------------------------------------------------------------- Git run by the harness

const GIT_READ = new Set(["status", "diff", "log", "show", "rev-parse", "ls-files", "ls-tree", "cat-file", "merge-base", "rev-list", "describe", "blame", "grep", "for-each-ref", "show-ref", "name-rev", "diff-tree", "diff-index", "diff-files", "shortlog", "check-ignore", "check-attr", "var", "version", "help", "count-objects", "check-ref-format", "hash-object"])
// Read commands that still write when asked to: `hash-object -w` stores an object, `--output` writes a file.
const writesAnyway = (sub: string, rest: ReadonlyArray<string>) => (sub === "hash-object" && rest.some((arg) => arg === "-w" || /^-[^-]*w/.test(arg))) || rest.some((arg) => arg.startsWith("--output"))
const GIT_LISTING: Record<string, (rest: ReadonlyArray<string>) => boolean> = {
  worktree: (rest) => rest[0] === "list",
  stash: (rest) => rest[0] === "list" || rest[0] === "show",
  branch: (rest) => rest.every((arg) => arg.startsWith("-") && !/^-(?:[dDmMcCf]|-delete|-move|-copy|-force|-set-upstream|-unset-upstream|-edit-description)/.test(arg)),
  tag: (rest) => rest.length === 0 || rest.includes("-l") || rest.includes("--list"),
  config: (rest) => rest.some((arg) => /^--(?:get|get-all|get-regexp|list)$|^-l$/.test(arg)),
  remote: (rest) => rest.length === 0 || ["-v", "show", "get-url"].includes(rest[0] ?? ""),
  "symbolic-ref": (rest) => rest.filter((arg) => !arg.startsWith("-")).length <= 1,
}

/** Why the harness may not run this Git command, or undefined: any command that writes, aimed at a protected repository. */
export const gitDenial = (input: { readonly cwd: string; readonly args: ReadonlyArray<string>; readonly roots: ReadonlyArray<Root> }): Denial | undefined => {
  let cwd = input.cwd
  const places: string[] = []
  let index = 0
  for (; index < input.args.length; index++) {
    const arg = input.args[index]!
    if (arg === "-C") cwd = path.resolve(cwd, input.args[++index] ?? ".")
    else if (arg === "-c") index++
    else if (arg === "--git-dir" || arg === "--work-tree") places.push(input.args[++index] ?? "")
    else if (arg.startsWith("--git-dir=") || arg.startsWith("--work-tree=")) places.push(arg.slice(arg.indexOf("=") + 1))
    else if (!arg.startsWith("-")) break
  }
  const sub = input.args[index] ?? ""
  const rest = input.args.slice(index + 1)
  if ((GIT_READ.has(sub) || GIT_LISTING[sub]?.(rest)) && !writesAnyway(sub, rest)) return undefined
  const hit = [cwd, ...places.map((place) => path.resolve(cwd, place))].map((place) => judge(place, "write", input.roots, false)).find((item) => item)
  return hit ? { ...hit, operation: "git", message: message(hit.category, "git", hit.relative) } : undefined
}

// ---------------------------------------------------------------- the tool gate

// `orchestration_evolve` actions that change harness code, config or the active version. Read and scan actions stay open.
const EVOLVE_WRITES = new Set(["upgrade", "try", "evolve", "asset", "approve", "rollback"])

/** Computer use on the real desktop that no sandbox confines: raw input, element actions, batches, macros and host D-Bus. */
export const realDesktopRefusal = (tool: string, input: unknown, options: { readonly unconfinedLaunch?: boolean; readonly desktopInput?: boolean } = {}) => {
  // The person's opt-in covers single actions in one named window, which `LaptopDesk.aim` checks right before each one.
  if (options.desktopInput && (tool === "laptop_input" || tool === "laptop_desktop")) return undefined
  const action = typeof input === "object" && input !== null && "action" in input ? String(input.action) : undefined
  const blocked =
    tool === "laptop_input" ||
    tool === "laptop_batch" ||
    tool === "laptop_dbus" ||
    (tool === "laptop_macro" && action === "run") ||
    (tool === "laptop_desktop" && (action === "act" || action === "text" || action === "value")) ||
    (tool === "laptop_system" && action === "launch" && options.unconfinedLaunch === true)
  if (!blocked) return undefined
  if (tool === "laptop_system") return "Harness protection: starting a program unconfined on the real desktop is refused. Open a folder, file, web address or installed app with laptop_open instead."
  return `Harness protection: ${tool} acts on the real desktop, which no sandbox confines, so it could change OpenCode's own files by typing into another window. It runs only inside a nested desktop: start one with laptop_virtual and act there. The person can allow clicking and typing on their own desktop with experimental.laptop.desktop_input in the config. Observation (screen, snapshot, tree) still works here.`
}

const REQUEST_MAKER = /\b(curl|wget|http|https|fetch|xh|httpie|nc|ncat|socat|Invoke-WebRequest|requests\.|axios|opencode\s+api)\b/i
const authorizeAttempt = (text: string) => REQUEST_MAKER.test(text) && /evolve\W{0,3}mission\W{0,3}authorize|x-opencode-client/i.test(text)

/**
 * Why a tool call may not run, or undefined. Path arguments are judged by `check`; shell commands and scripts by the Keel
 * gate's analysis with the harness roots. `virtualDesktop` is given only by a caller that knows the laptop workspace.
 */
export const toolDenial = (input: {
  readonly tool: string
  readonly input: unknown
  readonly cwd: string
  readonly roots: ReadonlyArray<Root>
  readonly virtualDesktop?: boolean
}): Denial | undefined => {
  const fields = typeof input.input === "object" && input.input !== null ? (input.input as Readonly<Record<string, unknown>>) : {}
  const action = String(fields.action)
  if (input.tool === "orchestration_evolve" && EVOLVE_WRITES.has(action))
    return {
      category: "release",
      operation: "evolve",
      relative: `orchestration_evolve:${action}`,
      reason: "a self-upgrade action from a normal task",
      message: `Harness protection: orchestration_evolve ${action} would change OpenCode's own code, config or active version, which a normal task cannot do. Only a manually started and authorized /evolve mission may, through the trusted controller. Continue the user's task; read-only actions such as status, proposals and report still work.`,
    }
  // `§8.1`: a command that reaches for evolution authorization is the model acting for the person; refused outright.
  // Defense in depth only (a determined same-user process can spell it otherwise): a request-making command that names
  // the authorize route or the person's interface header. Reading or grepping for these words is not refused.
  if ((OrchestrationKeel.SHELL_TOOLS.has(input.tool) || OrchestrationKeel.CODE_TOOLS.has(input.tool)) && authorizeAttempt(JSON.stringify(input.input ?? "")))
    return {
      category: "release",
      operation: "evolve",
      relative: input.tool,
      reason: "a command that would authorize an evolution mission",
      message: "Harness protection: authorizing an evolution mission is the person's act in the Evolution Studio, never a command a task runs. Continue the user's task.",
    }
  const desktop = input.virtualDesktop === false ? realDesktopRefusal(input.tool, input.input) : undefined
  if (desktop) return { category: "unconfined", operation: "computer_use", relative: input.tool, reason: "real-desktop control is unconfined", message: desktop }
  if (OrchestrationKeel.READ_TOOLS.has(input.tool)) return undefined
  const strict = input.roots.filter((root) => root.enforce !== "top")
  if (OrchestrationKeel.SHELL_TOOLS.has(input.tool) || OrchestrationKeel.CODE_TOOLS.has(input.tool)) {
    const reason = OrchestrationKeel.refusal({ tool: input.tool, input: input.input, cwd: input.cwd, roots: strict.map((root) => root.path), refuse: (why) => why })
    if (!reason) return undefined
    // The command text names the path; the deepest root it mentions gives the category. Only the category is recorded.
    const named = strict.filter((root) => reason.includes(root.path)).toSorted((a, b) => b.path.length - a.path.length)[0]
    return { category: named?.category ?? "source", operation: "shell", relative: input.tool, reason: "a command that would change protected harness files", message: `Harness protection refused this ${input.tool} call: ${reason}. ${GUIDANCE}` }
  }
  // Only absolute spellings are judged here: a relative or machine-prefixed (`gpu:/data`) path resolves against the session
  // or another machine, which this gate does not know. The file seam judges the resolved path when the write runs.
  return OrchestrationKeel.targets(input.tool, input.input)
    .map((item) => item.replace(/^file:\/\//, "").replace(/^~(?=\/|$)/, os.homedir()))
    .filter((item) => path.isAbsolute(item))
    .map((item) => check({ target: item, operation: "write", roots: strict }))
    .find((item) => item)
}

export const toolRefusal = (input: Parameters<typeof toolDenial>[0]) => toolDenial(input)?.message
