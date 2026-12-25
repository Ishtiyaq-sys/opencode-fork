import { describe, expect, test } from "bun:test"
import path from "path"
import { Effect, Exit } from "effect"
import { Orchestration } from "@opencode/schema/orchestration"
import { OrchestrationTasks } from "@opencode/core/orchestration/tasks"
import { ROUTING_FIXTURE_DIR } from "./lib/orchestration"

const tasksFixturePath = path.join(ROUTING_FIXTURE_DIR, "MAP_occupation_task_dwa.tsv")

describe("OrchestrationTasks", () => {
  test("parses valid task maps, deduplicates by (soc, task_id), and preserves DWA file order", async () => {
    const sample = [
      "onet_soc\ttask_id\tdwa_id\ttask",
      "47-2152.00\t10\t4.A.1.a.1.I01.D02\tInspect plumbing pipe joints.",
      "47-2152.00\t10\t4.A.1.a.1.I01.D01\tInspect plumbing pipe joints.",
      "47-2152.00\t10\t4.A.1.a.1.I01.D02\tDuplicate row ignored text.",
      "47-2152.00\t2\t4.A.1.a.1.I01.D03\tCut and thread steel pipes.",
      "",
    ].join("\n")

    const index = await Effect.runPromise(OrchestrationTasks.parse(sample))
    expect(index.occupations).toBe(1)
    expect(index.tasks).toBe(2)
    expect(index.dwas).toBe(3)

    const plumbingTasks = index.forOccupation(Orchestration.NodeID.make("47-2152.00"))
    expect(plumbingTasks).toEqual([
      {
        taskID: "10",
        text: "Inspect plumbing pipe joints.",
        dwaIDs: [Orchestration.NodeID.make("4.A.1.a.1.I01.D02"), Orchestration.NodeID.make("4.A.1.a.1.I01.D01")],
      },
      {
        taskID: "2",
        text: "Cut and thread steel pipes.",
        dwaIDs: [Orchestration.NodeID.make("4.A.1.a.1.I01.D03")],
      },
    ])

    expect(index.forOccupation(Orchestration.NodeID.make("99-9999.00"))).toEqual([])
  })

  test("rejects bad headers, wrong column counts, blank columns, and carriage returns", async () => {
    const expectParseFailure = async (input: string, expectedLine: number) => {
      const exit = await Effect.runPromiseExit(OrchestrationTasks.parse(input))
      expect(Exit.isFailure(exit)).toBe(true)
      if (!Exit.isFailure(exit)) return
      const failures = Array.from(exit.cause.reasons)
      expect(failures.length).toBeGreaterThan(0)
      const first = failures[0]
      expect(first?._tag).toBe("Fail")
      if (first?._tag === "Fail") {
        expect(first.error._tag).toBe("OrchestrationTasks.ParseError")
        expect(first.error.line).toBe(expectedLine)
      }
    }

    await expectParseFailure("bad\theader\tonly\t4", 1)
    await expectParseFailure("onet_soc\ttask_id\tdwa_id\ttask\n47-2152.00\t1\tonly-three", 2)
    await expectParseFailure("onet_soc\ttask_id\tdwa_id\ttask\n47-2152.00\t1\tdwa\ttask\textra", 2)
    await expectParseFailure("onet_soc\ttask_id\tdwa_id\ttask\n47-2152.00\t   \tdwa\ttask", 2)
    await expectParseFailure("onet_soc\ttask_id\tdwa_id\ttask\n47-2152.00\t1\tdwa\ttask\r", 2)
  })

  test("loads the routing fixture task map with expected counts", async () => {
    const text = await Bun.file(tasksFixturePath).text()
    const index = await Effect.runPromise(OrchestrationTasks.parse(text))
    expect(index.occupations).toBe(6)
    expect(index.tasks).toBeGreaterThan(100)
    expect(index.dwas).toBeGreaterThan(50)
    expect(index.forOccupation(Orchestration.NodeID.make("47-2152.00")).length).toBe(30)
  })

  test.skipIf(process.env.OPENCODE_ORCHESTRATION_DIR === undefined)(
    "loads the full real MAP_occupation_task_dwa.tsv with exact counts",
    async () => {
      const dir = process.env.OPENCODE_ORCHESTRATION_DIR!
      const text = await Bun.file(path.join(dir, "MAP_occupation_task_dwa.tsv")).text()
      const index = await Effect.runPromise(OrchestrationTasks.parse(text))
      expect(index.occupations).toBe(923)
      expect(index.tasks).toBe(18797)
      expect(index.dwas).toBe(2083)
    },
  )
})
