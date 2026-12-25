export * as LaptopGateway from "./gateway.js"

import { createHmac, timingSafeEqual } from "crypto"
import { createServer, type Server } from "http"
import path from "path"
import { Duration, Effect, Fiber, Option, Ref, Schedule, Schema, Scope } from "effect"
import { LaptopAudit } from "./audit.js"
import { LaptopCards } from "./cards.js"
import type { LaptopSettings } from "./settings.js"

/**
 * The remote gateway (`H4`, feature #12): text the laptop from a phone and get approval cards back. Telegram, Discord, Slack
 * and WhatsApp are polled or received with plain HTTP; only an allow-listed sender can send a task or answer an approval,
 * and nothing is ever offered as "always allow" remotely.
 */

export type Name = "telegram" | "discord" | "slack" | "whatsapp" | "signal"

export class GatewayError extends Schema.TaggedError<GatewayError>()("LaptopGateway.Error", { message: Schema.String }) {}

export interface Inbound {
  readonly channel: Name
  readonly from: string
  readonly text: string
  /** A pressed card button, `a:<code>:<action>`, from a transport that has buttons. */
  readonly callback?: string
  /** Transport-assigned unique message ID for replay deduplication (`G13`). */
  readonly messageId?: string
  /** Thread/chat identifier binding a remote conversation to a task chain (`X7`). */
  readonly threadId?: string
}

export const MAX_WEBHOOK_BYTES = 256 * 1024
export const DEFAULT_MAX_INBOUND_PER_MINUTE = 20
export const DEFAULT_APPROVAL_TTL_MS = 5 * 60_000

export interface Transport {
  readonly name: Name
  readonly poll: () => Effect.Effect<ReadonlyArray<Inbound>, GatewayError>
  readonly send: (text: string) => Effect.Effect<void, GatewayError>
  /** Sends a card; `code` ties button presses and text replies back to it. */
  readonly card: (card: LaptopCards.Card, code: string) => Effect.Effect<void, GatewayError>
}

const fail = (message: string) => new GatewayError({ message })
const token = (env: string) => process.env[env]

const call = (url: string, init: RequestInit) =>
  Effect.tryPromise({
    try: async () => {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })
      if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`)
      return (await response.json()) as unknown
    },
    catch: (error) => fail(String(error).replace(/bot[0-9]+:[A-Za-z0-9_-]+/g, "bot<token>")),
  })

const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
})

const rows = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null) : []
const text = (value: unknown) => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "")
const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {})

// ---- transports ------------------------------------------------------------------------------------------------------

export const telegram = (config: LaptopSettings.Channel): Effect.Effect<Transport, GatewayError> =>
  Effect.gen(function* () {
    const secret = token(config.token_env)
    if (!secret) return yield* fail(`${config.token_env} is not set`)
    const base = `${config.apiBase ?? "https://api.telegram.org"}/bot${secret}`
    const offset = yield* Ref.make(0)
    return {
      name: "telegram",
      poll: () =>
        Effect.gen(function* () {
          const body = record(yield* call(`${base}/getUpdates?timeout=0&offset=${yield* Ref.get(offset)}`, { method: "GET" }))
          const updates = rows(body.result)
          yield* Ref.update(offset, (current) => Math.max(current, ...updates.map((update) => Number(update.update_id) + 1)))
          const inbound = yield* Effect.forEach(updates, (update) =>
            Effect.gen(function* () {
              const message = record(update.message)
              const query = record(update.callback_query)
              if (query.id !== undefined) {
                yield* call(`${base}/answerCallbackQuery`, json({ callback_query_id: query.id })).pipe(Effect.ignore)
                return [{ channel: "telegram", from: text(record(record(query.message).chat).id), text: "", callback: text(query.data) } as const]
              }
              return text(message.text) ? [{ channel: "telegram", from: text(record(message.chat).id), text: text(message.text) } as const] : []
            }),
          )
          return inbound.flat()
        }),
      send: (message) => call(`${base}/sendMessage`, json({ chat_id: config.target, text: message.slice(0, 4000) })).pipe(Effect.asVoid),
      card: (card, code) =>
        call(
          `${base}/sendMessage`,
          json({
            chat_id: config.target,
            text: LaptopCards.toText(card).slice(0, 4000),
            reply_markup: { inline_keyboard: [card.actions.map((action) => ({ text: action.label, callback_data: `a:${code}:${action.id}` }))] },
          }),
        ).pipe(Effect.asVoid),
    } satisfies Transport
  })

export const discord = (config: LaptopSettings.Channel): Effect.Effect<Transport, GatewayError> =>
  Effect.gen(function* () {
    const secret = token(config.token_env)
    if (!secret) return yield* fail(`${config.token_env} is not set`)
    const base = `${config.apiBase ?? "https://discord.com/api/v10"}/channels/${config.target}/messages`
    const headers = { authorization: `Bot ${secret}` }
    // Snowflake ids sort numerically; the cursor starts at "now" so old chat is never replayed as tasks.
    const cursor = yield* Ref.make<string | undefined>(undefined)
    const send = (content: string) => call(base, json({ content: content.slice(0, 1900) }, headers)).pipe(Effect.asVoid)
    return {
      name: "discord",
      poll: () =>
        Effect.gen(function* () {
          const after = yield* Ref.get(cursor)
          const messages = rows(yield* call(`${base}?limit=${after ? 50 : 1}${after ? `&after=${after}` : ""}`, { method: "GET", headers }))
          const newest = messages.map((message) => text(message.id)).toSorted((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)).at(-1)
          if (newest) yield* Ref.set(cursor, newest)
          if (!after) return []
          return messages
            .filter((message) => record(message.author).bot !== true)
            .toReversed()
            .map((message) => ({ channel: "discord" as const, from: text(record(message.author).id), text: text(message.content) }))
        }),
      send,
      card: (card) => send(LaptopCards.toText(card)),
    } satisfies Transport
  })

export const slack = (config: LaptopSettings.Channel): Effect.Effect<Transport, GatewayError> =>
  Effect.gen(function* () {
    const secret = token(config.token_env)
    if (!secret) return yield* fail(`${config.token_env} is not set`)
    const base = config.apiBase ?? "https://slack.com/api"
    const headers = { authorization: `Bearer ${secret}` }
    const oldest = yield* Ref.make(`${Date.now() / 1000}`)
    const send = (message: string) =>
      call(`${base}/chat.postMessage`, json({ channel: config.target, text: message.slice(0, 3500) }, headers)).pipe(
        Effect.flatMap((body) => (record(body).ok === true ? Effect.void : Effect.fail(fail(`Slack refused: ${text(record(body).error)}`)))),
      )
    return {
      name: "slack",
      poll: () =>
        Effect.gen(function* () {
          const since = yield* Ref.get(oldest)
          const body = record(yield* call(`${base}/conversations.history?channel=${config.target}&oldest=${since}&limit=50`, { method: "GET", headers }))
          // Slack answers HTTP 200 with ok:false (for example not_in_channel); without this the poll would silently return nothing.
          if (body.ok !== true) return yield* fail(`Slack refused: ${text(body.error)}`)
          const messages = rows(body.messages).filter((message) => message.bot_id === undefined && message.subtype === undefined)
          const newest = messages.map((message) => text(message.ts)).toSorted((a, b) => Number(a) - Number(b)).at(-1)
          if (newest) yield* Ref.set(oldest, newest)
          return messages.toReversed().map((message) => ({ channel: "slack" as const, from: text(message.user), text: text(message.text) }))
        }),
      send,
      card: (card) => send(LaptopCards.toText(card)),
    } satisfies Transport
  })

/** Signal through a signal-cli-rest-api server; receiving drains the server's queue, so no cursor is kept. */
export const signal = (config: NonNullable<LaptopSettings.Settings["gateway"]["signal"]>): Effect.Effect<Transport, GatewayError> =>
  Effect.sync(() => {
    const base = config.apiBase.replace(/\/$/, "")
    const send = (message: string) =>
      call(`${base}/v2/send`, json({ message: message.slice(0, 4000), number: config.account, recipients: [config.target] })).pipe(Effect.asVoid)
    return {
      name: "signal",
      poll: () =>
        call(`${base}/v1/receive/${encodeURIComponent(config.account)}`, { method: "GET" }).pipe(
          Effect.map((body) =>
            rows(body).flatMap((item) => {
              const envelope = record(item.envelope)
              const message = text(record(envelope.dataMessage).message)
              return message ? [{ channel: "signal" as const, from: text(envelope.sourceNumber) || text(envelope.source), text: message }] : []
            }),
          ),
        ),
      send,
      card: (card) => send(LaptopCards.toText(card)),
    } satisfies Transport
  })

/** `X-Hub-Signature-256: sha256=<hex>` over the raw body with the app secret. */
export const signatureValid = (secret: string, body: string, header: string | undefined) => {
  if (!header?.startsWith("sha256=")) return false
  const expected = Buffer.from(createHmac("sha256", secret).update(body).digest("hex"))
  const given = Buffer.from(header.slice(7))
  return expected.length === given.length && timingSafeEqual(expected, given)
}

/** Constant-time string comparison for webhook verify tokens (`G13`). */
export const secretEqual = (expected: string, actual: string | null | undefined): boolean => {
  if (!actual) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(actual)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Receives Cloud API webhooks on a loopback port (put a tunnel or reverse proxy in front) and sends replies through Graph. */
export const whatsapp = (config: NonNullable<LaptopSettings.Settings["gateway"]["whatsapp"]>) =>
  Effect.gen(function* () {
    const secret = token(config.token_env)
    const appSecret = token(config.appSecretEnv)
    const verify = token(config.verifyTokenEnv)
    if (!secret || !appSecret || !verify)
      return yield* fail(`${[config.token_env, config.appSecretEnv, config.verifyTokenEnv].filter((name) => !token(name)).join(", ")} must be set`)
    const queue = yield* Ref.make<ReadonlyArray<Inbound>>([])
    const seenWebhookIds = new Set<string>()
    const server: Server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost")
      if (request.method === "GET") {
        const ok = url.searchParams.get("hub.mode") === "subscribe" && secretEqual(verify, url.searchParams.get("hub.verify_token"))
        if (ok) response.writeHead(200).end(url.searchParams.get("hub.challenge") ?? "")
        else response.writeHead(403).end()
        return
      }
      const body: Buffer[] = []
      let received = 0
      let tooLarge = false
      request.on("data", (chunk: Buffer) => {
        received += chunk.length
        if (received > MAX_WEBHOOK_BYTES) {
          tooLarge = true
          response.writeHead(413).end()
          request.destroy()
          return
        }
        body.push(chunk)
      })
      request.on("end", () => {
        if (tooLarge) return
        const raw = Buffer.concat(body).toString("utf8")
        // An unsigned or wrongly signed body is dropped before it is parsed.
        if (!signatureValid(appSecret, raw, request.headers["x-hub-signature-256"] as string | undefined)) {
          response.writeHead(401).end()
          return
        }
        const parsed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(raw)
        const messages = Option.isSome(parsed)
          ? rows(record(parsed.value).entry).flatMap((entry) =>
              rows(entry.changes).flatMap((change) =>
                rows(record(change.value).messages).flatMap((message) => {
                  const msgId = text(message.id)
                  if (msgId) {
                    if (seenWebhookIds.has(msgId)) return []
                    seenWebhookIds.add(msgId)
                    if (seenWebhookIds.size > 1000) {
                      const oldest = seenWebhookIds.values().next().value
                      if (oldest !== undefined) seenWebhookIds.delete(oldest)
                    }
                  }
                  return text(record(message.text).body)
                    ? [
                        {
                          channel: "whatsapp" as const,
                          from: text(message.from),
                          text: text(record(message.text).body),
                          ...(msgId ? { messageId: msgId } : {}),
                        },
                      ]
                    : []
                }),
              ),
            )
          : []
        Effect.runSync(Ref.update(queue, (list) => [...list, ...messages]))
        response.writeHead(200).end()
      })
    })
    const port = yield* Effect.acquireRelease(
      Effect.promise(
        () =>
          new Promise<number>((resolve) =>
            server.listen(config.webhookPort ?? 0, "127.0.0.1", () => {
              const address = server.address()
              resolve(typeof address === "object" && address ? address.port : 0)
            }),
          ),
      ),
      () => Effect.promise(() => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve())))),
    )
    const send = (message: string) =>
      call(
        `${config.apiBase ?? "https://graph.facebook.com"}/v21.0/${config.phoneNumberID}/messages`,
        json({ messaging_product: "whatsapp", to: config.target, type: "text", text: { body: message.slice(0, 4000) } }, { authorization: `Bearer ${secret}` }),
      ).pipe(Effect.asVoid)
    return {
      port,
      transport: {
        name: "whatsapp",
        poll: () => Ref.getAndSet(queue, []),
        send,
        card: (card) => send(LaptopCards.toText(card)),
      } satisfies Transport,
    }
  })

// ---- the coordinator -------------------------------------------------------------------------------------------------

/** Sender checks are exact string matches against the allow-list; an empty list allows nobody. */
export const accepts = (allowed: ReadonlyArray<string>, from: string) => from !== "" && allowed.includes(from)

export type Decision = { readonly code: string; readonly decision: "approve" | "reject" } | undefined

const YES = /^(approve|approved|yes|y|ok|okay|allow)\b/i
const NO = /^(reject|rejected|no|n|deny|stop|cancel)\b/i

/**
 * Reads a text reply or a button press as an approval decision. A button carries its code; a text reply may name one
 * (`approve k3f9`) or, when exactly one approval is waiting, omit it. Anything else is not a decision.
 */
export const parseDecision = (inbound: Pick<Inbound, "text" | "callback">, pending: ReadonlyArray<string>): Decision => {
  const button = /^a:([a-z0-9]+):(approve|reject)$/.exec(inbound.callback ?? "")
  if (button?.[1] && pending.includes(button[1])) return { code: button[1], decision: button[2] as "approve" | "reject" }
  const words = inbound.text.trim()
  const decision = YES.test(words) ? "approve" : NO.test(words) ? "reject" : undefined
  if (!decision) return undefined
  const named = words.split(/\s+/)[1]?.toLowerCase()
  if (named && pending.includes(named)) return { code: named, decision }
  return pending.length === 1 && !named ? { code: pending[0]!, decision } : undefined
}

export interface Hooks {
  /** Hands a phone message to the bound laptop Session as a user prompt. */
  readonly prompt: (sessionID: string, text: string) => Effect.Effect<void, unknown>
  /** Answers a waiting permission request; a request that was already answered locally is not an error. */
  readonly reply: (requestID: string, decision: "once" | "reject") => Effect.Effect<void>
}

export interface Pending {
  readonly code: string
  readonly requestID: string
  readonly sessionID: string
  readonly summary: string
  readonly expiresAt: number
}

export interface Status {
  readonly running: boolean
  readonly sessionID?: string
  readonly chainID?: string
  readonly channels: ReadonlyArray<Name>
  readonly pending: ReadonlyArray<{ readonly code: string; readonly summary: string; readonly expiresAt: number }>
  readonly handled: number
  readonly ignored: number
  readonly rateLimited: number
  readonly replayed: number
  readonly expired: number
  readonly errorCount: number
  readonly lastError?: string
}

export interface MakeOptions {
  /** Max inbound messages per sender per 60 seconds (`G13`). Defaults to 20. */
  readonly maxInboundPerMinute?: number
  /** Approval card lifetime before auto-expiry to reject (`G13`). Defaults to 5 minutes. */
  readonly approvalTtlMs?: number
  /** Optional audit log file for inbound/approval security logging (`G13`). */
  readonly auditFile?: string
  /** Optional chain ID binding this phone thread to an execution chain (`X7`). */
  readonly chainID?: string
}

const BOT_TOKEN = /bot[0-9]+:[A-Za-z0-9_-]+/g
const ABS_POSIX = /(^|[\s"'(=,])(\/[^\s"'`),;:]+)/g
const ABS_WINDOWS = /(^|[\s"'(=,])([A-Za-z]:\\[^\s"'`),;]+)/g

const shortPromptReason = (error: unknown) => {
  const raw =
    typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
      ? error.message
      : String(error)
  const root = path.resolve(process.cwd())
  const stripOutside = (match: string, prefix: string, candidate: string) => {
    if (candidate.startsWith("//")) return match
    const resolved = path.resolve(candidate)
    if (resolved === root || resolved.startsWith(`${root}${path.sep}`)) return match
    return prefix
  }
  const cleaned = LaptopAudit.redactText(raw)
    .replace(BOT_TOKEN, "")
    .replace(ABS_POSIX, stripOutside)
    .replace(ABS_WINDOWS, stripOutside)
    .replace(/\s+/g, " ")
    .trim()
  return (cleaned || "unknown error").slice(0, 200)
}

/** Binds transports to one laptop Session: phone messages in become prompts, approval cards and results go back out. */
export const make = (
  hooks: Hooks,
  interval: () => Duration.Duration = () => Duration.seconds(5),
  security: MakeOptions = {},
) =>
  Effect.gen(function* () {
    const maxPerMinute = security.maxInboundPerMinute ?? DEFAULT_MAX_INBOUND_PER_MINUTE
    const approvalTtlMs = security.approvalTtlMs ?? DEFAULT_APPROVAL_TTL_MS
    const state = yield* Ref.make<{
      readonly sessionID?: string
      readonly chainID?: string
      readonly transports: ReadonlyArray<{ readonly transport: Transport; readonly allowed: ReadonlyArray<string> }>
      readonly pending: ReadonlyArray<Pending>
      readonly handled: number
      readonly ignored: number
      readonly rateLimited: number
      readonly replayed: number
      readonly expired: number
      readonly errorCount: number
      readonly lastError?: string
      readonly seenMessageIds: ReadonlyArray<string>
      readonly senderTimestamps: Readonly<Record<string, ReadonlyArray<number>>>
      readonly fiber?: Fiber.Fiber<unknown>
    }>({
      ...(security.chainID ? { chainID: security.chainID } : {}),
      transports: [],
      pending: [],
      handled: 0,
      ignored: 0,
      rateLimited: 0,
      replayed: 0,
      expired: 0,
      errorCount: 0,
      seenMessageIds: [],
      senderTimestamps: {},
    })
    const counter = yield* Ref.make(0)

    const nextCode = Ref.updateAndGet(counter, (n) => n + 1).pipe(
      Effect.map((n) => (n * 7919 + Math.floor(Math.random() * 1296)).toString(36).slice(-4).padStart(4, "k")),
    )

    const auditInbound = (
      sessionID: string,
      action: string,
      passed: boolean,
      observed: string,
      failureClass?: LaptopAudit.FailureClass,
    ) =>
      security.auditFile
        ? LaptopAudit.append(
            {
              at: new Date().toISOString(),
              sessionID,
              ...(security.chainID ? { runID: security.chainID } : {}),
              taskID: security.chainID ?? sessionID,
              stepID: `gw-${Date.now().toString(36)}`,
              tool: "laptop_gateway",
              action,
              observed: observed.slice(0, 300),
              passed,
              ...(failureClass ? { failureClass } : {}),
              durationMs: 0,
            },
            { file: security.auditFile },
          ).pipe(Effect.ignore)
        : Effect.void

    const reportError = (error: { readonly message: string }) =>
      Ref.update(state, (s) => ({ ...s, errorCount: s.errorCount + 1, lastError: error.message }))

    const expirePending = (now = Date.now()) =>
      Effect.gen(function* () {
        const expiredEntries = yield* Ref.modify(state, (s) => {
          const active = s.pending.filter((entry) => entry.expiresAt > now)
          const stale = s.pending.filter((entry) => entry.expiresAt <= now)
          return [stale, { ...s, pending: active, expired: s.expired + stale.length }] as const
        })
        yield* Effect.forEach(
          expiredEntries,
          (entry) => hooks.reply(entry.requestID, "reject").pipe(Effect.ignore),
          { discard: true },
        )
      })

    const handle = (item: Inbound, allowed: ReadonlyArray<string>, transport: Transport) =>
      Effect.gen(function* () {
        const now = Date.now()
        yield* expirePending(now)
        const current = yield* Ref.get(state)
        if (!accepts(allowed, item.from) || !current.sessionID) {
          yield* Ref.update(state, (s) => ({ ...s, ignored: s.ignored + 1 }))
          if (current.sessionID) {
            yield* auditInbound(current.sessionID, "inbound_unauthorized", false, `sender=${item.channel}:${item.from}`, "permission_denied")
          }
          return
        }
        // Replay deduplication when transport supplies a messageId (`G13`).
        if (item.messageId) {
          if (current.seenMessageIds.includes(item.messageId)) {
            yield* Ref.update(state, (s) => ({ ...s, replayed: s.replayed + 1 }))
            yield* auditInbound(current.sessionID, "inbound_replay", false, `replayed messageId=${item.messageId}`, "policy_denied")
            return
          }
          yield* Ref.update(state, (s) => ({ ...s, seenMessageIds: [...s.seenMessageIds, item.messageId!].slice(-500) }))
        }
        // Sliding 60-second per-sender rate limit (`G13`).
        const senderKey = `${item.channel}:${item.from}`
        const recentStamps = (current.senderTimestamps[senderKey] ?? []).filter((ts) => now - ts < 60_000)
        if (recentStamps.length >= maxPerMinute) {
          yield* Ref.update(state, (s) => ({ ...s, rateLimited: s.rateLimited + 1 }))
          yield* auditInbound(current.sessionID, "inbound_rate_limited", false, `sender=${senderKey} exceeded ${maxPerMinute}/min`, "policy_denied")
          return
        }
        yield* Ref.update(state, (s) => ({
          ...s,
          senderTimestamps: { ...s.senderTimestamps, [senderKey]: [...recentStamps, now] },
        }))

        const decision = parseDecision(item, current.pending.map((entry) => entry.code))
        yield* Ref.update(state, (s) => ({ ...s, handled: s.handled + 1 }))
        if (decision) {
          const entry = current.pending.find((candidate) => candidate.code === decision.code)
          if (entry) {
            yield* Ref.update(state, (s) => ({ ...s, pending: s.pending.filter((candidate) => candidate.code !== decision.code) }))
            // Remote approvals are NEVER "always" — always scoped to "once" or "reject" (`G13`).
            yield* hooks.reply(entry.requestID, decision.decision === "approve" ? "once" : "reject")
            yield* auditInbound(current.sessionID, `approval_${decision.decision}`, true, `code=${decision.code} sender=${senderKey}`)
          }
          return
        }
        if (item.text.trim()) {
          const cleanText = item.text.trim()
          const outcome = yield* Effect.result(hooks.prompt(current.sessionID, `[from ${item.channel}] ${cleanText}`))
          if (outcome._tag === "Success") {
            yield* auditInbound(current.sessionID, "inbound_task", true, `sender=${senderKey} text=${cleanText.slice(0, 120)}`)
            return
          }
          const reason = shortPromptReason(outcome.failure)
          yield* auditInbound(current.sessionID, "inbound_task", false, `prompt failed: ${reason}`, "error")
          const target = current.transports.find((entry) => entry.transport.name === item.channel)?.transport ?? transport
          yield* target.send(`Could not run that: ${reason}`).pipe(Effect.catch(reportError))
        }
      })

    const pollOnce = () =>
      Effect.gen(function* () {
        yield* expirePending()
        const { transports } = yield* Ref.get(state)
        yield* Effect.forEach(
          transports,
          (entry) =>
            entry.transport.poll().pipe(
              Effect.flatMap((items) => Effect.forEach(items, (item) => handle(item, entry.allowed, entry.transport), { discard: true })),
              Effect.catch(reportError),
            ),
          { discard: true },
        )
      })

    const everywhere = (send: (transport: Transport) => Effect.Effect<void, GatewayError>) =>
      Ref.get(state).pipe(
        Effect.flatMap((s) => Effect.forEach(s.transports, (entry) => send(entry.transport).pipe(Effect.catch(reportError)), { discard: true })),
      )

    const stop = () =>
      Effect.gen(function* () {
        const current = yield* Ref.get(state)
        if (current.fiber) yield* Fiber.interrupt(current.fiber)
        yield* Ref.update(state, (s) => ({ ...s, fiber: undefined, transports: [], pending: [], sessionID: undefined }))
      })

    return {
      start: (
        sessionID: string,
        transports: ReadonlyArray<{ readonly transport: Transport; readonly allowed: ReadonlyArray<string> }>,
        options: { readonly poll?: boolean; readonly chainID?: string } = {},
      ) =>
        Effect.gen(function* () {
          yield* stop()
          // A first poll sets each transport's cursor; errors are recorded rather than silently dropped (`H7`).
          yield* Ref.update(state, (s) => ({
            ...s,
            sessionID,
            chainID: options.chainID ?? s.chainID ?? (sessionID.startsWith("ses_") ? `chn_${sessionID.slice(4)}` : `chn_${sessionID}`),
            transports,
          }))
          yield* Effect.forEach(transports, (entry) => entry.transport.poll().pipe(Effect.catch(reportError)), { discard: true })
          if (options.poll === false) return
          const fiber = yield* pollOnce().pipe(Effect.repeat(Schedule.spaced(interval())), Effect.forkDetach)
          yield* Ref.update(state, (s) => ({ ...s, fiber }))
        }),
      stop,
      pollOnce,
      /**
       * Sends an approval card for a waiting permission request to every bound channel (`G13`).
       * Refuses requests flagged `widensProfile: true`: remote chat approvals can never widen access beyond the current profile.
       */
      requestApproval: (input: {
        readonly requestID: string
        readonly sessionID: string
        readonly summary: string
        readonly widensProfile?: boolean
        readonly ttlMs?: number
      }) =>
        Effect.gen(function* () {
          const current = yield* Ref.get(state)
          if (current.sessionID !== input.sessionID || current.transports.length === 0) return false
          if (input.widensProfile) {
            yield* auditInbound(
              input.sessionID,
              "remote_profile_widening_refused",
              false,
              `Refused remote approval that would widen access profile: ${input.summary.slice(0, 120)}`,
              "policy_denied",
            )
            return false
          }
          const code = yield* nextCode
          const expiresAt = Date.now() + (input.ttlMs ?? approvalTtlMs)
          const safeSummary = LaptopAudit.redactText(input.summary).slice(0, 600)
          yield* Ref.update(state, (s) => ({
            ...s,
            pending: [...s.pending, { code, requestID: input.requestID, sessionID: input.sessionID, summary: safeSummary, expiresAt }],
          }))
          const card: LaptopCards.Card = {
            title: "Approve this action?",
            body: safeSummary,
            actions: [
              { id: "approve", label: `Approve (${code})`, style: "primary" },
              { id: "reject", label: "Reject", style: "danger" },
            ],
          }
          yield* everywhere((transport) => transport.card(card, code))
          return true
        }),
      /** Sends a free-form card (not an approval) to every bound channel. */
      requestCard: (sessionID: string, card: LaptopCards.Card) =>
        Ref.get(state).pipe(
          Effect.flatMap((s) =>
            s.sessionID === sessionID && s.transports.length > 0
              ? everywhere((transport) => transport.card(card, "card")).pipe(Effect.as(true))
              : Effect.succeed(false),
          ),
        ),
      /** Sends the Session's answer back to the phone with secrets scrubbed (`G8`/`G13`). */
      notify: (sessionID: string, message: string) =>
        Ref.get(state).pipe(
          Effect.flatMap((s) =>
            s.sessionID === sessionID && message.trim()
              ? everywhere((transport) => transport.send(LaptopAudit.redactText(message)))
              : Effect.void,
          ),
        ),
      /** Drops a card whose request was answered somewhere else. */
      resolved: (requestID: string) => Ref.update(state, (s) => ({ ...s, pending: s.pending.filter((entry) => entry.requestID !== requestID) })),
      /** Advances a chain-bound gateway from an ended part to its continuation so phone messages reach the newest part (`X7`). */
      follow: (from: string, to: string) =>
        Ref.modify(state, (s) =>
          s.sessionID === from ? ([true, { ...s, sessionID: to }] as const) : ([false, s] as const),
        ).pipe(
          Effect.tap((moved) => (moved ? auditInbound(to, "chain_rollover", true, `from=${from} to=${to}`) : Effect.void)),
        ),
      status: () =>
        Ref.get(state).pipe(
          Effect.map(
            (s): Status => ({
              running: s.fiber !== undefined || s.transports.length > 0,
              ...(s.sessionID ? { sessionID: s.sessionID } : {}),
              ...(s.chainID ? { chainID: s.chainID } : {}),
              channels: s.transports.map((entry) => entry.transport.name),
              pending: s.pending.map((entry) => ({ code: entry.code, summary: entry.summary, expiresAt: entry.expiresAt })),
              handled: s.handled,
              ignored: s.ignored,
              rateLimited: s.rateLimited,
              replayed: s.replayed,
              expired: s.expired,
              errorCount: s.errorCount,
              ...(s.lastError ? { lastError: s.lastError } : {}),
            }),
          ),
        ),
    }
  })

export type Coordinator = Effect.Success<ReturnType<typeof make>>

type Built = { readonly transport: Transport; readonly allowed: ReadonlyArray<string> }

/** Builds the transports the settings configure; a channel with a missing token is reported, not fatal. */
export const build = (gateway: LaptopSettings.Settings["gateway"]) =>
  Effect.gen(function* () {
    const attempt = (effect: Effect.Effect<Transport, GatewayError, Scope.Scope> | undefined, allowed: ReadonlyArray<string> | undefined) =>
      effect === undefined
        ? Effect.succeed<{ built?: Built; error?: string }>({})
        : effect.pipe(
            Effect.map((transport): { built?: Built; error?: string } => ({ built: { transport, allowed: allowed ?? [] } })),
            Effect.catch((error) => Effect.succeed<{ built?: Built; error?: string }>({ error: error.message })),
          )
    const results = yield* Effect.all(
      [
        attempt(gateway.telegram ? telegram(gateway.telegram) : undefined, gateway.telegram?.allowed),
        attempt(gateway.discord ? discord(gateway.discord) : undefined, gateway.discord?.allowed),
        attempt(gateway.slack ? slack(gateway.slack) : undefined, gateway.slack?.allowed),
        attempt(gateway.signal ? signal(gateway.signal) : undefined, gateway.signal?.allowed),
        attempt(
          gateway.whatsapp ? whatsapp(gateway.whatsapp).pipe(Effect.map((built) => built.transport)) : undefined,
          gateway.whatsapp?.allowed,
        ),
      ],
      { concurrency: "unbounded" },
    )
    return {
      transports: results.flatMap((result) => (result.built ? [result.built] : [])),
      errors: results.flatMap((result) => (result.error ? [result.error] : [])),
    }
  })
