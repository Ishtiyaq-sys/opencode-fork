import { describe, expect, test } from "bun:test"
import { Message, SystemPart } from "@opencode/ai/effect"
import { PromptAssembler } from "@opencode/core/session/prompt-assembler"

const texts = (event: { system: Array<SystemPart> }) => event.system.map((part) => part.text)

describe("where plugin text lands in a request", () => {
  test("a part sits by its slot, whichever hook added it first", () => {
    const event = { system: [SystemPart.make("base")] }
    PromptAssembler.system(event, "digest", "digest")
    PromptAssembler.system(event, "kernel", "kernel")
    PromptAssembler.system(event, "skill-protocol", "protocol")
    PromptAssembler.system(event, "dispatch", "dispatch")
    PromptAssembler.system(event, "memory", "memory")
    PromptAssembler.system(event, "skill-restore", "restore")
    expect(texts(event)).toEqual(["base", "kernel", "dispatch", "memory", "protocol", "restore", "digest"])
  })

  test("a slot is remembered when the array is replaced, and a part with nothing later to precede goes last", () => {
    const event = { system: [SystemPart.make("base")] }
    PromptAssembler.system(event, "skill-restore", "first")
    event.system = [...event.system, SystemPart.make("someone else's")]
    PromptAssembler.system(event, "skill-restore", "second")
    PromptAssembler.system(event, "kernel", "kernel")
    expect(texts(event)).toEqual(["base", "kernel", "first", "someone else's", "second"])
  })

  test("a per-request message goes just before the user's last message and stays there while the turn goes on", () => {
    const user = (text: string) => Message.user(text)
    const first = { messages: [Message.user("earlier"), user("now")] }
    PromptAssembler.turn(first, "hint")
    expect(first.messages.map((message) => JSON.stringify(message))).toEqual([JSON.stringify(Message.user("earlier")), JSON.stringify(Message.user("hint")), JSON.stringify(user("now"))])
    const mid = { messages: [Message.user("now"), Message.assistant("working")] }
    PromptAssembler.turn(mid, "hint")
    expect(mid.messages).toEqual([Message.user("hint"), Message.user("now"), Message.assistant("working")])
  })
})

describe("what the person asked", () => {
  const user = (text: string, metadata?: Record<string, unknown>) => ({ ...Message.user(text), ...(metadata ? { metadata } : {}) })
  const notice = user("cx/gpt has used up its quota, so this conversation continues on cc/haiku.", { [PromptAssembler.NOT_ASKED]: true })

  test("a harness notice or added text after the request is not the request", () => {
    const event = { messages: [user("first"), user("why is the sky blue"), Message.assistant("..."), notice] }
    PromptAssembler.turn(event, "a hint")
    expect(event.messages[PromptAssembler.askedIndex(event.messages)]).toBe(event.messages[1]!)
  })

  test("without a request of theirs the last user message stands in", () => {
    expect(PromptAssembler.askedIndex([user("a", { [PromptAssembler.NOT_ASKED]: true }), notice])).toBe(1)
    expect(PromptAssembler.askedIndex([])).toBe(-1)
  })
})
