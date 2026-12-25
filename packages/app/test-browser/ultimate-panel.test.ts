import { describe, expect, test } from "bun:test"
import { DesktopUltimatePanel, deriveDesktopPanelView, type DesktopUltimatePanelState } from "../src/workspaces/ultimate-panel"

const makeState = (overrides: Partial<DesktopUltimatePanelState> = {}): DesktopUltimatePanelState => ({
  task: "File October vendor invoices",
  mode: "agent",
  profile: "workspace",
  watchMode: "windowed",
  workspaceId: "ws_oct",
  steps: [
    { id: "s1", goal: "Extract PDFs via adapter", expectedResult: "3 PDFs", status: "completed", layer: "L1.5" },
    { id: "s2", goal: "Stage CSV in outbox", expectedResult: "Card shown", status: "in_progress", layer: "L1" },
  ],
  actionFeed: [{ at: "12:01:05", tool: "pdf.extractText", summary: "Acme $1,420.00", ok: true }],
  latestFrame: { path: "evidence/step-2.png", maskedRegions: 1, at: "12:01:05" },
  budget: { stepsUsed: 12, maxSteps: 40, costUsd: 0.42, maxCostUsd: 1.5, elapsedLabel: "3m10s", status: "ok" },
  queue: { pending: 2, running: 1, inQuietHours: false },
  sleepInhibitorActive: true,
  pendingApprovals: 1,
  lastHeartbeatAgeLabel: "150ms",
  heartbeatStale: false,
  telemetry: [{ taskType: "data-entry-forms", successRate: 0.65, avgSteps: 14.2, avgCostUsd: 0.24 }],
  appNotes: [{ app: "libreoffice", key: "export-pdf", value: "headless --convert-to pdf" }],
  ...overrides,
})

describe("Phase 6 — H10: DesktopUltimatePanel feature parity with TUI UltimatePanel", () => {
  test("exports the SolidJS DesktopUltimatePanel component and projects full TUI-parity view state", () => {
    expect(DesktopUltimatePanel.name).toBe("DesktopUltimatePanel")
    const view = deriveDesktopPanelView(makeState())
    expect(view.bannerLabel).toBe("AGENT IN CONTROL")
    expect(view.completedSteps).toBe(1)
    expect(view.totalSteps).toBe(2)
    expect(view.showPause).toBe(true)
    expect(view.showTakeover).toBe(true)
    expect(view.showResume).toBe(false)
    expect(view.showStop).toBe(true)
    expect(view.stepLines).toEqual(["✓ Extract PDFs via adapter [L1.5]", "▸ Stage CSV in outbox [L1]"])
    expect(view.budgetLine).toContain("steps 12/40")
    expect(view.telemetryLines[0]).toContain("data-entry-forms: 65%")
    expect(view.appNoteLines[0]).toContain("[libreoffice] export-pdf")
  })

  test("switches banner and action controls cleanly across paused, human_takeover and stopped modes", () => {
    const takeover = deriveDesktopPanelView(makeState({ mode: "human_takeover" }))
    expect(takeover.bannerLabel).toContain("YOU ARE IN CONTROL")
    expect(takeover.showPause).toBe(false)
    expect(takeover.showTakeover).toBe(false)
    expect(takeover.showResume).toBe(true)
    expect(takeover.showStop).toBe(true)

    const stopped = deriveDesktopPanelView(makeState({ mode: "stopped" }))
    expect(stopped.bannerLabel).toContain("STOPPED")
    expect(stopped.showPause).toBe(false)
    expect(stopped.showTakeover).toBe(false)
    expect(stopped.showResume).toBe(false)
    expect(stopped.showStop).toBe(false)
  })
})
