import { expect } from "bun:test"
import { Message } from "@opencode/ai/effect"
import { Effect, Layer } from "effect"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "./lib/orchestration"

const it = testEffect(Layer.empty)

it.live("the board's rules come with work on documents, not with a file name in a listing", () =>
  Effect.gen(function* () {
    const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { flags: { executive_kernel: true } })
    const guided = (messages: ReadonlyArray<Message>) =>
      h.hooks
        .trigger("session", "context", { sessionID: h.caller.id, agent: "build", model: h.caller.model!, system: [], messages: [...messages], options: {}, tools: { execute: { description: "", input: {} } } } as never)
        .pipe(Effect.map((event) => JSON.stringify((event as { messages: unknown }).messages).includes("Shared Blackboard & Artifact Handles")))
    const listing = [Message.user("which of these is my website"), Message.assistant([{ type: "tool-call", id: "c", name: "execute", input: { code: "ls" } }]), Message.tool({ id: "c", name: "execute", result: "report.pdf budget.xlsx site" })]
    expect(yield* guided(listing)).toBe(false)
    expect(yield* guided([Message.user("open the folder with the pdf invoice")])).toBe(false)
    expect(yield* guided([Message.user("make a pdf report from sales.csv")])).toBe(true)
  }),
)
