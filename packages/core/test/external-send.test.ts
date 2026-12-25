import { expect, test } from "bun:test"
import { Effect } from "effect"
import { ExternalSend } from "@opencode/core/external-send"

const payload = { channel: "#ops", text: "deploy done" }

test("asks with the hash, sends with a key derived from it, and confirms the receipt", async () => {
  const log: string[] = []
  const result = await Effect.runPromise(
    ExternalSend.run({
      payload,
      ask: (shown) => Effect.sync(() => void log.push(`ask ${shown.hash.slice(0, 8)}`)),
      send: (key) => Effect.sync(() => (log.push(`send ${key}`), "msg_1")),
      receipt: () => Effect.succeed(ExternalSend.hash({ text: "deploy done", channel: "#ops" })),
    }),
  )
  expect(result.remoteID).toBe("msg_1")
  expect(log).toEqual([`ask ${result.hash.slice(0, 8)}`, `send send_${result.hash.slice(0, 32)}`])
})

test("refuses when the payload changed after approval", async () => {
  let live = payload
  const error = await Effect.runPromise(
    Effect.flip(
      ExternalSend.run(
        {
          payload,
          ask: () => Effect.sync(() => void (live = { ...payload, text: "something else" })),
          send: () => Effect.succeed("never"),
          receipt: () => Effect.succeed(""),
        },
        () => live,
      ),
    ),
  )
  expect(error).toBeInstanceOf(ExternalSend.PayloadChanged)
})

test("reports a receipt that holds different content, and does not send when the ask is refused", async () => {
  const mismatch = await Effect.runPromise(
    Effect.flip(ExternalSend.run({ payload, ask: () => Effect.void, send: () => Effect.succeed("m"), receipt: () => Effect.succeed("deadbeef") })),
  )
  expect(mismatch).toBeInstanceOf(ExternalSend.ReceiptMismatch)
  let sent = false
  const refused = await Effect.runPromise(
    Effect.flip(
      ExternalSend.run({
        payload,
        ask: () => Effect.fail("denied" as const),
        send: () => Effect.sync(() => ((sent = true), "m")),
        receipt: () => Effect.succeed(""),
      }),
    ),
  )
  expect(refused).toBe("denied")
  expect(sent).toBe(false)
})

test("promise runs the same flow for a script and rejects with the original message", async () => {
  const sent: string[] = []
  const ok = await ExternalSend.promise({
    payload: { a: 1 },
    ask: async () => {},
    send: async (key) => (sent.push(key), "r1"),
    receipt: async () => ExternalSend.hash({ a: 1 }),
  })
  expect(ok.remoteID).toBe("r1")
  expect(sent[0]).toStartWith("send_")
  await expect(
    ExternalSend.promise({ payload: { a: 1 }, ask: async () => { throw new Error("Not sent: declined") }, send: async () => "x", receipt: async () => "" }),
  ).rejects.toThrow("Not sent: declined")
})
