/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { TextareaRenderable } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { createSignal } from "solid-js"
import { Keymap } from "../../src/context/keymap"
import { RunFooterView } from "../../src/mini/footer.view"
import { resolveMiniSettings } from "../../src/mini/runtime.boot"
import { RUN_THEME_FALLBACK } from "../../src/mini/theme"
import type {
  FooterState,
  FooterSubagentState,
  FooterView,
  MiniAppEntry,
  MiniDoctorCheck,
  MiniExecutionMode,
  MiniNeedEntry,
  MiniSettings,
  RunAgent,
  RunCommand,
  RunPrompt,
  RunProvider,
} from "../../src/mini/types"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

const tuiConfig = createTuiResolvedConfig({ animations: false })

async function renderMini(
  input: {
    width?: number
    height?: number
    mono?: boolean
    state?: Partial<FooterState>
    commands?: RunCommand[]
    providers?: RunProvider[]
    agents?: RunAgent[]
    subagents?: FooterSubagentState
    executionMode?: MiniExecutionMode
    onLoadApps?: () => Promise<MiniAppEntry[]>
    onAppToggle?: (app: MiniAppEntry) => void | Promise<void>
    onLoadDoctor?: () => Promise<MiniDoctorCheck[]>
    onModeSelect?: (mode: MiniExecutionMode) => void | Promise<void>
    onLoadNeeds?: () => Promise<MiniNeedEntry[]>
    onNeedsAnswer?: (need: MiniNeedEntry, choiceID: string) => void | Promise<void>
    onClear?: () => void
    onStopAll?: () => Promise<string>
    onSubmit?: (prompt: RunPrompt) => boolean | Promise<boolean>
    onStatus?: (status: string) => void
  } = {},
) {
  const [view, setView] = createSignal<FooterView>({ type: "prompt" })
  const [state, setState] = createSignal<FooterState>({
    phase: "idle",
    status: "",
    notice: "",
    model: "gpt-5",
    usage: undefined,
    first: false,
    interrupt: 0,
    exit: 0,
    ...input.state,
  })
  const [miniSettings] = createSignal<MiniSettings>({
    ...resolveMiniSettings(),
    mono: input.mono ?? false,
  })
  const [executionMode, setExecutionMode] = createSignal<MiniExecutionMode>(input.executionMode ?? "prompt")
  const [subagents] = createSignal<FooterSubagentState>(
    input.subagents ?? { tabs: [], details: {}, permissions: [], forms: [] },
  )

  const app = await testRender(
    () => (
      <box width={input.width ?? 80} height={input.height ?? 20}>
        <Keymap.Provider config={tuiConfig}>
          <RunFooterView
            directory={() => "/tmp"}
            findFiles={async () => []}
            agents={() => input.agents ?? [{ id: "build", name: "Build", mode: "primary", hidden: false }]}
            references={() => []}
            commands={() => input.commands ?? []}
            providers={() =>
              input.providers ?? [
                {
                  id: "opencode",
                  name: "opencode",
                  models: { "gpt-5": { name: "GPT-5", status: "active" } },
                },
              ]
            }
            currentAgent={() => "Build"}
            currentAgentID={() => "build"}
            currentModel={() => ({ providerID: "opencode", modelID: "gpt-5" })}
            variants={() => []}
            currentVariant={() => undefined}
            state={state}
            view={view}
            subagent={subagents}
            queuedPrompts={() => []}
            theme={() => RUN_THEME_FALLBACK}
            tuiConfig={tuiConfig}
            mono={input.mono ?? false}
            miniSettings={miniSettings}
            executionMode={executionMode}
            onLoadApps={input.onLoadApps}
            onAppToggle={input.onAppToggle}
            onLoadDoctor={input.onLoadDoctor}
            onModeSelect={
              input.onModeSelect
                ? async (mode) => {
                    await input.onModeSelect?.(mode)
                    setExecutionMode(mode)
                  }
                : undefined
            }
            onLoadNeeds={input.onLoadNeeds}
            onNeedsAnswer={input.onNeedsAnswer}
            onClear={input.onClear}
            onStopAll={input.onStopAll}
            onSubmit={input.onSubmit ?? (() => true)}
            onPermissionReply={() => {}}
            onFormReply={() => {}}
            onFormCancel={() => {}}
            onCycle={() => {}}
            onInterrupt={() => false}
            onEditorOpen={async () => undefined}
            onInputClear={() => {}}
            onExit={() => {}}
            onAgentSelect={() => {}}
            onModelSelect={() => {}}
            onVariantSelect={() => {}}
            onRows={() => {}}
            onLayout={() => {}}
            onStatus={(text) => input.onStatus?.(text)}
            onMiniSettingChange={() => {}}
          />
        </Keymap.Provider>
      </box>
    ),
    {
      width: input.width ?? 80,
      height: input.height ?? 20,
      kittyKeyboard: true,
      exitOnCtrlC: false,
    },
  )

  return {
    ...app,
    setView,
    setState,
    executionMode,
    cleanup() {
      app.renderer.currentFocusedRenderable?.blur()
      app.renderer.currentFocusedEditor?.blur()
      app.renderer.destroy()
    },
  }
}

test("mini autocomplete exposes /settings, /apps, /doctor, /mode, /needs, /clear, /new, /exit with zero duplicates", async () => {
  const app = await renderMini()
  try {
    await app.renderOnce()
    for (const cmd of [
      "/settings",
      "/apps",
      "/doctor",
      "/mode",
      "/needs",
      "/clear",
      "/new",
      "/exit",
      "/help",
      "/models",
    ]) {
      await app.mockInput.typeText(cmd)
      await app.renderOnce()
      const frame = app.captureCharFrame()
      const menuMatches = frame
        .split("\n")
        .filter((line) => !line.includes("┃") && new RegExp(`${cmd}(?:\\s|$)`).test(line))
      expect(menuMatches.length).toBe(1)
      // Escape clears the autocomplete token back to an empty composer.
      app.mockInput.pressEscape()
      await app.renderOnce()
    }
  } finally {
    app.cleanup()
  }
})

test("mini /apps opens compact panel with loading, list, toggle, and Esc restores composer focus", async () => {
  const deferred = Promise.withResolvers<MiniAppEntry[]>()
  const toggled: string[] = []
  const app = await renderMini({
    onLoadApps: () => deferred.promise,
    onAppToggle: (entry) => {
      toggled.push(entry.name)
    },
  })
  try {
    await app.renderOnce()
    await app.mockInput.typeText("/apps")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await app.renderOnce()

    // Shows loading state before promise resolves.
    expect(app.captureCharFrame()).toContain("Apps")
    expect(app.captureCharFrame()).toContain("Loading")

    deferred.resolve([
      { name: "github", status: "connected", detail: "GitHub MCP" },
      { name: "notion", status: "needs_auth", detail: "Needs OAuth sign-in" },
    ])
    await Promise.resolve()
    await app.renderOnce()

    const listFrame = app.captureCharFrame()
    expect(listFrame).toContain("github")
    expect(listFrame).toContain("connected")
    expect(listFrame).toContain("notion")
    expect(listFrame).toContain("needs_auth")

    app.mockInput.pressEnter()
    await app.renderOnce()
    expect(toggled).toEqual(["github"])

    app.mockInput.pressEscape()
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("github")
    expect(app.renderer.currentFocusedRenderable).toBeInstanceOf(TextareaRenderable)
  } finally {
    app.cleanup()
  }
})

test("mini /doctor displays real health checks in mono/narrow terminal and closes cleanly on Esc and Ctrl+C", async () => {
  const app = await renderMini({
    width: 36,
    height: 12,
    mono: true,
    state: { phase: "running", status: "working" },
    onLoadDoctor: async () => [
      { id: "server", title: "Server", status: "ok", detail: "Reachable" },
      { id: "mcp", title: "MCP servers", status: "warn", detail: "1 server needs auth", fixLabel: "Reconnect" },
    ],
  })
  try {
    await app.renderOnce()
    await app.mockInput.typeText("/doctor")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await Promise.resolve()
    await app.renderOnce()

    const frame = app.captureCharFrame()
    expect(frame).toContain("Doctor")
    expect(frame).toContain("Server")
    expect(frame).toContain("MCP servers")

    app.mockInput.pressKey("c", { ctrl: true })
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("MCP servers")
    expect(app.renderer.currentFocusedRenderable).toBeInstanceOf(TextareaRenderable)
  } finally {
    app.cleanup()
  }
})

test("mini /mode switches execution policy and persists selection; reports clearly when read-only", async () => {
  const saved: MiniExecutionMode[] = []
  const app = await renderMini({
    executionMode: "prompt",
    onModeSelect: (mode) => {
      saved.push(mode)
    },
  })
  try {
    await app.renderOnce()
    await app.mockInput.typeText("/mode")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await app.renderOnce()

    const frame = app.captureCharFrame()
    expect(frame).toContain("Execution mode")
    expect(frame).toContain("Prompt")
    expect(frame).toContain("Auto-accept")

    app.mockInput.pressArrow("down")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await Promise.resolve()
    await app.renderOnce()

    expect(saved).toEqual(["autoaccept"])
    expect(app.executionMode()).toBe("autoaccept")
    expect(app.renderer.currentFocusedRenderable).toBeInstanceOf(TextareaRenderable)
  } finally {
    app.cleanup()
  }
})

test("mini /needs inspects pending decisions, answers on Enter, and shows empty state cleanly", async () => {
  const answered: Array<{ id: string; choice: string }> = []
  let items: MiniNeedEntry[] = [
    {
      id: "perm_1",
      sessionID: "ses_1",
      kind: "permission",
      question: "Allow running git status?",
      choices: [
        { id: "once", label: "Allow once" },
        { id: "reject", label: "Deny" },
      ],
    },
  ]
  const app = await renderMini({
    onLoadNeeds: async () => items,
    onNeedsAnswer: async (need, choiceID) => {
      answered.push({ id: need.id, choice: choiceID })
      items = []
    },
  })
  try {
    await app.renderOnce()
    await app.mockInput.typeText("/needs")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await Promise.resolve()
    await app.renderOnce()

    const frame = app.captureCharFrame()
    expect(frame).toContain("Pending decisions")
    expect(frame).toContain("Allow running git status?")

    app.mockInput.pressEnter()
    await Promise.resolve()
    await app.renderOnce()
    expect(answered).toEqual([{ id: "perm_1", choice: "once" }])

    app.mockInput.pressEscape()
    await app.renderOnce()
    expect(app.renderer.currentFocusedRenderable).toBeInstanceOf(TextareaRenderable)

    // Re-open /needs with empty list -> clean empty state.
    await app.mockInput.typeText("/needs")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await Promise.resolve()
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("No pending decisions")
  } finally {
    app.cleanup()
  }
})

test("mini /clear invokes reset handler and local system commands reject queueing", async () => {
  let cleared = 0
  const statuses: string[] = []
  const submitted: RunPrompt[] = []
  const app = await renderMini({
    onClear: () => {
      cleared += 1
    },
    onSubmit: (prompt) => {
      submitted.push(prompt)
      return true
    },
    onStatus: (text) => statuses.push(text),
  })
  try {
    await app.renderOnce()
    await app.mockInput.typeText("/clear")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await app.renderOnce()
    expect(cleared).toBe(1)
    expect(submitted).toEqual([])

    // Queueing a local system command must be rejected with a clear status.
    await app.mockInput.typeText("/doctor")
    await app.renderOnce()
    app.mockInput.pressKey("x", { ctrl: true })
    app.mockInput.pressEnter()
    await app.renderOnce()
    expect(submitted).toEqual([])
    expect(statuses).toContain("this prompt cannot be queued")
  } finally {
    app.cleanup()
  }
})

test("mini system panels render clear error and read-only unavailable states without crashing", async () => {
  const statuses: string[] = []
  const app = await renderMini({
    onLoadApps: async () => {
      throw new Error("mcp daemon offline")
    },
    onLoadDoctor: async () => {
      throw new Error("diagnostics timeout")
    },
    onStatus: (text) => statuses.push(text),
  })
  try {
    await app.renderOnce()
    await app.mockInput.typeText("/apps")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await Promise.resolve()
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Failed to load apps: mcp daemon offline")
    app.mockInput.pressEscape()
    await app.renderOnce()

    await app.mockInput.typeText("/doctor")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await Promise.resolve()
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Diagnostics failed: diagnostics timeout")
    app.mockInput.pressEscape()
    await app.renderOnce()

    // Read-only /mode (no onModeSelect) reports clearly and returns focus.
    await app.mockInput.typeText("/mode")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await app.renderOnce()
    app.mockInput.pressEnter()
    await app.renderOnce()
    expect(statuses).toContain("execution mode changes are unavailable")
    expect(app.renderer.currentFocusedRenderable).toBeInstanceOf(TextareaRenderable)
  } finally {
    app.cleanup()
  }
})

test("§12.9 mini /stop-all asks to be sent again, then stops everything from the person's terminal", async () => {
  let stops = 0
  const statuses: string[] = []
  const submitted: RunPrompt[] = []
  const app = await renderMini({
    onStopAll: async () => {
      stops += 1
      return "Stopped 3 item(s)"
    },
    onSubmit: (prompt) => {
      submitted.push(prompt)
      return true
    },
    onStatus: (text) => statuses.push(text),
  })
  try {
    await app.renderOnce()
    await app.mockInput.typeText("/stop-all")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await app.renderOnce()
    expect(stops).toBe(0)
    expect(statuses.at(-1)).toContain("send /stop-all again within 10 s")
    await app.mockInput.typeText("/stop-all")
    await app.renderOnce()
    app.mockInput.pressEnter()
    await app.renderOnce()
    await Bun.sleep(10)
    expect(stops).toBe(1)
    expect(statuses).toContain("Stopped 3 item(s)")
    expect(submitted).toEqual([])
  } finally {
    app.cleanup()
  }
})
