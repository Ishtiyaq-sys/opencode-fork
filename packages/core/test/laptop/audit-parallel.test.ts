import { expect, test } from "bun:test"
import path from "node:path"
import { LaptopAudit } from "@opencode/core/orchestration/laptop/audit"
import { Effect } from "effect"
import { tmpdir } from "../fixture/tmpdir"

const step = (stepID: string) => ({ at: "2026-12-25T00:00:00.000Z", sessionID: "ses_a", taskID: "task", stepID, tool: "laptop_input", passed: true, durationMs: 1 })

test("actions at the same moment make one unbroken log, and a missing entry still shows", async () => {
  await using tmp = await tmpdir()
  const file = path.join(tmp.path, "audit.jsonl")
  await Promise.all(Array.from({ length: 12 }, (_, i) => Effect.runPromise(LaptopAudit.append(step(`s${i}`), { file }))))
  expect(await Effect.runPromise(LaptopAudit.verifyChain(file))).toEqual({ ok: true, checkedEntries: 12 })
  const lines = (await Bun.file(file).text()).trim().split("\n")
  await Bun.write(file, lines.toSpliced(5, 1).join("\n"))
  expect(await Effect.runPromise(LaptopAudit.verifyChain(file))).toMatchObject({ ok: false, brokenAtIndex: 5 })
})

test("two entries an older version wrote after the same one are told from a changed log", async () => {
  await using tmp = await tmpdir()
  const file = path.join(tmp.path, "audit.jsonl")
  const link = (stepID: string, seq: number, prevHash: string) => {
    const record = { ...step(stepID), seq, prevHash }
    return { ...record, hash: LaptopAudit.computeHash(record) }
  }
  const first = link("a", 1, LaptopAudit.GENESIS_HASH)
  const twins = [link("b", 2, first.hash), link("c", 2, first.hash)]
  const rows = [first, ...twins, link("d", 3, twins[1]!.hash)]
  await Bun.write(file, rows.map((row) => JSON.stringify(row)).join("\n"))
  expect(await Effect.runPromise(LaptopAudit.verifyChain(file))).toEqual({ ok: true, checkedEntries: 4, sideBySide: 1 })
  await Bun.write(file, rows.map((row, index) => JSON.stringify(index === 2 ? { ...row, passed: false } : row)).join("\n"))
  expect((await Effect.runPromise(LaptopAudit.verifyChain(file))).ok).toBe(false)
})
