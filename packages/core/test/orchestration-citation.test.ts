import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "path"
import { OrchestrationCitation } from "@opencode/core/orchestration/citation"
import { Effect } from "effect"

describe("OrchestrationCitation (CH-21)", () => {
  test("finds path:line and path:start-end citations and ignores URLs and times", () => {
    expect(OrchestrationCitation.cites("see src/a.ts:12 and lib/b.test.ts:3-9; https://x.dev:8080 at 10:30")).toEqual([
      { file: "src/a.ts", line: 12 },
      { file: "lib/b.test.ts", line: 9 },
    ])
  })

  test("a finding whose citation does not exist stops failing the node; uncited and real ones still do", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "citation-"))
    await Bun.write(path.join(dir, "src", "real.ts"), "a\nb\nc\n")
    const verdict = await Effect.runPromise(
      OrchestrationCitation.apply(
        {
          pass: false,
          findings: ["bad import at src/real.ts:2", "broken at src/ghost.ts:4", "line far past the end src/real.ts:99", "tests are missing"],
        },
        dir,
      ),
    )
    expect(verdict.pass).toBe(false)
    expect(verdict.findings.slice(0, 2)).toEqual(["bad import at src/real.ts:2", "tests are missing"])
    expect(verdict.findings.slice(2)).toEqual([
      "(advisory: src/ghost.ts:4 does not exist) broken at src/ghost.ts:4",
      "(advisory: src/real.ts:99 does not exist) line far past the end src/real.ts:99",
    ])
    const onlyBroken = await Effect.runPromise(OrchestrationCitation.apply({ pass: false, findings: ["x at src/ghost.ts:1"] }, dir))
    expect(onlyBroken.pass).toBe(true)
    expect((await Effect.runPromise(OrchestrationCitation.apply({ pass: true, findings: [] }, dir))).pass).toBe(true)
    await fs.rm(dir, { recursive: true, force: true })
  })
})
