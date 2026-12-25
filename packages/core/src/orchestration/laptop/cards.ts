export * as LaptopCards from "./cards.js"

import { existsSync, readFileSync } from "fs"
import { createServer } from "http"
import { Deferred, Duration, Effect, Option, Schema } from "effect"
import { LaptopAudit } from "./audit.js"

/**
 * Agent-to-UI micro-interfaces (`H4`, feature #19). Instead of a wall of text, the agent shows a small card: checkboxes to
 * pick which drafted actions to approve, a progress bar, a before/after preview, and buttons. One card model renders to a
 * floating local overlay (a one-shot loopback page opened as an app window) and to chat text for the remote gateway.
 */

export const Field = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("checkbox"),
    id: Schema.String,
    label: Schema.String,
    checked: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("progress"), label: Schema.String, value: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })) }),
  Schema.Struct({ type: Schema.Literal("diff"), label: Schema.String, before: Schema.String, after: Schema.String }),
  Schema.Struct({ type: Schema.Literal("text"), label: Schema.String, value: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("secret"),
    id: Schema.String,
    label: Schema.String,
    host: Schema.String.annotate({ description: "The one site this may be typed into, e.g. github.com." }),
  }),
])
export type Field = typeof Field.Type

export const Action = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  style: Schema.optionalKey(Schema.Literals(["primary", "danger", "plain"])),
})

export const Card = Schema.Struct({
  title: Schema.String,
  body: Schema.optionalKey(Schema.String),
  fields: Schema.optionalKey(Schema.Array(Field)),
  actions: Schema.Array(Action).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  /** Optional path to a masked evidence PNG frame shown on the approval card (`H5`, `C10`). */
  evidenceFrame: Schema.optionalKey(Schema.String),
  /** Epoch ms when this approval expires; expired approvals automatically deny (`H5`). */
  expiresAt: Schema.optionalKey(Schema.Number),
}).annotate({ identifier: "LaptopCards.Card" })
export type Card = typeof Card.Type

/** What the person did: the button they pressed and which checkboxes were ticked. */
export const Answer = Schema.Struct({
  action: Schema.String,
  checked: Schema.Array(Schema.String),
  secrets: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
})
export type Answer = typeof Answer.Type

const decodeAnswer = Schema.decodeUnknownOption(Schema.fromJsonString(Answer))

/** Escapes text for HTML; every card string comes from the model and is untrusted. */
export const escape = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char)

/** Plain-text rendering for chat channels and logs (secrets scrubbed before leaving the machine). */
export const toText = (card: Card) =>
  LaptopAudit.redactText(
    [
      `*${card.title}*`,
      ...(card.body ? [card.body] : []),
      ...(card.fields ?? []).map((field) =>
        field.type === "checkbox"
          ? `${field.checked ? "[x]" : "[ ]"} ${field.label}  (${field.id})`
          : field.type === "progress"
            ? `${field.label}: ${"#".repeat(Math.round(field.value * 10)).padEnd(10, "-")} ${Math.round(field.value * 100)}%`
            : field.type === "diff"
              ? `${field.label}\n- ${field.before}\n+ ${field.after}`
              : field.type === "secret"
                ? `${field.label}: (typed only on the computer)`
                : `${field.label}: ${field.value}`,
      ),
      ...(card.evidenceFrame ? [`Evidence frame: ${card.evidenceFrame}`] : []),
      ...(card.expiresAt ? [`Expires at: ${new Date(card.expiresAt).toISOString()}`] : []),
      `Reply: ${card.actions.map((action) => `${action.id} (${action.label})`).join(" | ")}`,
    ].join("\n"),
  )

const readFrameDataUrl = (filePath: string | undefined): string | undefined => {
  if (!filePath || !filePath.endsWith(".png") || !existsSync(filePath)) return undefined
  try {
    const bytes = readFileSync(filePath)
    if (bytes.length === 0 || bytes.length > 2 * 1024 * 1024) return undefined
    return `data:image/png;base64,${bytes.toString("base64")}`
  } catch {
    return undefined
  }
}

/** The page behind the overlay window. One nonce'd inline script and style; nothing loads from the network. */
export const html = (card: Card, nonce: string) => {
  const fields = (card.fields ?? [])
    .map((field) =>
      field.type === "checkbox"
        ? `<label class="row"><input type="checkbox" name="${escape(field.id)}"${field.checked ? " checked" : ""}> ${escape(field.label)}</label>`
        : field.type === "progress"
          ? `<div class="row">${escape(field.label)}<div class="bar"><div style="width:${Math.round(field.value * 100)}%"></div></div></div>`
          : field.type === "diff"
            ? `<div class="row">${escape(field.label)}<div class="diff"><del>${escape(field.before)}</del><ins>${escape(field.after)}</ins></div></div>`
            : field.type === "secret"
              ? `<label class="row">${escape(field.label)} for <b>${escape(field.host)}</b> <input type="password" name="${escape(field.id)}" autocomplete="off"></label>`
              : `<div class="row"><b>${escape(field.label)}</b> ${escape(field.value)}</div>`,
    )
    .join("\n")
  const frameUrl = readFrameDataUrl(card.evidenceFrame)
  const frameHtml = frameUrl
    ? `<div class="row"><img class="evidence" src="${frameUrl}" alt="Evidence frame"></div>`
    : card.evidenceFrame
      ? `<div class="row"><b>Evidence</b> ${escape(card.evidenceFrame)}</div>`
      : ""
  const buttons = card.actions
    .map((action) => `<button class="${action.style ?? "plain"}" data-id="${escape(action.id)}">${escape(action.label)}</button>`)
    .join("\n")
  const imgCsp = frameUrl ? " img-src data:;" : ""
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escape(card.title)}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none';${imgCsp} style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'">
<style nonce="${nonce}">
body{font:14px system-ui;margin:0;padding:16px;background:#1e1f24;color:#eee}h1{font-size:16px;margin:0 0 8px}.row{margin:8px 0;display:block}
.evidence{max-width:100%;max-height:220px;border-radius:6px;border:1px solid #444}
.bar{background:#333;border-radius:4px;height:8px}.bar div{background:#4c9aff;height:8px;border-radius:4px}
.diff del{display:block;color:#f66}.diff ins{display:block;color:#6c6;text-decoration:none}
button{margin:12px 8px 0 0;padding:6px 14px;border:0;border-radius:6px;font:inherit;cursor:pointer}.primary{background:#4c9aff;color:#fff}.danger{background:#e5484d;color:#fff}.plain{background:#3a3b42;color:#eee}
</style></head><body><h1>${escape(card.title)}</h1>${card.body ? `<p>${escape(card.body)}</p>` : ""}${fields}${frameHtml}<div>${buttons}</div>
<script nonce="${nonce}">
document.querySelectorAll("button").forEach((b)=>b.addEventListener("click",async()=>{
  const checked=[...document.querySelectorAll("input:checked")].map((i)=>i.name);
  const secrets=Object.fromEntries([...document.querySelectorAll("input[type=password]")].filter((i)=>i.value).map((i)=>[i.name,i.value]));
  await fetch(location.pathname,{method:"POST",body:JSON.stringify({action:b.dataset.id,checked,secrets})});
  document.body.innerHTML="<p>Done. You can close this window.</p>";setTimeout(()=>window.close(),600);
}));
</script></body></html>`
}

export class CardTimeout extends Schema.TaggedError<CardTimeout>()("LaptopCards.Timeout", { message: Schema.String }) {}

/**
 * Serves one card on a loopback port behind an unguessable path and waits for the answer. `open` receives the URL (the
 * caller opens it as an app window, or sends it to the person); the server closes with the scope. A wrong path gets 404,
 * an answer naming an action the card does not have is refused, and only the first answer counts.
 */
export const serve = (card: Card, options: { readonly timeout: Duration.Duration; readonly open: (url: string) => Effect.Effect<void> }) =>
  Effect.scoped(
    Effect.gen(function* () {
      const answered = yield* Deferred.make<Answer>()
      const secret = crypto.randomUUID()
      const nonce = crypto.randomUUID().replace(/-/g, "")
      const known = new Set(card.actions.map((action) => action.id))
      const server = createServer((request, response) => {
        if (request.url !== `/${secret}`) {
          response.writeHead(404).end()
          return
        }
        if (request.method === "GET") {
          response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(html(card, nonce))
          return
        }
        if (request.method !== "POST") {
          response.writeHead(405).end()
          return
        }
        const body: Buffer[] = []
        let receivedBytes = 0
        let tooLarge = false
        request.on("data", (chunk: Buffer) => {
          receivedBytes += chunk.length
          if (receivedBytes > 32 * 1024) {
            tooLarge = true
            response.writeHead(413).end()
            request.destroy()
            return
          }
          body.push(chunk)
        })
        request.on("end", () => {
          if (tooLarge) return
          const parsed = decodeAnswer(Buffer.concat(body).toString("utf8").slice(0, 10_000))
          if (Option.isNone(parsed) || !known.has(parsed.value.action)) {
            response.writeHead(400).end()
            return
          }
          Effect.runSync(Deferred.succeed(answered, parsed.value))
          response.writeHead(204).end()
        })
      })
      yield* Effect.acquireRelease(
        Effect.promise(() => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))),
        () => Effect.promise(() => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve())))),
      )
      const address = server.address()
      const port = typeof address === "object" && address ? address.port : 0
      const url = `http://127.0.0.1:${port}/${secret}`
      yield* options.open(url)
      return yield* Deferred.await(answered).pipe(
        Effect.timeoutOrElse({
          duration: options.timeout,
          orElse: () => Effect.fail(new CardTimeout({ message: "The card was not answered in time" })),
        }),
      )
    }),
  )

// ---- approval card builders & unified waiting inbox (H5, aligned with harness blocks / Y5) ---------------------------

export type ApprovalKind = "outbox" | "boundary" | "domain" | "risky"

export const outboxReleaseCard = (input: {
  readonly items: ReadonlyArray<{ readonly id: string; readonly label: string; readonly destination: string }>
  readonly evidenceFrame?: string
  readonly expiresAt?: number
}): Card => ({
  title: "Approve outbox release?",
  body: `${input.items.length} staged item${input.items.length === 1 ? "" : "s"} waiting to leave the workspace.`,
  fields: input.items.map((item) => ({
    type: "checkbox" as const,
    id: item.id,
    label: `${item.label} → ${item.destination}`,
    checked: true,
  })),
  actions: [
    { id: "approve", label: "Release selected", style: "primary" },
    { id: "reject", label: "Reject all", style: "danger" },
  ],
  ...(input.evidenceFrame ? { evidenceFrame: input.evidenceFrame } : {}),
  ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
})

export const boundaryCrossingCard = (input: {
  readonly fromProfile: string
  readonly toProfile: string
  readonly reason: string
  readonly evidenceFrame?: string
  readonly expiresAt?: number
}): Card => ({
  title: "Approve boundary crossing?",
  body: input.reason,
  fields: [
    { type: "diff", label: "Access profile change", before: input.fromProfile, after: input.toProfile },
  ],
  actions: [
    { id: "approve", label: "Allow once", style: "primary" },
    { id: "reject", label: "Deny", style: "danger" },
  ],
  ...(input.evidenceFrame ? { evidenceFrame: input.evidenceFrame } : {}),
  ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
})

export const domainApprovalCard = (input: {
  readonly domain: string
  readonly url: string
  readonly ttlMinutes?: number
  readonly evidenceFrame?: string
  readonly expiresAt?: number
}): Card => ({
  title: `Allow domain ${input.domain}?`,
  body: `Unlisted domain requested (temporary grant: ${input.ttlMinutes ?? 15} min).`,
  fields: [{ type: "text", label: "URL", value: input.url }],
  actions: [
    { id: "approve", label: "Allow temporarily", style: "primary" },
    { id: "reject", label: "Block domain", style: "danger" },
  ],
  ...(input.evidenceFrame ? { evidenceFrame: input.evidenceFrame } : {}),
  ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
})

export const riskyActionCard = (input: {
  readonly category: string
  readonly summary: string
  readonly reason: string
  readonly evidenceFrame?: string
  readonly expiresAt?: number
}): Card => ({
  title: `Confirm risky action (${input.category})`,
  body: input.reason,
  fields: [{ type: "text", label: "Action", value: input.summary }],
  actions: [
    { id: "approve", label: "Confirm once", style: "primary" },
    { id: "reject", label: "Cancel", style: "danger" },
  ],
  ...(input.evidenceFrame ? { evidenceFrame: input.evidenceFrame } : {}),
  ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
})

export interface PendingApproval {
  readonly id: string
  readonly kind: ApprovalKind
  readonly sessionID: string
  readonly card: Card
  readonly createdAt: number
  readonly expiresAt: number
  readonly status: "pending" | "approved" | "denied" | "expired"
  readonly checked?: ReadonlyArray<string>
}

/**
 * Unified waiting approval inbox (`H5`, aligned with harness blocks & `Y5`).
 * Expired or unattended approvals ALWAYS transition to `"expired"` (denial), never auto-approve.
 */
export const createApprovalInbox = (options: { readonly defaultTtlMs?: number } = {}) => {
  const defaultTtlMs = options.defaultTtlMs ?? 5 * 60_000
  const items = new Map<string, PendingApproval>()

  const pruneExpired = (now = Date.now()): ReadonlyArray<PendingApproval> => {
    const expired: PendingApproval[] = []
    for (const [id, item] of items.entries()) {
      if (item.status === "pending" && now >= item.expiresAt) {
        const next: PendingApproval = { ...item, status: "expired" }
        items.set(id, next)
        expired.push(next)
      }
    }
    return expired
  }

  return {
    submit: (input: {
      readonly id?: string
      readonly kind: ApprovalKind
      readonly sessionID: string
      readonly card: Card
      readonly ttlMs?: number
      readonly now?: number
    }): PendingApproval => {
      const now = input.now ?? Date.now()
      const expiresAt = input.card.expiresAt ?? now + (input.ttlMs ?? defaultTtlMs)
      const id = input.id ?? `apr_${crypto.randomUUID().slice(0, 8)}`
      const entry: PendingApproval = {
        id,
        kind: input.kind,
        sessionID: input.sessionID,
        card: { ...input.card, expiresAt },
        createdAt: now,
        expiresAt,
        status: "pending",
      }
      items.set(id, entry)
      return entry
    },
    decide: (
      id: string,
      decision: "approve" | "reject",
      options2: { readonly checked?: ReadonlyArray<string>; readonly now?: number } = {},
    ): PendingApproval | undefined => {
      const now = options2.now ?? Date.now()
      pruneExpired(now)
      const current = items.get(id)
      if (!current || current.status !== "pending") return current
      const next: PendingApproval = {
        ...current,
        status: decision === "approve" ? "approved" : "denied",
        ...(options2.checked ? { checked: options2.checked } : {}),
      }
      items.set(id, next)
      return next
    },
    pruneExpired,
    listPending: (now = Date.now()): ReadonlyArray<PendingApproval> => {
      pruneExpired(now)
      return [...items.values()].filter((item) => item.status === "pending")
    },
    get: (id: string, now = Date.now()): PendingApproval | undefined => {
      pruneExpired(now)
      return items.get(id)
    },
  }
}

// ---- takeover banner (H4, aligned with harness U7) -------------------------------------------------------------------

export type ControlMode = "agent" | "paused" | "human_takeover" | "stopped"

export interface ControlBanner {
  readonly mode: ControlMode
  readonly agentActing: boolean
  readonly visible: boolean
  readonly headline: string
  readonly detail: string
  readonly watchMode: "hidden" | "windowed"
  readonly workspaceId?: string
}

/** Builds the live control banner model (`H4`): visible when the agent acts, clears/flips cleanly on takeover or stop. */
export const buildControlBanner = (input: {
  readonly mode: ControlMode
  readonly task: string
  readonly stepLabel?: string
  readonly watchMode?: "hidden" | "windowed"
  readonly workspaceId?: string
}): ControlBanner => {
  const watchMode = input.watchMode ?? "hidden"
  if (input.mode === "agent") {
    return {
      mode: "agent",
      agentActing: true,
      visible: true,
      headline: `AGENT IN CONTROL · ${input.task}`,
      detail: `${input.stepLabel ? `${input.stepLabel} · ` : ""}Watch=${watchMode} · Pause or Take Over at any time`,
      watchMode,
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    }
  }
  if (input.mode === "paused") {
    return {
      mode: "paused",
      agentActing: false,
      visible: true,
      headline: `PAUSED · ${input.task}`,
      detail: "Workspace held; Resume to continue or Take Over to act yourself",
      watchMode,
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    }
  }
  if (input.mode === "human_takeover") {
    return {
      mode: "human_takeover",
      agentActing: false,
      visible: false,
      headline: `YOU ARE IN CONTROL · ${input.task}`,
      detail: "Agent is parked until you press Resume (screen & world state will be re-read)",
      watchMode,
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    }
  }
  return {
    mode: "stopped",
    agentActing: false,
    visible: false,
    headline: `STOPPED · ${input.task}`,
    detail: "Agent stopped and workspace released",
    watchMode,
    ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
  }
}

/** Renders the watch-view HTML banner overlay (`H4`). */
export const bannerHtml = (banner: ControlBanner): string => {
  const bg = banner.mode === "agent" ? "#1d4ed8" : banner.mode === "paused" ? "#b45309" : banner.mode === "human_takeover" ? "#15803d" : "#374151"
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{margin:0;padding:8px 14px;background:${bg};color:#fff;font:600 13px system-ui;display:flex;justify-content:space-between;align-items:center}small{font-weight:400;opacity:.9}</style></head><body><span>${escape(banner.headline)}</span><small>${escape(banner.detail)}</small></body></html>`
}
