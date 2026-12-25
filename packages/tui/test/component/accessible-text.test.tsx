/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { resolveThemeDocument } from "@opencode/theme/tui"
import { Config, ConfigProvider, useConfig } from "../../src/config"
import { getOpenCodeTheme } from "../../src/theme"
import { AccessibleStatusLine, formatStateSentence } from "../../src/ui/accessible-text"

test("formats every state change as one plain English sentence with no ASCII faces or spinner glyphs", () => {
  const working = formatStateSentence({
    role: "builder",
    state: "working",
    detail: "editing src/pipe.ts",
    isolation: "worktree",
    reversibility: "undoable",
  })
  expect(working).toBe("Builder is working (editing src/pipe.ts) in a worktree, undoable.")
  expect(working).not.toContain("{o_o}")
  expect(working).not.toContain("↺")

  const waiting = formatStateSentence({ role: "lead", state: "waiting", reversibility: "irreversible" })
  expect(waiting).toBe("Lead waiting for your approval, irreversible.")
  expect(waiting).not.toContain("[o_o]")

  const done = formatStateSentence({ role: "judge", state: "passed", isolation: "sandbox" })
  expect(done).toBe("Judge passed in a sandbox.")
})

test("AccessibleStatusLine follows animations=false live with no faces and switches back when animations turn on", async () => {
  const theme = resolveThemeDocument(getOpenCodeTheme(), "dark")
  let current: Config.Info = { animations: false }
  const service: Config.Interface = {
    get: async () => current,
    update: async (mutate) => {
      const draft: Record<string, unknown> = { ...current }
      mutate(draft)
      current = draft as Config.Info
      return current
    },
  }
  let toggle: ((enabled: boolean) => Promise<void>) | undefined
  function Probe() {
    const config = useConfig()
    toggle = async (enabled: boolean) => {
      await config.update((draft) => {
        draft.animations = enabled
      })
    }
    return (
      <AccessibleStatusLine
        theme={theme}
        update={{ role: "builder", state: "working", detail: "src/pipe.ts", isolation: "worktree", reversibility: "undoable" }}
      />
    )
  }
  const app = await testRender(
    () => (
      <ConfigProvider config={Config.resolve(current, { terminalSuspend: true })} service={service}>
        <Probe />
      </ConfigProvider>
    ),
    { width: 90, height: 4 },
  )
  try {
    await app.renderOnce()
    const plain = app.captureCharFrame()
    expect(plain).toContain("Builder is working (src/pipe.ts) in a worktree, undoable.")
    expect(plain).not.toContain("{o_o}")

    await toggle!(true)
    await app.renderOnce()
    const visual = app.captureCharFrame()
    expect(visual).toContain("{o_o} builder")
    expect(visual).toContain("↺")

    await toggle!(false)
    await app.renderOnce()
    const plainAgain = app.captureCharFrame()
    expect(plainAgain).toContain("Builder is working (src/pipe.ts) in a worktree, undoable.")
    expect(plainAgain).not.toContain("{o_o}")
  } finally {
    app.renderer.destroy()
  }
})
