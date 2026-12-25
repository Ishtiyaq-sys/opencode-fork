import { describe, expect, test } from "bun:test"
import { withOriginalRequest } from "@opencode/core/session/compaction"
import type { SessionMessage } from "@opencode/core/session/message"

const user = (text: string) => ({ type: "user", text }) as unknown as SessionMessage.Info
const compaction = (summary: string) => ({ type: "compaction", status: "completed", summary }) as unknown as SessionMessage.CompactionCompleted

describe("withOriginalRequest", () => {
  test("appends the first user message exactly as typed", () => {
    const text = withOriginalRequest("## Objective\n- do it", [user("Build X,\n  exactly this"), user("later")])
    expect(text).toBe("## Objective\n- do it\n\n## Original request (verbatim)\nBuild X,\n  exactly this")
  })

  test("carries the earlier section through a later compaction instead of the new first message", () => {
    const first = withOriginalRequest("## Objective\n- a", [user("original ask")])
    const second = withOriginalRequest("## Objective\n- b", [compaction(first), user("follow-up")], compaction(first))
    expect(second.match(/Original request/g)).toHaveLength(1)
    expect(second).toContain("original ask")
    expect(second).not.toContain("follow-up")
  })

  test("replaces a section the model wrote itself", () => {
    const text = withOriginalRequest("## Objective\n- a\n\n## Original request (verbatim)\nparaphrase\n\n## Next Move\n1. go", [user("real")])
    expect(text).not.toContain("paraphrase")
    expect(text).toContain("## Next Move")
    expect(text.endsWith("## Original request (verbatim)\nreal")).toBe(true)
  })

  test("leaves the summary alone without a user message", () => {
    expect(withOriginalRequest("## Objective\n- a", [])).toBe("## Objective\n- a")
  })
})

describe("keepTokens (CH-30)", () => {
  const limit = (context: number, input = 0) => ({ context, input, output: 8_000 })
  test("is the configured count unless a share is set, then a share of the window within 4k and 60k", async () => {
    const { keepTokens } = await import("@opencode/core/session/compaction")
    expect(keepTokens({ keep: 15_000 }, limit(1_000_000))).toBe(15_000)
    expect(keepTokens({ keep: 15_000, keepShare: 0.075 }, limit(200_000))).toBe(15_000)
    expect(keepTokens({ keep: 15_000, keepShare: 0.075 }, limit(1_000_000))).toBe(60_000)
    expect(keepTokens({ keep: 15_000, keepShare: 0.075 }, limit(32_000))).toBe(4_000)
    expect(keepTokens({ keep: 15_000, keepShare: 0.075 }, limit(1_000_000, 100_000))).toBe(7_500)
    // An unknown window falls back to the configured count.
    expect(keepTokens({ keep: 15_000, keepShare: 0.075 }, limit(0))).toBe(15_000)
  })
})
