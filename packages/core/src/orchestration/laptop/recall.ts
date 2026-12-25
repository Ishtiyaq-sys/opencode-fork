export * as LaptopRecall from "./recall.js"

import { Database } from "bun:sqlite"
import { createCipheriv, createDecipheriv, randomBytes } from "crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs"
import { chmod, mkdtemp, rm } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { OrchestrationGuard } from "../guard.js"
import { LaptopAtspi } from "./atspi.js"
import { LaptopChange } from "./change.js"
import { LaptopKwin } from "./kwin.js"
import { LaptopMacro } from "./macro.js"
import { LaptopSpeech } from "./speech.js"
import { LaptopVision } from "./vision.js"

/**
 * Continuous local screen and audio memory (`H4`, feature #14), in the style of Screenpipe but opt-in and local only: the
 * text on screen (OCR) and spoken words (whisper.cpp) are stored in one SQLite file under the harness home with full-text
 * search, so "that terminal error from 20 minutes ago" is a query. Nothing is uploaded; secrets are redacted before they
 * are stored; and windows that look private are never captured.
 */

export interface Entry {
  readonly id: number
  readonly at: number
  readonly kind: "screen" | "audio"
  readonly app: string
  readonly text: string
}

export const file = () => path.join(LaptopMacro.home(), "screen-memory.sqlite")
export const keyFile = () => path.join(LaptopMacro.home(), "screen-memory.key")

/** Window titles that are never captured: password managers, keychains, private browsing, lock screens, auth prompts (`G15`). */
export const PRIVATE_TITLE =
  /password|passwd|1password|bitwarden|keepass|lastpass|enpass|dashlane|proton\s*pass|kwallet|seahorse|keyring|incognito|private browsing|private window|inprivate|tor browser|lock screen|authentication required|polkit|secret/i

const ENC_PREFIX = "enc:v1:"

/** Loads or creates a local 32-byte AES-256-GCM key with `0o600` permissions for recall at-rest encryption (`G15`). */
export const loadOrCreateKey = (location = keyFile()): Buffer => {
  mkdirSync(path.dirname(location), { recursive: true, mode: 0o700 })
  if (existsSync(location)) {
    const raw = readFileSync(location, "utf8").trim()
    const buf = Buffer.from(raw, "hex")
    if (buf.length === 32) return buf
  }
  const key = randomBytes(32)
  writeFileSync(location, key.toString("hex"), { mode: 0o600 })
  return key
}

/** Encrypts recall text with AES-256-GCM so plaintext never hits SQLite disk bytes (`G15`). */
export const encryptText = (plain: string, key: Buffer): string => {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${ENC_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`
}

/** Decrypts AES-256-GCM recall text; returns legacy plaintext entries unchanged. */
export const decryptText = (stored: string, key?: Buffer): string => {
  if (!stored.startsWith(ENC_PREFIX)) return stored
  if (!key) return "[encrypted]"
  const parts = stored.slice(ENC_PREFIX.length).split(":")
  if (parts.length !== 3) return "[encrypted]"
  const [ivHex, tagHex, dataHex] = parts as [string, string, string]
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"))
    decipher.setAuthTag(Buffer.from(tagHex, "hex"))
    return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("utf8")
  } catch {
    return "[encrypted]"
  }
}

export const open = (location = file()) => {
  mkdirSync(path.dirname(location), { recursive: true })
  const db = new Database(location, { create: true })
  db.run("PRAGMA journal_mode = WAL")
  db.run("CREATE TABLE IF NOT EXISTS entry (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, app TEXT NOT NULL, text TEXT NOT NULL)")
  db.run("CREATE INDEX IF NOT EXISTS entry_at ON entry (at)")
  db.run("CREATE VIRTUAL TABLE IF NOT EXISTS entry_fts USING fts5(text, content='entry', content_rowid='id')")
  db.run("CREATE TRIGGER IF NOT EXISTS entry_ai AFTER INSERT ON entry BEGIN INSERT INTO entry_fts(rowid, text) VALUES (new.id, new.text); END")
  db.run("CREATE TRIGGER IF NOT EXISTS entry_ad AFTER DELETE ON entry BEGIN INSERT INTO entry_fts(entry_fts, rowid, text) VALUES ('delete', old.id, old.text); END")
  return db
}

/** Word-level similarity of two captures, 0..1; a near-identical screen is not stored again. */
export const similarity = (a: string, b: string) => {
  const words = (text: string) => new Set(text.toLowerCase().split(/\s+/).filter(Boolean))
  const left = words(a)
  const right = words(b)
  if (left.size === 0 && right.size === 0) return 1
  const shared = [...left].filter((word) => right.has(word)).length
  return shared / (left.size + right.size - shared)
}

/** Stores one capture unless it is empty, private, or nearly the same as the previous one of its kind. Supports AES-256-GCM at-rest encryption (`G15`). */
export const store = (
  db: Database,
  input: {
    readonly kind: Entry["kind"]
    readonly app?: string
    readonly text: string
    readonly at?: number
    readonly encryptionKey?: Buffer
  },
) => {
  if (input.app && PRIVATE_TITLE.test(input.app)) return undefined
  // Built per capture: secrets exported since the process started are covered too.
  const text = OrchestrationGuard.redactor(process.env).redact(input.text).replace(/\s+/g, " ").trim()
  if (text.length < 8) return undefined
  const previous = db.query<{ text: string }, [string]>("SELECT text FROM entry WHERE kind = ? ORDER BY id DESC LIMIT 1").get(input.kind)
  const prevPlain = previous ? decryptText(previous.text, input.encryptionKey) : undefined
  if (prevPlain && similarity(prevPlain, text) > 0.9) return undefined
  const payload = input.encryptionKey ? encryptText(text, input.encryptionKey) : text
  const result = db.query("INSERT INTO entry (at, kind, app, text) VALUES (?, ?, ?, ?)").run(input.at ?? Date.now(), input.kind, input.app ?? "", payload)
  return Number(result.lastInsertRowid)
}

/** FTS5 treats punctuation as syntax; every term is quoted so a query can only match words. */
export const matchQuery = (query: string) =>
  query
    .split(/\s+/)
    .map((term) => term.replace(/[^\p{L}\p{N}_]+/gu, ""))
    .filter(Boolean)
    .map((term) => `"${term}"`)
    .join(" ")

export const search = (
  db: Database,
  query: string,
  options: { readonly sinceMinutes?: number; readonly kind?: Entry["kind"]; readonly limit?: number; readonly now?: number; readonly encryptionKey?: Buffer } = {},
): ReadonlyArray<Entry> => {
  const since = (options.now ?? Date.now()) - (options.sinceMinutes ?? 60 * 24 * 7) * 60_000
  const limit = Math.min(options.limit ?? 10, 50)
  if (options.encryptionKey) {
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .map((term) => term.replace(/[^\p{L}\p{N}_]+/gu, ""))
      .filter(Boolean)
    if (terms.length === 0) return []
    const rows = db
      .query<Entry, [number, string, string]>(
        "SELECT id, at, kind, app, text FROM entry WHERE at >= ? AND (? = '' OR kind = ?) ORDER BY at DESC LIMIT 1000",
      )
      .all(since, options.kind ?? "", options.kind ?? "")
    return rows
      .map((row) => ({ ...row, text: decryptText(row.text, options.encryptionKey) }))
      .filter((row) => {
        const lower = row.text.toLowerCase()
        return terms.every((term) => lower.includes(term))
      })
      .slice(0, limit)
  }
  const match = matchQuery(query)
  if (!match) return []
  return db
    .query<Entry, [string, number, string, string, number]>(
      `SELECT e.id, e.at, e.kind, e.app, snippet(entry_fts, 0, '[', ']', '…', 24) AS text
       FROM entry_fts JOIN entry e ON e.id = entry_fts.rowid
       WHERE entry_fts MATCH ? AND e.at >= ? AND (? = '' OR e.kind = ?)
       ORDER BY e.at DESC LIMIT ?`,
    )
    .all(match, since, options.kind ?? "", options.kind ?? "", limit)
}

export const recent = (db: Database, minutes: number, limit = 10, now = Date.now(), encryptionKey?: Buffer): ReadonlyArray<Entry> =>
  db
    .query<Entry, [number, number]>("SELECT id, at, kind, app, text FROM entry WHERE at >= ? ORDER BY at DESC LIMIT ?")
    .all(now - minutes * 60_000, Math.min(limit, 50))
    .map((row) => ({ ...row, text: decryptText(row.text, encryptionKey) }))

/** Deletes everything older than the retention window; returns how many entries went. */
export const prune = (db: Database, retentionDays: number, now = Date.now()) =>
  db.query("DELETE FROM entry WHERE at < ?").run(now - retentionDays * 86_400_000).changes

/** "Forget the last N minutes" — the panic button for something that should not have been recorded. */
export const forget = (db: Database, minutes: number, now = Date.now()) =>
  db.query("DELETE FROM entry WHERE at >= ?").run(now - minutes * 60_000).changes

export const count = (db: Database) => db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM entry").get()?.n ?? 0

/** Reports what is currently stored in screen/audio memory without exposing secrets (`G15`). */
export const inspectStored = (db: Database, location?: string) => {
  const totals = db
    .query<{ total: number; screen: number; audio: number; encrypted: number; oldest: number | null; newest: number | null }, []>(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN kind = 'screen' THEN 1 ELSE 0 END) AS screen,
        SUM(CASE WHEN kind = 'audio' THEN 1 ELSE 0 END) AS audio,
        SUM(CASE WHEN text LIKE 'enc:v1:%' THEN 1 ELSE 0 END) AS encrypted,
        MIN(at) AS oldest,
        MAX(at) AS newest
       FROM entry`,
    )
    .get()
  const apps = db
    .query<{ app: string; n: number }, []>("SELECT app, COUNT(*) AS n FROM entry WHERE app != '' GROUP BY app ORDER BY n DESC LIMIT 20")
    .all()
  const sizeBytes = location && existsSync(location) ? statSync(location).size : 0
  return {
    total: totals?.total ?? 0,
    screen: totals?.screen ?? 0,
    audio: totals?.audio ?? 0,
    encrypted: totals?.encrypted ?? 0,
    ...(totals?.oldest ? { oldestAt: new Date(totals.oldest).toISOString() } : {}),
    ...(totals?.newest ? { newestAt: new Date(totals.newest).toISOString() } : {}),
    apps,
    sizeBytes,
  }
}

/** One-command total wipe of screen & audio memory, FTS index, optional encryption key and evidence frames (`G15`). */
export const wipeAll = (
  db: Database,
  options: { readonly keyPath?: string; readonly evidencePath?: string } = {},
): { readonly deletedEntries: number; readonly removedEvidence: boolean; readonly removedKey: boolean } => {
  const deletedEntries = db.query("DELETE FROM entry").run().changes
  db.run("INSERT INTO entry_fts(entry_fts) VALUES('rebuild')")
  db.run("VACUUM")
  let removedEvidence = false
  if (options.evidencePath && existsSync(options.evidencePath)) {
    rmSync(options.evidencePath, { recursive: true, force: true })
    removedEvidence = true
  }
  let removedKey = false
  if (options.keyPath && existsSync(options.keyPath)) {
    rmSync(options.keyPath, { force: true })
    removedKey = true
  }
  return { deletedEntries, removedEvidence, removedKey }
}

export const describe = (entry: Entry) =>
  `${new Date(entry.at).toLocaleString()} [${entry.kind}${entry.app ? ` ${entry.app}` : ""}] ${entry.text}`

/**
 * The focused window's title: via AT-SPI, then KWin, on Wayland (compositors do not tell clients, and xdotool only sees Xwayland
 * windows), via xdotool on X11. Undefined means the window could not be identified.
 */
export const activeTitle = () => {
  const wayland = process.env.XDG_SESSION_TYPE === "wayland" || Boolean(process.env.WAYLAND_DISPLAY)
  // AT-SPI first; an unpopulated accessibility bus gives no window, then KWin's own scripting interface is asked.
  if (wayland) return LaptopAtspi.activeTitle().pipe(Effect.flatMap((title) => (title ? Effect.succeed(title) : LaptopKwin.activeTitle())))
  return LaptopVision.which("xdotool")
    ? LaptopVision.exec("xdotool", ["getactivewindow", "getwindowname"]).pipe(Effect.map((title) => title.trim()), Effect.orElseSucceed(() => undefined))
    : Effect.succeed(undefined)
}

/** One screen capture: skipped for private windows or windows with active password fields; OCR text stored (optionally encrypted) (`G15`). */
export const captureScreen = (db: Database, options: { readonly encryptionKey?: Buffer } = {}) =>
  Effect.gen(function* () {
    const title = yield* activeTitle()
    if (title && PRIVATE_TITLE.test(title)) return "skipped: private window" as const
    // On Wayland an unidentified window may be a private one, so nothing is captured rather than guessed.
    if (!title && (process.env.XDG_SESSION_TYPE === "wayland" || process.env.WAYLAND_DISPLAY)) return "skipped: window unknown" as const
    // Skip capture whenever AT-SPI exposes a password/secure field in the focused window (`G15`, `G8`).
    if (yield* LaptopAtspi.activeHasSecretField(6)) return "skipped: secret field" as const
    const dir = yield* Effect.promise(() => mkdtemp(path.join(os.tmpdir(), "opencode-recall-")))
    yield* Effect.promise(() => chmod(dir, 0o700))
    return yield* Effect.gen(function* () {
      const image = path.join(dir, "screen.png")
      yield* LaptopVision.capture(image, { mode: "window" })
      const words = yield* LaptopVision.ocr(image)
      const id = store(db, { kind: "screen", app: title ?? "", text: words.map((box) => box.text).join(" "), encryptionKey: options.encryptionKey })
      return id === undefined ? ("skipped: unchanged" as const) : ("stored" as const)
    }).pipe(Effect.ensuring(Effect.promise(() => rm(dir, { recursive: true, force: true }))))
  })

/** One slice of microphone audio, transcribed and stored. Silence stores nothing. */
export const captureAudio = (db: Database, options: { readonly seconds: number; readonly model: string | undefined; readonly encryptionKey?: Buffer }) =>
  Effect.gen(function* () {
    const dir = yield* Effect.promise(() => mkdtemp(path.join(os.tmpdir(), "opencode-recall-")))
    yield* Effect.promise(() => chmod(dir, 0o700))
    return yield* Effect.gen(function* () {
      const wav = yield* LaptopSpeech.record(path.join(dir, "audio.wav"), options.seconds)
      const text = yield* LaptopSpeech.transcribe(wav, options.model)
      return store(db, { kind: "audio", text, encryptionKey: options.encryptionKey }) === undefined ? ("skipped: silence" as const) : ("stored" as const)
    }).pipe(Effect.ensuring(Effect.promise(() => rm(dir, { recursive: true, force: true }))))
  })

export interface EvidencePair {
  readonly stepId: string
  readonly before: string
  readonly after: string
  readonly metadataFile: string
  readonly maskedRegions: number
  readonly createdAt: string
}

export interface SaveEvidenceOptions {
  readonly dir?: string
  readonly stepId: string
  readonly beforeFile: string
  readonly afterFile: string
  /** Password/secure bounding boxes from `LaptopAtspi.secretBounds(...)` to black out BEFORE saving (`C10`, `G8`). */
  readonly secretBounds?: ReadonlyArray<LaptopVision.Region>
  /** Optional window origin offset (e.g. on Wayland where AT-SPI bounds are window-relative) to map `secretBounds` into image pixels. */
  readonly windowOrigin?: LaptopVision.Point
  /** Optional AT-SPI client-area size for active-window captures with server-side window decorations (titlebar/border inset). */
  readonly clientSize?: { readonly width: number; readonly height: number }
  /** Display scale factor for mapping logical `secretBounds` into screenshot pixels. Defaults to 1. */
  readonly displayScale?: number
  /** Optional downscale max edge for saved evidence frames. */
  readonly maxEdge?: number
  /** Maximum number of evidence step pairs to retain (oldest pruned first). Defaults to 100. */
  readonly maxPairs?: number
  /** Maximum age in ms before evidence pairs are pruned. Defaults to 7 days. */
  readonly maxAgeMs?: number
  readonly now?: number
}

export const evidenceDir = () => path.join(LaptopMacro.home(), "evidence-frames")

/** Prunes evidence frame pairs exceeding `maxAgeMs` or `maxPairs` (`C10`). */
export const pruneEvidence = (dir: string, options: { readonly maxPairs?: number; readonly maxAgeMs?: number; readonly now?: number } = {}) => {
  const maxPairs = options.maxPairs ?? 100
  const maxAgeMs = options.maxAgeMs ?? 7 * 86_400_000
  const now = options.now ?? Date.now()
  let removed = 0
  let entries: Array<{ readonly stem: string; readonly mtimeMs: number }> = []
  try {
    entries = readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => ({
        stem: name.slice(0, -5),
        mtimeMs: statSync(path.join(dir, name)).mtimeMs,
      }))
      .toSorted((a, b) => b.mtimeMs - a.mtimeMs)
  } catch {
    return 0
  }
  entries.forEach((entry, index) => {
    if (index < maxPairs && now - entry.mtimeMs <= maxAgeMs) return
    for (const suffix of [".json", "-before.png", "-after.png"]) {
      try {
        rmSync(path.join(dir, `${entry.stem}${suffix}`), { force: true })
      } catch {
        // ignore missing files
      }
    }
    removed++
  })
  return removed
}

/**
 * Saves a masked before/after evidence frame pair for a step (`C10`):
 * 1. Masks every password/secure field bounding box (`C3`/`G8`) in memory before writing to disk.
 * 2. Optionally downscales the masked frames while preserving local-only `0o700` directory permissions.
 * 3. Enforces retention limits (`maxPairs` and `maxAgeMs`).
 */
export const saveEvidencePair = (
  options: SaveEvidenceOptions,
): Effect.Effect<EvidencePair, LaptopVision.VisionError> =>
  Effect.gen(function* () {
    const dir = options.dir ?? evidenceDir()
    const safeId = options.stepId.replace(/[^a-zA-Z0-9._-]+/g, "_")
    const scale = options.displayScale && options.displayScale > 0 ? options.displayScale : 1
    const baseOx = options.windowOrigin?.x ?? 0
    const baseOy = options.windowOrigin?.y ?? 0
    const rawSecrets = options.secretBounds ?? []
    yield* Effect.sync(() => {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
    })
    const beforeOut = path.join(dir, `${safeId}-before.png`)
    const afterOut = path.join(dir, `${safeId}-after.png`)
    const metadataFile = path.join(dir, `${safeId}.json`)

    const processFrame = (src: string, dst: string) =>
      Effect.gen(function* () {
        const decoded = yield* LaptopChange.readPng(src)
        // Compensate for KDE server-side decorations (titlebar + side/bottom border) on active-window captures.
        const insetX =
          options.clientSize && decoded.width > options.clientSize.width * scale
            ? Math.max(0, Math.round((decoded.width - options.clientSize.width * scale) / 2))
            : 0
        const insetY =
          options.clientSize && decoded.height > options.clientSize.height * scale
            ? Math.max(0, Math.round(decoded.height - options.clientSize.height * scale - insetX))
            : 0
        const regions = rawSecrets.map((box) => ({
          x: Math.round((box.x + baseOx) * scale) + insetX,
          y: Math.round((box.y + baseOy) * scale) + insetY,
          width: Math.round(box.width * scale),
          height: Math.round(box.height * scale),
        }))
        const masked = regions.length > 0 ? LaptopChange.maskRegions(decoded, regions) : decoded
        yield* LaptopChange.writePng(dst, masked)
        if (options.maxEdge && Math.max(masked.width, masked.height) > options.maxEdge && (LaptopVision.which("magick") || LaptopVision.which("convert"))) {
          const tmp = `${dst}.scaled.png`
          yield* LaptopVision.downscale(dst, tmp, options.maxEdge).pipe(
            Effect.andThen(
              Effect.sync(() => {
                const bytes = Bun.file(tmp)
                return bytes
              }),
            ),
            Effect.ignore,
          )
          // Replace dst with scaled version if downscale succeeded
          yield* Effect.promise(async () => {
            if (await Bun.file(tmp).exists()) {
              await Bun.write(dst, Bun.file(tmp))
              rmSync(tmp, { force: true })
            }
          })
        }
      })

    yield* processFrame(options.beforeFile, beforeOut)
    yield* processFrame(options.afterFile, afterOut)

    const createdAt = new Date(options.now ?? Date.now()).toISOString()
    const record: EvidencePair = {
      stepId: options.stepId,
      before: beforeOut,
      after: afterOut,
      metadataFile,
      maskedRegions: rawSecrets.length,
      createdAt,
    }
    yield* Effect.sync(() => {
      writeFileSync(metadataFile, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 })
      pruneEvidence(dir, { maxPairs: options.maxPairs, maxAgeMs: options.maxAgeMs, now: options.now })
    })
    return record
  })
