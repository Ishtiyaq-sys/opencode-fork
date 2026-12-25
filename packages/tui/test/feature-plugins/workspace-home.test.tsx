/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type {
  ContextFilesEntry,
  ContextFilesInspector,
  ControlHealth,
  EvolutionMission,
  LearningProcedure,
  OrchestrationArtifactItemView,
  OrchestrationCapabilityView,
  OrchestrationContextDiagnostics,
  SessionInfo,
} from "@opencode/client"
import type { Context } from "@opencode/plugin/tui/context"
import {
  homeEvolution,
  homeSessions,
  homeWarnings,
  Overview,
  studioLinks,
} from "../../src/feature-plugins/home/overview"
import { fileOfHandle, fileStates, filterEntries } from "../../src/feature-plugins/system/context-explorer"
import {
  isExpanded,
  SidebarWorkspace,
  toggleExpanded,
  workspaceSummary,
} from "../../src/feature-plugins/sidebar/workspace"
import { isFocused, setFocused, toggleFocused } from "../../src/context/focus-mode"

const session = (id: string, updated: number, extra: Record<string, unknown> = {}) =>
  ({ id, title: `title ${id}`, time: { created: 0, updated }, ...extra }) as unknown as SessionInfo

test("home sessions: root sessions newest first, with needs-you, working and interrupted counted", () => {
  const result = homeSessions({
    sessions: [
      session("a", 1),
      session("b", 5, { outcome: "interrupted" }),
      session("c", 3),
      session("child", 9, { parentID: "a" }),
      session("old", 8, { time: { created: 0, updated: 8, archived: 9 } }),
    ],
    status: (id) => (id === "c" ? "running" : "idle"),
    needs: (id) => (id === "a" ? 2 : 0),
  })
  expect(result.recent.map((row) => row.id)).toEqual(["b", "c", "a"])
  expect(result.interrupted.map((row) => row.id)).toEqual(["b"])
  expect(result.background.map((row) => row.id)).toEqual(["c"])
  expect(result.needsYou).toBe(2)
  expect(result.needing.map((row) => row.id)).toEqual(["a"])
  expect(result.recent.find((row) => row.id === "a")?.state).toBe("needs-you")
})

test("home warnings show only problems that need the person", () => {
  const health = {
    items: [
      { area: "halt", status: "warning", summary: "Background work is halted" },
      { area: "backups", status: "problem", summary: "Latest backup failed to verify" },
      { area: "database", status: "ok", summary: "fine" },
      { area: "models", status: "warning", summary: "not a home warning" },
    ],
  } as unknown as ControlHealth
  expect(homeWarnings(health)).toEqual([
    { tone: "warning", text: "Background work is halted" },
    { tone: "error", text: "Latest backup failed to verify" },
  ])
  expect(homeWarnings(undefined)).toEqual([])
})

test("home studio links point only at registered commands, preferring the newer studios", () => {
  expect(studioLinks([]).map((link) => link.label)).toEqual(["Ctrl+P commands"])
  expect(studioLinks(["evolution.studio", "learning.studio", "system.doctor"]).map((link) => link.label)).toEqual([
    "Ctrl+P commands",
    "/evolve",
    "/learning",
    "/doctor",
  ])
  expect(studioLinks(["learning.studio", "intelligence.studio", "system.center"]).map((link) => link.label)).toEqual([
    "Ctrl+P commands",
    "/intelligence",
    "/system",
  ])
})

test("context handles name their file exactly", () => {
  expect(fileOfHandle("context://ses_1/MISSION.md@abc")).toBe("MISSION.md")
  expect(fileOfHandle("context://ses_1/MISSION.md")).toBe("MISSION.md")
  expect(fileOfHandle("mission://objective")).toBeUndefined()
  const inspector = {
    loaded: [{ handle: "context://s/OLD-MISSION.md@1", title: "x" }],
  } as unknown as ContextFilesInspector
  expect(fileStates(inspector, "MISSION.md")).toEqual([])
})

test("home evolution counts open missions and those waiting on the person", () => {
  const missions = [
    { status: "developing" },
    { status: "awaiting_approval" },
    { status: "released" },
  ] as unknown as EvolutionMission[]
  const result = homeEvolution(missions)
  expect(result.open).toBe(2)
  expect(result.waiting).toBe(1)
})

test("context explorer: file states come from the inspector and search matches text, section and source", () => {
  const inspector = {
    loaded: [{ handle: "context://s1/MISSION.md@3", title: "MISSION.md" }],
    referenced: [],
    available: [],
    outdated: [{ handle: "context://s1/DECISIONS.md@1", title: "DECISIONS.md" }],
    pinned: [{ handle: "context://s1/MISSION.md@3", title: "MISSION.md" }],
    unauthorized: [],
  } as unknown as ContextFilesInspector
  expect(fileStates(inspector, "MISSION.md")).toEqual(["loaded", "pinned"])
  expect(fileStates(inspector, "DECISIONS.md")).toEqual(["outdated"])
  expect(fileStates(undefined, "MISSION.md")).toEqual([])
  const entries = [
    { text: "Use bun", section: "Decisions", provenance: "user", handle: "h1" },
    { text: "Ship Friday", section: "Mission", provenance: "blackboard", handle: "h2" },
  ] as unknown as ContextFilesEntry[]
  expect(filterEntries(entries, "  ").length).toBe(2)
  expect(filterEntries(entries, "BLACKBOARD").map((entry) => entry.handle)).toEqual(["h2"])
  expect(filterEntries(entries, "decisions").map((entry) => entry.handle)).toEqual(["h1"])
})

test("focus mode is kept per session", () => {
  setFocused("s1", true)
  expect(isFocused("s1")).toBe(true)
  expect(isFocused("s2")).toBe(false)
  toggleFocused("s2")
  expect(isFocused("s2")).toBe(true)
  toggleFocused("s1")
  expect(isFocused("s1")).toBe(false)
  expect(isFocused(undefined)).toBe(false)
  setFocused("s2", false)
})

const artifact = (id: string, extra: Partial<OrchestrationArtifactItemView>) =>
  ({
    id,
    path: `${id}.ts`,
    version: 1,
    valid: true,
    canonical: false,
    statusDetail: "verified",
    sessionID: "s1",
    timeUpdated: 1,
    ...extra,
  }) as unknown as OrchestrationArtifactItemView

const records = () => ({
  sessionID: "s1",
  diagnostics: {
    mode: "orchestrated",
    effectiveBudgetTokens: 1000,
    estimatedTokens: 900,
    exceededSoftTarget: true,
    withinModelLimit: true,
    integrityOk: true,
    integrityErrors: [],
    capsule: { objective: "Fix the login bug", requirements: ["a", "b"], pendingOperationRefs: ["op1"] },
  } as unknown as OrchestrationContextDiagnostics,
  inspector: {
    files: [{ name: "MISSION.md" }, { name: "DECISIONS.md" }],
    loaded: [{}],
    referenced: [],
    pinned: [],
    outdated: [{}],
    unauthorized: [],
  } as unknown as ContextFilesInspector,
  artifacts: [
    artifact("new", { timeUpdated: 5, canonical: true }),
    artifact("stale", { timeUpdated: 2, valid: false }),
    artifact("other-session", { sessionID: "s2" }),
  ],
  procedures: [
    { name: "retire", status: "retired", confidence: 0.9, uses: 1, polarity: "do" },
    { name: "low", status: "verified", confidence: 0.4, uses: 9, polarity: "do" },
    { name: "high", status: "candidate", confidence: "NaN", uses: 1, polarity: "avoid" },
    { name: "best", status: "verified", confidence: 0.8, uses: 1, polarity: "do" },
  ] as unknown as LearningProcedure[],
  capabilities: [
    { id: "web", title: "Web search", usable: true, detail: "ok" },
    { id: "ollama", title: "Ollama", usable: false, detail: "down", reason: "not reachable" },
  ] as unknown as OrchestrationCapabilityView[],
})

test("workspace summary: sections from real records, attention and ordering", () => {
  const sections = workspaceSummary(records())
  expect(sections.map((section) => section.id)).toEqual(["mission", "context", "artifacts", "learning", "capabilities"])
  const [mission, context, artifacts, learning, capabilities] = sections
  expect(mission?.headline).toBe("Fix the login bug")
  expect(mission?.attention).toBe(true)
  expect(mission?.lines.map((line) => line.text)).toContain("context 90% of the window")
  expect(mission?.lines.map((line) => line.text)).toContain("1 pending operation")
  expect(context?.headline).toBe("2 files, 1 loaded")
  expect(context?.attention).toBe(true)
  // Only this session's artifacts, outdated first.
  expect(artifacts?.lines.map((line) => line.text)).toEqual(["stale.ts v1", "new.ts v1"])
  expect(artifacts?.headline).toBe("2 (1 outdated)")
  // Retired procedures are left out; non-finite confidence counts as none.
  expect(learning?.lines.map((line) => line.text)).toEqual(["best (80%)", "low (40%)", "avoid: high (0%)"])
  expect(capabilities?.headline).toBe("1 usable, 1 unavailable")
  expect(capabilities?.lines[0]?.text).toBe("Ollama: not reachable")
})

test("workspace summary leaves out sections with nothing to show", () => {
  expect(workspaceSummary({ sessionID: "s1" })).toEqual([])
  expect(
    workspaceSummary({ sessionID: "s1", diagnostics: null, artifacts: [artifact("x", { sessionID: "s2" })] }),
  ).toEqual([])
})

test("sections needing attention open until the person closes them; the choice is remembered", () => {
  const sections = workspaceSummary(records())
  const learning = sections.find((section) => section.id === "learning")!
  const mission = sections.find((section) => section.id === "mission")!
  expect(isExpanded(undefined, mission)).toBe(true)
  expect(isExpanded(undefined, learning)).toBe(false)
  const afterClose = toggleExpanded(undefined, mission, sections)
  expect(afterClose).not.toContain("mission")
  expect(afterClose).toContain("artifacts")
  expect(isExpanded(afterClose, mission)).toBe(false)
  const afterOpen = toggleExpanded(afterClose, learning, sections)
  expect(isExpanded(afterOpen, learning)).toBe(true)
})

function context() {
  const color = RGBA.fromInts(200, 200, 200)
  const data = records()
  const ok = <T,>(value: T) => Promise.resolve({ data: value })
  const store: Record<string, unknown> = {}
  return {
    theme: {
      text: {
        base: color,
        muted: color,
        feedback: { warning: { base: color }, error: { base: color }, success: { base: color }, info: { base: color } },
      },
    },
    location: { directory: "/workspace" },
    storage: {
      store: (key: string, options: { initial: object }) => {
        store[key] ??= structuredClone(options.initial)
        return [store[key], async (fn: (draft: unknown) => void) => fn(store[key])]
      },
    },
    data: {
      listen: () => () => {},
      session: { get: () => ({ location: { directory: "/workspace" } }) },
    },
    client: {
      experimental: {
        orchestration: {
          context: () => ok(data.diagnostics),
          artifacts: () => ok({ items: data.artifacts }),
          capabilities: () => ok(data.capabilities),
        },
        context: { inspector: () => ok(data.inspector) },
        learning: { procedures: () => ok(data.procedures) },
      },
    },
  } as unknown as Context
}

test("the workspace inspector renders the session's sections in the sidebar", async () => {
  const app = await testRender(() => <SidebarWorkspace context={context()} sessionID="s1" />, { width: 48, height: 30 })
  try {
    for (let attempt = 0; attempt < 20 && !app.captureCharFrame().includes("Capabilities"); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      await app.renderOnce()
    }
    const frame = app.captureCharFrame()
    expect(frame).toContain("Mission")
    expect(frame).toContain("Fix the login bug")
    expect(frame).toContain("stale.ts v1")
    expect(frame).toContain("▶ Learning 3 procedures")
    expect(frame).toContain("Ollama: not reachable")
  } finally {
    app.renderer.destroy()
  }
})

function homeContext() {
  const color = RGBA.fromInts(200, 200, 200)
  const ok = <T,>(value: T) => Promise.resolve({ data: value })
  return {
    theme: {
      text: {
        base: color,
        muted: color,
        feedback: { warning: { base: color }, error: { base: color }, success: { base: color }, info: { base: color } },
      },
    },
    app: { version: "1.2.3" },
    location: { directory: "/workspace" },
    keymap: { commands: () => [{ id: "evolution.studio" }, { id: "learning.studio" }], dispatch: () => {} },
    ui: { router: { navigate: () => {} } },
    data: {
      listen: () => () => {},
      on: () => () => {},
      location: { model: { list: () => [] } },
      session: {
        list: () => [session("a", 2), session("b", 1, { outcome: "interrupted" })],
        status: () => "idle",
        get: () => undefined,
      },
    },
    client: {
      experimental: {
        control: {
          health: () => ok({ items: [{ area: "halt", status: "warning", summary: "Background work is halted" }] }),
        },
        evolution: { missions: () => ok([{ status: "awaiting_approval", timeUpdated: 1 }]) },
        harness: {
          asks: () => ok([{ id: "q1", sessionID: "a", kind: "block", question: "Allow?", choices: [], since: 0 }]),
        },
      },
    },
  } as unknown as Context
}

test("home overview does not say there is no model while the models are still loading", async () => {
  const context = homeContext()
  const loading = { ...context, data: { ...context.data, location: { model: { list: () => undefined } } } } as unknown as Context
  const app = await testRender(() => <Overview context={loading} />, { width: 80, height: 30 })
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("v1.2.3")
    expect(app.captureCharFrame()).not.toContain("no model available")
  } finally {
    app.renderer.destroy()
  }
})

test("home overview shows what needs the person, what to resume, evolution and warnings", async () => {
  const app = await testRender(() => <Overview context={homeContext()} />, { width: 80, height: 30 })
  try {
    for (let attempt = 0; attempt < 20 && !app.captureCharFrame().includes("halted"); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      await app.renderOnce()
    }
    const frame = app.captureCharFrame()
    expect(frame).toContain("v1.2.3")
    expect(frame).toContain("! 1 needs you")
    expect(frame).toContain("↺ 1 to resume")
    expect(frame).toContain("evolution: 1 open, 1 waiting for you")
    expect(frame).toContain("no model available")
    expect(frame).toContain("Background work is halted")
    expect(frame).toContain("title a")
    expect(frame).toContain("/evolve")
    expect(frame).toContain("/learning")
    expect(frame).not.toContain("/system")
  } finally {
    app.renderer.destroy()
  }
})

test("home overview stays out of the way on small terminals", async () => {
  const app = await testRender(() => <Overview context={homeContext()} />, { width: 50, height: 30 })
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("v1.2.3")
  } finally {
    app.renderer.destroy()
  }
})
