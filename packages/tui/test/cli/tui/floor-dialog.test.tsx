/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import type { ChainMember, SessionMessageInfo } from "@opencode/client"
import type { Context, ToastOptions } from "@opencode/plugin/tui/context"
import { onCleanup } from "solid-js"
import { ConfigProvider } from "../../../src/config"
import { Keymap } from "../../../src/context/keymap"
import { ThemeProvider, useThemes } from "../../../src/context/theme"
import { FloorDialog, floorRows, managerLine, type FloorRow } from "../../../src/feature-plugins/system/floor"
import { DialogProvider } from "../../../src/ui/dialog"
import { ToastProvider } from "../../../src/ui/toast"
import { emptyThemeSource, tmpdir } from "../../fixture/fixture"
import { TestTuiContexts } from "../../fixture/tui-environment"
import { createTuiResolvedConfig } from "../../fixture/tui-runtime"

function makeAssistantMessage(
  id: string,
  sessionID: string,
  content: unknown[],
  error?: unknown,
): SessionMessageInfo {
  return {
    id,
    sessionID,
    type: "assistant",
    content,
    ...(error ? { error } : {}),
  } as unknown as SessionMessageInfo
}

test("floorRows builds flat rows for rollover parts, running subagents with live tools, and failed nodes", () => {
  const members: ChainMember[] = [
    { sessionID: "ses_p1", part: 1, title: "Lead part 1", directory: "/repo" },
    { sessionID: "ses_w1", parentID: "ses_p1", part: 2, title: "API worker", directory: "/repo" },
    { sessionID: "ses_v1", parentID: "ses_p1", part: 2, title: "Verifier", directory: "/repo" },
  ]
  const messages: Record<string, SessionMessageInfo[]> = {
    ses_p1: [makeAssistantMessage("m1", "ses_p1", [{ type: "text", text: "Handed off to part 2" }])],
    ses_w1: [
      makeAssistantMessage("m2", "ses_w1", [
        { type: "tool", id: "t1", name: "edit", state: { status: "running", input: { filePath: "src/auth.ts" }, metadata: {} } },
      ]),
    ],
    ses_v1: [
      makeAssistantMessage("m3", "ses_v1", [{ type: "text", text: "Test suite failed" }], { type: "error", message: "boom" }),
    ],
  }

  const rows = floorRows({
    members,
    statusOf: (sid) => (sid === "ses_w1" ? "running" : "idle"),
    messagesOf: (sid) => messages[sid] ?? [],
    blocked: new Set<string>(),
    startedAtOf: (sid) => (sid === "ses_w1" ? 10_000 : 1_000),
    now: 52_000,
  })

  expect(rows).toEqual([
    {
      sessionID: "ses_p1",
      part: 1,
      name: "Lead part 1",
      role: "lead",
      state: "finished",
      finished: true,
      activity: "Handed off to part 2",
      steps: 1,
      elapsedText: "51s",
    },
    {
      sessionID: "ses_w1",
      parentID: "ses_p1",
      part: 2,
      name: "API worker",
      role: "builder",
      state: "working",
      finished: false,
      activity: "edit src/auth.ts",
      steps: 1,
      elapsedText: "42s",
    },
    {
      sessionID: "ses_v1",
      parentID: "ses_p1",
      part: 2,
      name: "Verifier",
      role: "judge",
      state: "failed",
      finished: true,
      activity: "Test suite failed",
      steps: 1,
      elapsedText: "51s",
    },
  ])
})

test("FloorDialog renders rows, opens with Enter, steers with s, and confirms before stopping chain with x", async () => {
  const rows: FloorRow[] = [
    {
      sessionID: "ses_1",
      part: 1,
      name: "Lead",
      role: "lead",
      state: "working",
      finished: false,
      activity: "shell bun test",
      steps: 3,
      elapsedText: "18s",
    },
    {
      sessionID: "ses_2",
      parentID: "ses_1",
      part: 1,
      name: "Worker",
      role: "builder",
      state: "waiting",
      finished: false,
      activity: "waiting on approval",
      steps: 2,
      elapsedText: "9s",
    },
  ]

  const opened: string[] = []
  const steered: { sessionID: string; text: string }[] = []
  const interrupted: string[] = []

  function Harness() {
    onCleanup(Keymap.use().mode.push("modal"))
    const theme = useThemes().currentTokens()
    const context = {
      get theme() {
        return theme
      },
      ui: { toast: { show: (_toast: ToastOptions) => {} } },
    } as unknown as Context
    return (
      <FloorDialog
        context={context}
        sessionID="ses_1"
        rows={rows}
        onOpen={(sid) => opened.push(sid)}
        onSteer={(sid, text) => {
          steered.push({ sessionID: sid, text })
        }}
        onInterrupt={(sid) => {
          interrupted.push(sid)
        }}
      />
    )
  }

  await using tmp = await tmpdir()
  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ home: tmp.path, state: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
          <Keymap.Provider>
            <ThemeProvider mode="dark" source={emptyThemeSource}>
              <ToastProvider>
                <DialogProvider>
                  <Harness />
                </DialogProvider>
              </ToastProvider>
            </ThemeProvider>
          </Keymap.Provider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 100, height: 18, kittyKeyboard: true },
  )
  app.renderer.start()

  try {
    await app.waitForFrame((frame) => frame.includes("Agent Floor (2 in chain)") && frame.includes("shell bun test"))

    // Move down to Worker and steer with 's'.
    app.mockInput.pressArrow("down")
    await app.renderOnce()
    await app.mockInput.typeText("s")
    await app.waitForFrame((frame) => frame.includes("Steer Worker"))
    await app.mockInput.typeText("focus on tests")
    app.mockInput.pressEnter()
    await app.waitFor(() => steered.length === 1)
    expect(steered).toEqual([{ sessionID: "ses_2", text: "focus on tests" }])

    // Press 'x' to confirm stopping whole chain, then 'y' to confirm.
    await app.waitForFrame((frame) => frame.includes("Agent Floor (2 in chain)"))
    await app.mockInput.typeText("x")
    await app.waitForFrame((frame) => frame.includes("Stop all running agents in this chain"))
    await app.mockInput.typeText("y")
    await app.waitFor(() => interrupted.length === 1)
    expect(interrupted).toEqual(["ses_1"])

    // Enter opens selected session (Worker).
    await app.waitForFrame((frame) => frame.includes("Agent Floor (2 in chain)"))
    app.mockInput.pressEnter()
    await app.waitFor(() => opened.length === 1)
    expect(opened).toEqual(["ses_2"])
  } finally {
    app.renderer.destroy()
  }
})

test("2.0B: the floor shows the ledger's AgentManager facts and takes the outcome from the ledger", () => {
  const node = {
    template: "worker",
    tier: "frontier",
    outcome: "failed" as const,
    attempts: 3,
    skill: "docx",
    model: "omniroute/gpt",
    summary: "check failed",
    recovery: { attempt: 3, strategy: "stop", reason: "same blocker after a reframed attempt" },
    verifierSessionIDs: ["v1"],
  }
  expect(managerLine(node)).toBe("worker frontier · skill docx · model omniroute/gpt · 3 attempts · 1 verifier · stopped: same blocker after a reframed attempt")
  expect(managerLine({ ...node, outcome: undefined, recovery: { attempt: 2, strategy: "reframe", reason: "x" } })).toContain("recovering (reframe): x")
  const rows = floorRows({
    members: [{ sessionID: "s1", parentID: "p", part: 1, title: "Worker" } as ChainMember],
    statusOf: () => "idle",
    messagesOf: () => [],
    blocked: new Set(),
    nodeOf: () => node,
    now: 0,
  })
  expect(rows[0]!.state).toBe("failed")
  expect(rows[0]!.manager).toContain("skill docx")
})
