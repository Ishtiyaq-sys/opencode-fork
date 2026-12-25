import { describe, expect } from "bun:test"
import { createHmac } from "crypto"
import { createServer, type IncomingMessage, type Server } from "http"
import path from "path"
import { LaptopAudit } from "@opencode/core/orchestration/laptop/audit"
import { LaptopCards } from "@opencode/core/orchestration/laptop/cards"
import { LaptopGateway } from "@opencode/core/orchestration/laptop/gateway"
import type { LaptopSettings } from "@opencode/core/orchestration/laptop/settings"
import { Duration, Effect, Fiber, Layer, Ref, Schedule } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.empty)

/** A tiny HTTP server standing in for a chat service; every request is recorded and answered by `respond`. */
const fakeService = (respond: (request: { method: string; url: string; body: string; headers: IncomingMessage["headers"] }) => { status?: number; json: unknown }) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{ server: Server; base: string; requests: Array<{ method: string; url: string; body: string }> }>((resolve) => {
          const requests: Array<{ method: string; url: string; body: string }> = []
          const server = createServer((request, response) => {
            const chunks: Buffer[] = []
            request.on("data", (chunk: Buffer) => chunks.push(chunk))
            request.on("end", () => {
              const entry = { method: request.method ?? "", url: request.url ?? "", body: Buffer.concat(chunks).toString("utf8"), headers: request.headers }
              requests.push(entry)
              const answer = respond(entry)
              response.writeHead(answer.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(answer.json))
            })
          })
          server.listen(0, "127.0.0.1", () => {
            const address = server.address()
            resolve({ server, base: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`, requests })
          })
        }),
    ),
    ({ server }) => Effect.promise(() => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve())))),
  )

const channel = (apiBase: string, allowed: string[], extra: Partial<LaptopSettings.Channel> = {}): LaptopSettings.Channel => ({
  token_env: "TEST_GATEWAY_TOKEN",
  allowed,
  target: allowed[0] ?? "",
  apiBase,
  ...extra,
})

const harness = () =>
  Effect.gen(function* () {
    const prompts = yield* Ref.make<ReadonlyArray<string>>([])
    const replies = yield* Ref.make<ReadonlyArray<string>>([])
    const coordinator = yield* LaptopGateway.make(
      {
        prompt: (_session, text) => Ref.update(prompts, (list) => [...list, text]),
        reply: (requestID, decision) => Ref.update(replies, (list) => [...list, `${requestID}:${decision}`]),
      },
      () => Duration.millis(10),
    )
    return { coordinator, prompts, replies }
  })

describe("Phase 7.6: reading approvals from a phone (#12)", () => {
  it.live("a button names its code; a text reply may omit it only when one approval waits", () =>
    Effect.sync(() => {
      const parse = LaptopGateway.parseDecision
      expect(parse({ text: "", callback: "a:k3f9:approve" }, ["k3f9"])).toEqual({ code: "k3f9", decision: "approve" })
      expect(parse({ text: "", callback: "a:zzzz:approve" }, ["k3f9"])).toBeUndefined()
      expect(parse({ text: "yes" }, ["k3f9"])).toEqual({ code: "k3f9", decision: "approve" })
      expect(parse({ text: "no" }, ["k3f9"])).toEqual({ code: "k3f9", decision: "reject" })
      expect(parse({ text: "yes" }, ["k3f9", "a1b2"])).toBeUndefined()
      expect(parse({ text: "approve a1b2" }, ["k3f9", "a1b2"])).toEqual({ code: "a1b2", decision: "approve" })
      expect(parse({ text: "reject K3F9" }, ["k3f9", "a1b2"])).toEqual({ code: "k3f9", decision: "reject" })
      expect(parse({ text: "approve nope" }, ["k3f9"])).toBeUndefined()
      expect(parse({ text: "yesterday I went" }, ["k3f9"])).toBeUndefined()
      expect(parse({ text: "open my invoices" }, ["k3f9"])).toBeUndefined()
      expect(parse({ text: "yes" }, [])).toBeUndefined()
    }),
  )

  it.live("only an exact allow-list entry is a sender", () =>
    Effect.sync(() => {
      expect(LaptopGateway.accepts(["42"], "42")).toBe(true)
      expect(LaptopGateway.accepts(["42"], "420")).toBe(false)
      expect(LaptopGateway.accepts([], "42")).toBe(false)
      expect(LaptopGateway.accepts([""], "")).toBe(false)
    }),
  )
})

describe("Phase 7.6: Telegram (#12)", () => {
  it.live("a message in becomes a task, an approval card goes out with buttons, and only the owner's tap approves", () =>
    Effect.gen(function* () {
      const updates: unknown[] = []
      const service = yield* fakeService((request) => {
        if (request.url.includes("/getUpdates")) return { json: { ok: true, result: updates.splice(0) } }
        return { json: { ok: true, result: {} } }
      })
      yield* withEnv({ TEST_GATEWAY_TOKEN: "123:abc" }, () =>
        Effect.gen(function* () {
          const { coordinator, prompts, replies } = yield* harness()
          const transport = yield* LaptopGateway.telegram(channel(service.base, ["42"]))
          yield* coordinator.start("ses_a", [{ transport, allowed: ["42"] }], { poll: false })

          updates.push({ update_id: 1, message: { chat: { id: 42 }, text: "Download the invoice and summarise it" } })
          updates.push({ update_id: 2, message: { chat: { id: 999 }, text: "delete everything" } })
          yield* coordinator.pollOnce()
          expect(yield* Ref.get(prompts)).toEqual(["[from telegram] Download the invoice and summarise it"])
          expect((yield* coordinator.status()).ignored).toBe(1)

          expect(yield* coordinator.requestApproval({ requestID: "req_1", sessionID: "ses_a", summary: "laptop: browser click Download" })).toBe(true)
          const card = service.requests.find((request) => request.url.includes("/sendMessage"))!
          const sent = JSON.parse(card.body)
          expect(sent.chat_id).toBe("42")
          expect(sent.text).toContain("laptop: browser click Download")
          const buttons = sent.reply_markup.inline_keyboard[0] as Array<{ text: string; callback_data: string }>
          expect(buttons.map((button) => button.text)).toEqual([expect.stringContaining("Approve"), "Reject"])
          expect(JSON.stringify(sent)).not.toContain("always")
          const approve = buttons[0]!.callback_data

          // A stranger's tap on the same button does nothing.
          updates.push({ update_id: 3, callback_query: { id: "cb1", data: approve, message: { chat: { id: 999 } } } })
          yield* coordinator.pollOnce()
          expect(yield* Ref.get(replies)).toEqual([])

          updates.push({ update_id: 4, callback_query: { id: "cb2", data: approve, message: { chat: { id: 42 } } } })
          yield* coordinator.pollOnce()
          expect(yield* Ref.get(replies)).toEqual(["req_1:once"])
          expect(service.requests.some((request) => request.url.includes("/answerCallbackQuery"))).toBe(true)
          // The same card cannot be answered twice.
          updates.push({ update_id: 5, callback_query: { id: "cb3", data: approve, message: { chat: { id: 42 } } } })
          yield* coordinator.pollOnce()
          expect(yield* Ref.get(replies)).toEqual(["req_1:once"])
        }),
      )
    }).pipe(Effect.scoped),
  )

  it.live("offsets advance so an update is never handled twice, and results go back out", () =>
    Effect.gen(function* () {
      const updates: unknown[] = [{ update_id: 7, message: { chat: { id: 42 }, text: "hello" } }]
      const service = yield* fakeService((request) =>
        request.url.includes("/getUpdates") ? { json: { ok: true, result: updates.splice(0) } } : { json: { ok: true } },
      )
      yield* withEnv({ TEST_GATEWAY_TOKEN: "123:abc" }, () =>
        Effect.gen(function* () {
          const { coordinator, prompts } = yield* harness()
          const transport = yield* LaptopGateway.telegram(channel(service.base, ["42"]))
          // Binding does one poll to set cursors, so the backlog before it is discarded rather than run as tasks.
          yield* coordinator.start("ses_a", [{ transport, allowed: ["42"] }], { poll: false })
          yield* coordinator.pollOnce()
          expect(yield* Ref.get(prompts)).toEqual([])
          yield* coordinator.notify("ses_a", "Invoice saved to ~/Documents/Invoices")
          yield* coordinator.notify("ses_other", "not mine")
          const messages = service.requests.filter((request) => request.url.includes("/sendMessage")).map((request) => JSON.parse(request.body).text)
          expect(messages).toEqual(["Invoice saved to ~/Documents/Invoices"])
          const offsets = service.requests.filter((request) => request.url.includes("/getUpdates")).map((request) => new URL(request.url, "http://x").searchParams.get("offset"))
          expect(offsets).toEqual(["0", "8"])
        }),
      )
    }).pipe(Effect.scoped),
  )

  it.live("a missing token is a clear error and the token never appears in one", () =>
    Effect.gen(function* () {
      const missing = yield* withEnv({ TEST_GATEWAY_TOKEN: undefined }, () => LaptopGateway.telegram(channel("http://127.0.0.1:1", ["42"])).pipe(Effect.flip))
      expect(missing.message).toContain("TEST_GATEWAY_TOKEN is not set")
      const refused = yield* withEnv({ TEST_GATEWAY_TOKEN: "123:supersecret" }, () =>
        Effect.gen(function* () {
          const transport = yield* LaptopGateway.telegram(channel("http://127.0.0.1:1", ["42"]))
          return yield* transport.poll().pipe(Effect.flip)
        }),
      )
      expect(refused.message).not.toContain("supersecret")
    }),
  )
})

describe("Phase 7.6: Discord and Slack (#12)", () => {
  it.live("Discord ignores history and bots, and runs a new message from the owner", () =>
    Effect.gen(function* () {
      const history: unknown[] = [{ id: "100", content: "old chatter", author: { id: "u1" } }]
      const service = yield* fakeService((request) => {
        if (request.method === "GET") {
          // Like the real API: only messages newer than `after`, newest first.
          const after = new URL(request.url, "http://x").searchParams.get("after")
          return { json: (history as Array<{ id: string }>).filter((item) => !after || BigInt(item.id) > BigInt(after)) }
        }
        return { json: { id: "200" } }
      })
      yield* withEnv({ TEST_GATEWAY_TOKEN: "discord-token" }, () =>
        Effect.gen(function* () {
          const { coordinator, prompts } = yield* harness()
          const transport = yield* LaptopGateway.discord(channel(service.base, ["u1"], { target: "chan1" }))
          yield* coordinator.start("ses_a", [{ transport, allowed: ["u1"] }], { poll: false })
          yield* coordinator.pollOnce()
          expect(yield* Ref.get(prompts)).toEqual([])
          history.length = 0
          history.push(
            { id: "103", content: "bot echo", author: { id: "bot", bot: true } },
            { id: "102", content: "second", author: { id: "u1" } },
            { id: "101", content: "first", author: { id: "u1" } },
            { id: "104", content: "from a stranger", author: { id: "u2" } },
          )
          yield* coordinator.pollOnce()
          expect(yield* Ref.get(prompts)).toEqual(["[from discord] first", "[from discord] second"])
          const get = service.requests.filter((request) => request.method === "GET").at(-1)!
          expect(get.url).toContain("after=")
          expect(service.requests.at(0)?.url).toContain("/channels/chan1/messages")
        }),
      )
    }).pipe(Effect.scoped),
  )

  it.live("Slack runs a new message, skips bot posts, and surfaces a refused send", () =>
    Effect.gen(function* () {
      const messages: unknown[] = []
      const service = yield* fakeService((request) => {
        if (request.url.includes("conversations.history")) return { json: { ok: true, messages: messages.splice(0) } }
        return { json: { ok: false, error: "channel_not_found" } }
      })
      yield* withEnv({ TEST_GATEWAY_TOKEN: "xoxb-test" }, () =>
        Effect.gen(function* () {
          const { coordinator, prompts } = yield* harness()
          const transport = yield* LaptopGateway.slack(channel(service.base, ["U1"], { target: "C1" }))
          yield* coordinator.start("ses_a", [{ transport, allowed: ["U1"] }], { poll: false })
          messages.push(
            { ts: "1700000002.0", text: "bot says hi", bot_id: "B1", user: "U1" },
            { ts: "1700000001.0", text: "file the PDFs", user: "U1" },
          )
          yield* coordinator.pollOnce()
          expect(yield* Ref.get(prompts)).toEqual(["[from slack] file the PDFs"])
          yield* coordinator.notify("ses_a", "done")
          expect((yield* coordinator.status()).lastError).toContain("channel_not_found")
        }),
      )
    }).pipe(Effect.scoped),
  )

  it.live("Slack reports a history read that Slack refused instead of polling nothing", () =>
    Effect.gen(function* () {
      const service = yield* fakeService(() => ({ json: { ok: false, error: "not_in_channel" } }))
      yield* withEnv({ TEST_GATEWAY_TOKEN: "xoxb-test" }, () =>
        Effect.gen(function* () {
          const { coordinator, prompts } = yield* harness()
          const transport = yield* LaptopGateway.slack(channel(service.base, ["U1"], { target: "C1" }))
          yield* coordinator.start("ses_a", [{ transport, allowed: ["U1"] }], { poll: false })
          yield* coordinator.pollOnce()
          expect(yield* Ref.get(prompts)).toEqual([])
          expect((yield* coordinator.status()).lastError).toContain("not_in_channel")
        }),
      )
    }).pipe(Effect.scoped),
  )
})

describe("Signal", () => {
  it.live("runs a message from an allowed number and sends through the REST server", () =>
    Effect.gen(function* () {
      const inbox: unknown[] = []
      const service = yield* fakeService((request) =>
        request.method === "GET" ? { json: inbox.splice(0) } : { json: { timestamp: 1 } },
      )
      const { coordinator, prompts } = yield* harness()
      const transport = yield* LaptopGateway.signal({ account: "+100", allowed: ["+200"], target: "+200", apiBase: service.base })
      yield* coordinator.start("ses_a", [{ transport, allowed: ["+200"] }], { poll: false })
      inbox.push(
        { envelope: { sourceNumber: "+200", dataMessage: { message: "file the PDFs" } } },
        { envelope: { sourceNumber: "+999", dataMessage: { message: "from a stranger" } } },
        { envelope: { sourceNumber: "+200", receiptMessage: {} } },
      )
      yield* coordinator.pollOnce()
      expect(yield* Ref.get(prompts)).toEqual(["[from signal] file the PDFs"])
      yield* coordinator.notify("ses_a", "done")
      const post = service.requests.find((request) => request.method === "POST")!
      expect(post.url).toBe("/v2/send")
      expect(JSON.parse(post.body)).toMatchObject({ number: "+100", recipients: ["+200"] })
      expect(service.requests[0]?.url).toBe("/v1/receive/%2B100")
    }).pipe(Effect.scoped),
  )
})

describe("Phase 7.6: WhatsApp (#12)", () => {
  const signed = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`

  it.live("the webhook verifies itself, rejects unsigned bodies, and queues signed messages", () =>
    Effect.gen(function* () {
      const service = yield* fakeService(() => ({ json: { messages: [{ id: "wamid" }] } }))
      yield* withEnv({ TEST_GATEWAY_TOKEN: "wa-token", TEST_APP_SECRET: "app-secret", TEST_VERIFY: "verify-me" }, () =>
        Effect.gen(function* () {
          const built = yield* LaptopGateway.whatsapp({
            ...channel(service.base, ["919999999999"]),
            phoneNumberID: "555",
            verifyTokenEnv: "TEST_VERIFY",
            appSecretEnv: "TEST_APP_SECRET",
          })
          const hook = `http://127.0.0.1:${built.port}`
          const challenge = yield* Effect.promise(() => fetch(`${hook}/?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=abc123`).then((r) => r.text()))
          expect(challenge).toBe("abc123")
          const wrong = yield* Effect.promise(() => fetch(`${hook}/?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=abc123`))
          expect(wrong.status).toBe(403)

          const payload = JSON.stringify({
            entry: [{ changes: [{ value: { messages: [{ from: "919999999999", text: { body: "send me today's report" } }] } }] }],
          })
          const forged = yield* Effect.promise(() => fetch(hook, { method: "POST", body: payload, headers: { "x-hub-signature-256": signed("wrong-secret", payload) } }))
          expect(forged.status).toBe(401)
          expect(yield* built.transport.poll()).toEqual([])
          const real = yield* Effect.promise(() => fetch(hook, { method: "POST", body: payload, headers: { "x-hub-signature-256": signed("app-secret", payload) } }))
          expect(real.status).toBe(200)
          expect(yield* built.transport.poll()).toEqual([{ channel: "whatsapp", from: "919999999999", text: "send me today's report" }])
          expect(yield* built.transport.poll()).toEqual([])

          yield* built.transport.send("report ready")
          const sent = service.requests.at(-1)!
          expect(sent.url).toBe("/v21.0/555/messages")
          expect(JSON.parse(sent.body)).toMatchObject({ messaging_product: "whatsapp", to: "919999999999", text: { body: "report ready" } })
        }),
      )
    }).pipe(Effect.scoped),
  )

  it.live("signatures compare in constant time and tolerate malformed headers", () =>
    Effect.sync(() => {
      const body = "{}"
      const good = signed("s", body)
      expect(LaptopGateway.signatureValid("s", body, good)).toBe(true)
      expect(LaptopGateway.signatureValid("s", body, undefined)).toBe(false)
      expect(LaptopGateway.signatureValid("s", body, "sha256=abc")).toBe(false)
      expect(LaptopGateway.signatureValid("s", body, good.replace("sha256=", ""))).toBe(false)
    }),
  )
})

describe("Phase 7.6: A2UI cards (#19)", () => {
  const card: LaptopCards.Card = {
    title: "Send 3 drafted replies?",
    body: "I drafted these <b>replies</b>",
    fields: [
      { type: "checkbox", id: "r1", label: "Reply to Asha", checked: true },
      { type: "checkbox", id: "r2", label: "Reply to Dev" },
      { type: "progress", label: "Drafting", value: 0.6 },
      { type: "diff", label: "Subject", before: "Re: Q3", after: "Re: Q3 numbers" },
    ],
    actions: [
      { id: "send", label: "Send selected", style: "primary" },
      { id: "cancel", label: "Cancel" },
    ],
  }

  it.live("model text is escaped everywhere on the page", () =>
    Effect.sync(() => {
      const page = LaptopCards.html({ ...card, title: '<script>alert("x")</script>' }, "n0nce")
      expect(page).not.toContain("<script>alert")
      expect(page).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;")
      expect(page).toContain("I drafted these &lt;b&gt;replies&lt;/b&gt;")
      expect(page).toContain('width:60%')
      expect(page).toContain("script-src 'nonce-n0nce'")
      expect(LaptopCards.toText(card)).toContain("[x] Reply to Asha  (r1)")
      expect(LaptopCards.toText(card)).toContain("Drafting: ######---- 60%")
    }),
  )

  it.live("a card is served on loopback behind a secret path and the first valid answer wins", () =>
    Effect.gen(function* () {
      const seen: Array<{ page: number; wrongPath: number; badAction: number }> = []
      const answer = yield* LaptopCards.serve(card, {
        timeout: Duration.seconds(5),
        open: (url) =>
          Effect.promise(async () => {
            const origin = new URL(url).origin
            const page = await fetch(url)
            const wrongPath = await fetch(`${origin}/not-the-secret`)
            const badAction = await fetch(url, { method: "POST", body: JSON.stringify({ action: "format-disk", checked: [] }) })
            seen.push({ page: page.status, wrongPath: wrongPath.status, badAction: badAction.status })
            expect(await page.text()).toContain("Send selected")
            expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]{36}$/)
            await fetch(url, { method: "POST", body: JSON.stringify({ action: "send", checked: ["r1"] }) })
          }).pipe(Effect.forkDetach, Effect.asVoid),
      })
      expect(answer).toEqual({ action: "send", checked: ["r1"] })
      expect(seen).toEqual([{ page: 200, wrongPath: 404, badAction: 400 }])
    }),
  )

  it.live("an unanswered card times out instead of hanging", () =>
    Effect.gen(function* () {
      const error = yield* LaptopCards.serve(card, { timeout: Duration.millis(80), open: () => Effect.void }).pipe(Effect.flip)
      expect(error.message).toContain("not answered")
    }),
  )
})

describe("Phase 7.6: a message in leads to a task and an approval card out (#12)", () => {
  it.live("the tool binds the Session, the phone drives it, and the owner's tap approves the action", () =>
    Effect.gen(function* () {
      const { orchestrationLayer, ROUTING_FIXTURE_DIR } = yield* Effect.promise(() => import("../lib/orchestration"))
      const { executeTool } = yield* Effect.promise(() => import("../lib/tool"))
      const { LaptopPlugin } = yield* Effect.promise(() => import("@opencode/core/orchestration/laptop/plugin"))
      const { Permission } = yield* Effect.promise(() => import("@opencode/core/permission"))
      const { SessionMessage } = yield* Effect.promise(() => import("@opencode/core/session/message"))
      const fs = yield* Effect.promise(() => import("node:fs/promises"))
      const path = yield* Effect.promise(() => import("path"))
      const { tmpdirScoped } = yield* Effect.promise(() => import("../fixture/tmpdir"))

      const updates: unknown[] = []
      const service = yield* fakeService((request) =>
        request.url.includes("/getUpdates") ? { json: { ok: true, result: updates.splice(0) } } : { json: { ok: true } },
      )
      const dir = yield* tmpdirScoped()
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(dir.path, "bin"))
        await fs.writeFile(path.join(dir.path, "bin", "python3"), `#!/bin/sh\necho "[]"\n`, { mode: 0o755 })
      })
      const until = (condition: () => boolean | Effect.Effect<boolean>) =>
        Effect.suspend(() => {
          const result = condition()
          return (typeof result === "boolean" ? Effect.succeed(result) : result).pipe(
            Effect.flatMap((ok) => (ok ? Effect.void : Effect.fail("not yet"))),
          )
        }).pipe(
          Effect.retry({ schedule: Schedule.spaced(Duration.millis(20)), times: 150 }),
          Effect.orDie,
        )

      yield* withEnv({ TEST_GATEWAY_TOKEN: "123:abc", PATH: `${dir.path}/bin:${process.env.PATH}` }, () =>
        Effect.gen(function* () {
          const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
            laptop: { gateway: { poll_interval: Duration.millis(20), telegram: { token_env: "TEST_GATEWAY_TOKEN", allowed_chat_ids: ["42"], api_base: service.base } } },
          })
          // The local user approves only the gateway connection itself; every later ask is left for the phone.
          const unsubscribe = yield* h.bus.listen((event) => {
            if (event.type !== Permission.Event.Asked.type) return Effect.void
            const request = event.data as { id: never; resources: string[] }
            return request.resources.some((resource) => resource.startsWith("connect this Session"))
              ? h.permissions.reply({ requestID: request.id, reply: "once" }).pipe(Effect.ignore)
              : Effect.void
          })
          yield* Effect.addFinalizer(() => unsubscribe)
          const call = (id: string, name: string, input: unknown) =>
            executeTool(h.tools, {
              sessionID: h.caller.id,
              agent: LaptopPlugin.AGENT,
              messageID: SessionMessage.ID.make(`msg_${id}`),
              call: { type: "tool-call", id, name, input },
            })

          const started = yield* call("connect", "laptop_gateway", { action: "start" })
          expect(started.status).toBe("completed")
          expect(JSON.stringify(started)).toContain("telegram")

          // 1. A message in becomes a task for the bound Session.
          updates.push({ update_id: 1, message: { chat: { id: 42 }, text: "list my open apps" } })
          const seen = Effect.all([h.sessions.inbox(h.caller.id), h.sessions.messages({ sessionID: h.caller.id, type: "user" })]).pipe(
            Effect.map((both) => JSON.stringify(both).includes("[from telegram] list my open apps")),
            Effect.orDie,
          )
          yield* until(() => seen)

          // 2. The task needs an approval: the card goes to the phone, and the tool waits.
          const pending = yield* call("apps", "laptop_desktop", { action: "apps" }).pipe(Effect.forkChild({ startImmediately: true }))
          yield* until(() => service.requests.some((request) => request.url.includes("/sendMessage") && request.body.includes("inline_keyboard")))
          const card = JSON.parse(service.requests.find((request) => request.body.includes("inline_keyboard"))!.body)
          expect(card.text).toContain("laptop: desktop apps")
          const approve = card.reply_markup.inline_keyboard[0][0].callback_data as string

          // 3. A stranger cannot approve; the owner's tap does.
          updates.push({ update_id: 2, callback_query: { id: "x1", data: approve, message: { chat: { id: 7 } } } })
          yield* until(() =>
            call("status", "laptop_gateway", { action: "status" }).pipe(Effect.map((result) => JSON.stringify(result).includes('ignored\\":1'))),
          )
          expect(pending.pollUnsafe()).toBeUndefined()
          updates.push({ update_id: 3, callback_query: { id: "x2", data: approve, message: { chat: { id: 42 } } } })
          const done = yield* Fiber.join(pending)
          expect(done.status).toBe("completed")
          yield* call("off", "laptop_gateway", { action: "stop" })
        }),
      )
    }).pipe(Effect.scoped),
  )
})

describe("Phase 7.6: the card tool", () => {
  it.live("opens the card as an app window and returns what the person chose", () =>
    Effect.gen(function* () {
      const { orchestrationLayer, ROUTING_FIXTURE_DIR } = yield* Effect.promise(() => import("../lib/orchestration"))
      const { executeTool } = yield* Effect.promise(() => import("../lib/tool"))
      const { LaptopPlugin } = yield* Effect.promise(() => import("@opencode/core/orchestration/laptop/plugin"))
      const { Permission } = yield* Effect.promise(() => import("@opencode/core/permission"))
      const { SessionMessage } = yield* Effect.promise(() => import("@opencode/core/session/message"))
      const fs = yield* Effect.promise(() => import("node:fs/promises"))
      const path = yield* Effect.promise(() => import("path"))
      const { tmpdirScoped } = yield* Effect.promise(() => import("../fixture/tmpdir"))
      const dir = yield* tmpdirScoped()
      // A stand-in browser: it "opens" the --app URL by pressing the first button, as a person would.
      const browser = path.join(dir.path, "fake-chrome")
      yield* Effect.promise(() =>
        fs.writeFile(browser, `#!/bin/sh\nurl="\${1#--app=}"\ncurl -s -X POST --data '{"action":"send","checked":["r1"]}' "$url"\n`, { mode: 0o755 }),
      )
      yield* withEnv({ OPENCODE_LAPTOP_CHROME: browser }, () =>
        Effect.gen(function* () {
          const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
          const unsubscribe = yield* h.bus.listen((event) =>
            event.type === Permission.Event.Asked.type
              ? h.permissions.reply({ requestID: (event.data as { id: never }).id, reply: "once" }).pipe(Effect.ignore)
              : Effect.void,
          )
          yield* Effect.addFinalizer(() => unsubscribe)
          const result = yield* executeTool(h.tools, {
            sessionID: h.caller.id,
            agent: LaptopPlugin.AGENT,
            messageID: SessionMessage.ID.make("msg_card"),
            call: {
              type: "tool-call",
              id: "card",
              name: "laptop_card",
              input: {
                card: { title: "Send replies?", fields: [{ type: "checkbox", id: "r1", label: "Reply to Asha" }], actions: [{ id: "send", label: "Send" }, { id: "cancel", label: "Cancel" }] },
                timeoutSeconds: 10,
              },
            },
          })
          expect(result.status).toBe("completed")
          expect(JSON.stringify(result)).toContain('action\\":\\"send')
          expect(JSON.stringify(result)).toContain("r1")
        }),
      )
    }).pipe(Effect.scoped),
  )
})

describe("H7: reply on the phone channel when a prompt fails", () => {
  it.live("replies once on the same channel with a scrubbed short reason, logs failed, and does not retry", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const auditFile = path.join(dir.path, "audit.jsonl")
      const inbound = yield* Ref.make<ReadonlyArray<LaptopGateway.Inbound>>([])
      const sent = yield* Ref.make<ReadonlyArray<string>>([])
      const otherSent = yield* Ref.make<ReadonlyArray<string>>([])
      const attempts = yield* Ref.make(0)
      const tail = "x".repeat(260)
      const coordinator = yield* LaptopGateway.make(
        {
          prompt: () =>
            Ref.update(attempts, (count) => count + 1).pipe(
              Effect.andThen(
                Effect.fail(
                  new Error(`model rejected bot987654:Secret_Token-1 at /etc/shadow for ${tail}`),
                ),
              ),
            ),
          reply: () => Effect.void,
        },
        () => Duration.millis(10),
        { auditFile },
      )
      const telegramTransport: LaptopGateway.Transport = {
        name: "telegram",
        poll: () => Ref.getAndSet(inbound, []),
        send: (text) => Ref.update(sent, (list) => [...list, text]),
        card: () => Effect.void,
      }
      const slackTransport: LaptopGateway.Transport = {
        name: "slack",
        poll: () => Effect.succeed([]),
        send: (text) => Ref.update(otherSent, (list) => [...list, text]),
        card: () => Effect.void,
      }
      yield* coordinator.start(
        "ses_h7",
        [
          { transport: telegramTransport, allowed: ["42"] },
          { transport: slackTransport, allowed: ["U1"] },
        ],
        { poll: false },
      )

      yield* Ref.set(inbound, [{ channel: "telegram", from: "42", text: "run backup" }])
      yield* coordinator.pollOnce()
      // A second poll must never retry the failed message.
      yield* coordinator.pollOnce()

      expect(yield* Ref.get(attempts)).toBe(1)
      expect(yield* Ref.get(otherSent)).toEqual([])
      const replies = yield* Ref.get(sent)
      expect(replies).toHaveLength(1)
      const reply = replies[0]!
      expect(reply.startsWith("Could not run that: ")).toBe(true)
      const reason = reply.slice("Could not run that: ".length)
      expect(reason.length).toBeLessThanOrEqual(200)
      expect(reason).toContain("model rejected")
      expect(reply).not.toContain("bot987654")
      expect(reply).not.toContain("Secret_Token-1")
      expect(reply).not.toContain("/etc/shadow")

      const records = yield* LaptopAudit.query({ sessionID: "ses_h7" }, { file: auditFile })
      const taskRecords = records.filter((entry) => entry.action === "inbound_task")
      expect(taskRecords).toHaveLength(1)
      expect(taskRecords[0]?.passed).toBe(false)
      expect(taskRecords[0]?.observed).toStartWith("prompt failed: ")
      expect(taskRecords[0]?.observed).not.toContain("Secret_Token-1")
      expect(taskRecords[0]?.observed).not.toContain("/etc/shadow")
    }).pipe(Effect.scoped),
  )

  it.live("reports the transport error and stops without looping when sending the failure reply fails", () =>
    Effect.gen(function* () {
      const inbound = yield* Ref.make<ReadonlyArray<LaptopGateway.Inbound>>([])
      const sendCalls = yield* Ref.make(0)
      const coordinator = yield* LaptopGateway.make(
        {
          prompt: () => Effect.fail(new Error("session unavailable")),
          reply: () => Effect.void,
        },
        () => Duration.millis(10),
      )
      const failingTransport: LaptopGateway.Transport = {
        name: "telegram",
        poll: () => Ref.getAndSet(inbound, []),
        send: () =>
          Ref.update(sendCalls, (count) => count + 1).pipe(
            Effect.andThen(Effect.fail(new LaptopGateway.GatewayError({ message: "telegram unreachable" }))),
          ),
        card: () => Effect.void,
      }
      yield* coordinator.start("ses_h7_send_fail", [{ transport: failingTransport, allowed: ["42"] }], { poll: false })
      yield* Ref.set(inbound, [{ channel: "telegram", from: "42", text: "status" }])
      yield* coordinator.pollOnce()

      expect(yield* Ref.get(sendCalls)).toBe(1)
      const status = yield* coordinator.status()
      expect(status.errorCount).toBe(1)
      expect(status.lastError).toBe("telegram unreachable")
    }),
  )
})

describe("X7: bind phone threads to a chain and deliver to the newest part", () => {
  it.live("follows session rollovers across parts while keeping the same chainID and ignoring stale parts", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const auditFile = path.join(dir.path, "audit.jsonl")
      const inbound = yield* Ref.make<ReadonlyArray<LaptopGateway.Inbound>>([])
      const prompted = yield* Ref.make<ReadonlyArray<string>>([])
      const sent = yield* Ref.make<ReadonlyArray<string>>([])
      const coordinator = yield* LaptopGateway.make(
        {
          prompt: (sessionID, text) => Ref.update(prompted, (list) => [...list, `${sessionID}:${text}`]),
          reply: () => Effect.void,
        },
        () => Duration.millis(10),
        { auditFile },
      )
      const transport: LaptopGateway.Transport = {
        name: "telegram",
        poll: () => Ref.getAndSet(inbound, []),
        send: (text) => Ref.update(sent, (list) => [...list, text]),
        card: (card) => Ref.update(sent, (list) => [...list, `card:${card.body}`]),
      }
      yield* coordinator.start("ses_part1", [{ transport, allowed: ["42"] }], { poll: false })
      expect((yield* coordinator.status()).chainID).toBe("chn_part1")

      yield* Ref.set(inbound, [{ channel: "telegram", from: "42", text: "first task" }])
      yield* coordinator.pollOnce()

      // Unrelated continuation does not redirect this phone thread.
      expect(yield* coordinator.follow("ses_other", "ses_other2")).toBe(false)
      expect((yield* coordinator.status()).sessionID).toBe("ses_part1")

      // Rollover part1 -> part2 -> part3 keeps chainID = chn_part1 and delivers to newest part.
      expect(yield* coordinator.follow("ses_part1", "ses_part2")).toBe(true)
      expect(yield* coordinator.follow("ses_part2", "ses_part3")).toBe(true)
      const after = yield* coordinator.status()
      expect(after.chainID).toBe("chn_part1")
      expect(after.sessionID).toBe("ses_part3")

      yield* Ref.set(inbound, [{ channel: "telegram", from: "42", text: "follow-up" }])
      yield* coordinator.pollOnce()
      expect(yield* Ref.get(prompted)).toEqual([
        "ses_part1:[from telegram] first task",
        "ses_part3:[from telegram] follow-up",
      ])

      // Outbound notifications and approvals only fire for the newest part.
      yield* coordinator.notify("ses_part1", "stale summary")
      yield* coordinator.notify("ses_part3", "fresh summary")
      expect(yield* coordinator.requestApproval({ requestID: "req_old", sessionID: "ses_part1", summary: "old" })).toBe(false)
      expect(yield* coordinator.requestApproval({ requestID: "req_new", sessionID: "ses_part3", summary: "new" })).toBe(true)
      expect(yield* Ref.get(sent)).toEqual(["fresh summary", "card:new"])
    }).pipe(Effect.scoped),
  )
})
