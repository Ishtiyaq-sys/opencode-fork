import { describe, expect, test } from "bun:test"
import { ShellConsequence } from "@opencode/core/shell/consequence"
import { ShellConsequence as Schema } from "@opencode/schema/shell-consequence"

describe("a shell line in plain words (U8)", () => {
  test("deleting cannot be undone and is high risk, with the paths it names", () => {
    const info = ShellConsequence.describe(["rm -rf build dist"])
    expect(info).toMatchObject({ risk: "high", undo: "none", paths: [] })
    expect(info.steps[0]?.words).toBe("Deletes build, dist and everything inside")
    expect(ShellConsequence.describe(["rm ./notes/a.txt"]).paths).toEqual(["./notes/a.txt"])
  })

  test("reading changes nothing, and git changes can be taken back by git", () => {
    expect(ShellConsequence.describe(["ls -la src", "git status"])).toMatchObject({ risk: "low", undo: "nothing-changes" })
    expect(ShellConsequence.describe(["git add .", "git commit -m x"])).toMatchObject({ risk: "low", undo: "git" })
    // The worst step sets the risk, and one that cannot be undone sets the undo.
    expect(ShellConsequence.describe(["git add .", "git push origin main"])).toMatchObject({ risk: "high", undo: "none" })
  })

  test("a redirect is a write, a download names its address, an unknown program is medium", () => {
    expect(ShellConsequence.describe(["echo hi > out.txt"]).steps[0]?.words).toBe("Writes the output of echo to out.txt")
    expect(ShellConsequence.describe(["curl -s https://example.com/x"]).steps[0]?.words).toBe("Downloads from https://example.com/x")
    expect(ShellConsequence.describe(["frobnicate --now"])).toMatchObject({ risk: "medium", undo: "none" })
  })

  test("what the prompt reads is checked: a good value decodes, a bad or missing one shows nothing", () => {
    const info = ShellConsequence.describe(["rm x"])
    expect(Schema.read({ consequence: info })).toEqual(info)
    expect(Schema.read({ consequence: { risk: "huge" } })).toBeUndefined()
    expect(Schema.read(undefined)).toBeUndefined()
  })
})
