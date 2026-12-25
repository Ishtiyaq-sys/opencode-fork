export * as LaptopOutbox from "./outbox.js"

import crypto from "crypto"
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs"
import path from "path"
import { Effect, Option, Schema } from "effect"
import { LaptopCards } from "./cards.js"
import { LaptopSecrets } from "./secrets.js"

/**
 * Workspace outbox and boundary review (`G10`, paired with `H5` approval cards):
 * Anything leaving the workspace (files, outbound messages, uploads) is staged in the workspace's `outbox/` folder
 * first and moves out ONLY after explicit human approval on a card showing the file list and optional evidence frame.
 * The clipboard bridge is one-way (`host -> workspace`) by default so untrusted workspace apps cannot exfiltrate via clipboard.
 */

export class OutboxError extends Schema.TaggedError<OutboxError>()("LaptopOutbox.Error", { message: Schema.String }) {}

export const OutboxItem = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["file", "message", "upload"]),
  label: Schema.String,
  stagedPath: Schema.String,
  destination: Schema.String,
  sizeBytes: Schema.Number,
  status: Schema.Literals(["pending", "released", "rejected", "expired"]),
  evidenceFrame: Schema.optionalKey(Schema.String),
  createdAt: Schema.Number,
  releasedAt: Schema.optionalKey(Schema.Number),
}).annotate({ identifier: "LaptopOutbox.OutboxItem" })
export type OutboxItem = typeof OutboxItem.Type

const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(OutboxItem)))

const manifestFile = (outboxDir: string) => path.join(outboxDir, "manifest.json")

export const list = (outboxDir: string): ReadonlyArray<OutboxItem> => {
  const file = manifestFile(outboxDir)
  if (!existsSync(file)) return []
  const decoded = decodeManifest(readFileSync(file, "utf8"))
  return Option.isSome(decoded) ? decoded.value : []
}

const saveManifest = (outboxDir: string, items: ReadonlyArray<OutboxItem>): void => {
  mkdirSync(outboxDir, { recursive: true, mode: 0o700 })
  writeFileSync(manifestFile(outboxDir), `${JSON.stringify(items, null, 2)}\n`, { mode: 0o600 })
}

/** Stages a file or payload into `outboxDir`; nothing touches `destination` until approved (`G10`). */
export const stage = (input: {
  readonly outboxDir: string
  readonly kind: OutboxItem["kind"]
  readonly label: string
  readonly destination: string
  readonly sourceFile?: string
  readonly content?: string
  readonly evidenceFrame?: string
  readonly now?: number
}): Effect.Effect<OutboxItem, OutboxError> =>
  Effect.gen(function* () {
    if (input.kind === "file" && LaptopSecrets.isCredentialPath(input.destination)) {
      return yield* new OutboxError({ message: `Refused: outbox destination "${input.destination}" is a credential path` })
    }
    if (!input.sourceFile && input.content === undefined) {
      return yield* new OutboxError({ message: "stage requires either sourceFile or content" })
    }
    const id = `out_${crypto.randomBytes(6).toString("hex")}`
    const safeName = path.basename(input.label || "item").replace(/[^A-Za-z0-9._-]+/g, "_") || "item"
    const stagedDir = path.join(input.outboxDir, "staged")
    const stagedPath = path.join(stagedDir, `${id}-${safeName}`)
    yield* Effect.try({
      try: () => {
        mkdirSync(stagedDir, { recursive: true, mode: 0o700 })
        if (input.sourceFile) {
          if (!existsSync(input.sourceFile)) throw new Error(`Source file not found: ${input.sourceFile}`)
          cpSync(input.sourceFile, stagedPath)
        } else {
          writeFileSync(stagedPath, input.content ?? "", { mode: 0o600 })
        }
      },
      catch: (error) => new OutboxError({ message: `Failed to stage outbox item: ${String(error)}` }),
    })
    const sizeBytes = statSync(stagedPath).size
    const item: OutboxItem = {
      id,
      kind: input.kind,
      label: input.label,
      stagedPath,
      destination: input.destination,
      sizeBytes,
      status: "pending",
      ...(input.evidenceFrame ? { evidenceFrame: input.evidenceFrame } : {}),
      createdAt: input.now ?? Date.now(),
    }
    saveManifest(input.outboxDir, [...list(input.outboxDir), item])
    return item
  })

/** Builds an interactive approval card for pending outbox items (`G10`, `H5`). */
export const buildReleaseCard = (
  outboxDir: string,
  options: { readonly evidenceFrame?: string; readonly expiresAt?: number } = {},
): LaptopCards.Card => {
  const pending = list(outboxDir).filter((item) => item.status === "pending")
  const frame = options.evidenceFrame ?? pending.find((item) => item.evidenceFrame)?.evidenceFrame
  return LaptopCards.outboxReleaseCard({
    items: pending.map((item) => ({ id: item.id, label: `${item.label} (${item.sizeBytes}B)`, destination: item.destination })),
    ...(frame ? { evidenceFrame: frame } : {}),
    ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}),
  })
}

export interface ReleaseResult {
  readonly released: ReadonlyArray<OutboxItem>
  readonly rejected: ReadonlyArray<OutboxItem>
  readonly expired: boolean
}

/**
 * Releases ONLY the approved outbox items to their destinations (`G10`).
 * Refuses release if the approval has expired (`expiresAt <= now` -> denial) or if `approved` is false.
 */
export const applyApproval = (
  outboxDir: string,
  decision: {
    readonly approved: boolean
    readonly selectedIds?: ReadonlyArray<string>
    readonly expiresAt?: number
    readonly now?: number
  },
): Effect.Effect<ReleaseResult, OutboxError> =>
  Effect.gen(function* () {
    const now = decision.now ?? Date.now()
    const all = list(outboxDir)
    const pending = all.filter((item) => item.status === "pending")
    if (decision.expiresAt !== undefined && now >= decision.expiresAt) {
      const updated = all.map((item) => (item.status === "pending" ? { ...item, status: "expired" as const } : item))
      saveManifest(outboxDir, updated)
      return { released: [], rejected: updated.filter((item) => item.status === "expired"), expired: true }
    }
    if (!decision.approved) {
      const updated = all.map((item) => (item.status === "pending" ? { ...item, status: "rejected" as const } : item))
      saveManifest(outboxDir, updated)
      return { released: [], rejected: pending.map((item) => ({ ...item, status: "rejected" as const })), expired: false }
    }
    const chosen = new Set(decision.selectedIds ?? pending.map((item) => item.id))
    const released: OutboxItem[] = []
    const rejected: OutboxItem[] = []
    const updated: OutboxItem[] = []

    for (const item of all) {
      if (item.status !== "pending") {
        updated.push(item)
        continue
      }
      if (!chosen.has(item.id)) {
        const rej: OutboxItem = { ...item, status: "rejected" }
        rejected.push(rej)
        updated.push(rej)
        continue
      }
      if (item.kind === "file") {
        if (LaptopSecrets.isCredentialPath(item.destination)) {
          return yield* new OutboxError({ message: `Refused release to credential path: ${item.destination}` })
        }
        yield* Effect.try({
          try: () => {
            mkdirSync(path.dirname(item.destination), { recursive: true })
            // Not a rename: the outbox and the destination may be on different file systems.
            cpSync(item.stagedPath, item.destination)
            rmSync(item.stagedPath)
          },
          catch: (error) => new OutboxError({ message: `Failed to move ${item.label} to ${item.destination}: ${String(error)}` }),
        })
      }
      const rel: OutboxItem = { ...item, status: "released", releasedAt: now }
      released.push(rel)
      updated.push(rel)
    }

    saveManifest(outboxDir, updated)
    return { released, rejected, expired: false }
  })

// ---- one-way clipboard bridge (`G10`) --------------------------------------------------------------------------------

export type ClipboardDirection = "host-to-workspace" | "workspace-to-host"

export interface ClipboardBridge {
  readonly mode: "one-way" | "bidirectional"
  readonly transfer: (input: {
    readonly direction: ClipboardDirection
    readonly text: string
    readonly explicitApproval?: boolean
  }) => { readonly allowed: boolean; readonly text?: string; readonly reason?: string }
}

/**
 * Clipboard bridge (`G10`): one-way (`host -> workspace`) by default so workspace apps cannot silently write
 * to the host clipboard. `workspace -> host` requires explicit per-transfer approval unless configured bidirectional.
 */
export const createClipboardBridge = (options: { readonly mode?: "one-way" | "bidirectional" } = {}): ClipboardBridge => {
  const mode = options.mode ?? "one-way"
  return {
    mode,
    transfer: (input) => {
      if (input.direction === "host-to-workspace") {
        return { allowed: true, text: input.text }
      }
      if (mode === "bidirectional" || input.explicitApproval === true) {
        return { allowed: true, text: input.text }
      }
      return {
        allowed: false,
        reason: "Clipboard bridge is one-way (host -> workspace) by default; explicit approval required to copy out to host",
      }
    },
  }
}
