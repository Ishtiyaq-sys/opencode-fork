import { describe, expect, test } from "bun:test"
import { UndoChangeTool } from "@opencode/core/tool/plugin/undo-change"

describe("UndoChangeTool.render", () => {
  test("lists what was restored and what was left alone", () => {
    expect(UndoChangeTool.render("c1", { restored: ["a.ts"], skipped: ["b.ts"] })).toBe(
      "Undid c1: 1 restored, 1 skipped.\nrestored: a.ts\nskipped (edited again since): b.ts",
    )
    expect(UndoChangeTool.render("c2", { restored: [], skipped: [] })).toBe("Undid c2: 0 restored, 0 skipped.")
  })
})
