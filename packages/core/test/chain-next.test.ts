import { describe, expect, test } from "bun:test"
import { ChainNext } from "@opencode/core/chain/next"
import { SessionID } from "@opencode/schema/session-id"

describe("X12: the next part's id is derived", () => {
  test("the same session and part give the same id; another session or part does not", () => {
    const from = SessionID.make("ses_a")
    expect(ChainNext.sessionID(from, 2)).toBe(ChainNext.sessionID(from, 2))
    expect(ChainNext.sessionID(from, 2)).not.toBe(ChainNext.sessionID(from, 3))
    expect(ChainNext.sessionID(from, 2)).not.toBe(ChainNext.sessionID(SessionID.make("ses_b"), 2))
    expect(ChainNext.sessionID(from, 2)).toMatch(/^ses_[0-9a-f]{24}_p2$/)
    expect(ChainNext.handoffID(ChainNext.sessionID(from, 2))).toBe(ChainNext.handoffID(ChainNext.sessionID(from, 2)))
    expect(ChainNext.handoffID(ChainNext.sessionID(from, 2))).toStartWith("msg_")
  })
})
