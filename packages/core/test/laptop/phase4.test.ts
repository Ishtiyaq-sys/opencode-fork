import { describe, expect } from "bun:test"
import { existsSync, readFileSync, writeFileSync } from "fs"
import fs from "node:fs/promises"
import path from "path"
import { LaptopCards } from "@opencode/core/orchestration/laptop/cards"
import { LaptopChange } from "@opencode/core/orchestration/laptop/change"
import { LaptopHandoffHuman } from "@opencode/core/orchestration/laptop/handoff-human"
import { LaptopKwin } from "@opencode/core/orchestration/laptop/kwin"
import { LaptopOutbox } from "@opencode/core/orchestration/laptop/outbox"
import { LaptopPlan } from "@opencode/core/orchestration/laptop/plan"
import { LaptopRecall } from "@opencode/core/orchestration/laptop/recall"
import { LaptopReport } from "@opencode/core/orchestration/laptop/report"
import { LaptopSnapshot } from "@opencode/core/orchestration/laptop/snapshot"
import { LaptopSystem } from "@opencode/core/orchestration/laptop/system"
import { LaptopTemplates } from "@opencode/core/orchestration/laptop/templates"
import { LaptopTriggers } from "@opencode/core/orchestration/laptop/triggers"
import { LaptopVirtual } from "@opencode/core/orchestration/laptop/virtual"
import { Effect, Layer } from "effect"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.empty)

describe("Phase 4 — H5: Approval cards, evidence frames & expiring waiting inbox", () => {
  it.live("builds cards for outbox/boundary/domain/risky flows with embedded PNG evidence and auto-denies expired approvals", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const framePath = path.join(dir.path, "ev.png")
      yield* LaptopChange.writePng(framePath, {
        width: 8,
        height: 8,
        data: new Uint8Array(8 * 8 * 4).fill(180),
      })

      const outboxCard = LaptopCards.outboxReleaseCard({
        items: [{ id: "o1", label: "summary.csv", destination: "/home/user/Reports/summary.csv" }],
        evidenceFrame: framePath,
        expiresAt: 10_000,
      })
      const renderedHtml = LaptopCards.html(outboxCard, "nonce123")
      expect(renderedHtml).toContain("data:image/png;base64,")
      expect(renderedHtml).toContain("img-src data:;")
      expect(LaptopCards.toText(outboxCard)).toContain("summary.csv")
      expect(LaptopCards.toText(outboxCard)).toContain("Evidence frame:")

      expect(LaptopCards.boundaryCrossingCard({ fromProfile: "workspace", toProfile: "home-ro", reason: "Read ~/Invoices" }).title).toContain("boundary")
      expect(LaptopCards.domainApprovalCard({ domain: "vendor.example", url: "https://vendor.example/pay" }).title).toContain("vendor.example")
      expect(LaptopCards.riskyActionCard({ category: "bulk_delete", summary: "rm -rf old", reason: "deletes files" }).title).toContain("bulk_delete")

      // Unified waiting inbox: expired approvals always deny, never auto-approve.
      const inbox = LaptopCards.createApprovalInbox({ defaultTtlMs: 500 })
      const p1 = inbox.submit({ kind: "outbox", sessionID: "ses_1", card: outboxCard, now: 1000 })
      expect(inbox.listPending(1200)).toHaveLength(1)
      // Once past expiresAt (10_000), deciding "approve" fails to approve — status is "expired".
      const late = inbox.decide(p1.id, "approve", { now: 12_000 })
      expect(late?.status).toBe("expired")
      expect(inbox.listPending(12_000)).toHaveLength(0)

      const p2 = inbox.submit({ kind: "domain", sessionID: "ses_1", card: LaptopCards.domainApprovalCard({ domain: "a.com", url: "https://a.com" }), ttlMs: 5000, now: 1000 })
      expect(inbox.decide(p2.id, "approve", { now: 2000 })?.status).toBe("approved")
    }),
  )
})

describe("Phase 4 — G10: Outbox release approval & one-way clipboard bridge", () => {
  it.live("stages files in outbox and moves only approved files out; clipboard bridge is one-way by default", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const outboxDir = path.join(dir.path, "outbox")
      const dest1 = path.join(dir.path, "released", "report.csv")
      const dest2 = path.join(dir.path, "released", "draft.txt")

      const item1 = yield* LaptopOutbox.stage({ outboxDir, kind: "file", label: "report.csv", destination: dest1, content: "total,1420\n" })
      const item2 = yield* LaptopOutbox.stage({ outboxDir, kind: "file", label: "draft.txt", destination: dest2, content: "wip" })

      // Before approval: nothing exists at destinations!
      expect(existsSync(dest1)).toBe(false)
      expect(existsSync(dest2)).toBe(false)

      const card = LaptopOutbox.buildReleaseCard(outboxDir)
      expect(card.fields).toHaveLength(2)

      // Expired approval denies release.
      const expRes = yield* LaptopOutbox.applyApproval(outboxDir, { approved: true, expiresAt: 100, now: 200 })
      expect(expRes.expired).toBe(true)
      expect(existsSync(dest1)).toBe(false)

      // Re-stage fresh pair and approve ONLY itemA (leave itemB rejected).
      const outbox2 = path.join(dir.path, "outbox2")
      const a = yield* LaptopOutbox.stage({ outboxDir: outbox2, kind: "file", label: "report.csv", destination: dest1, content: "total,1420\n" })
      const b = yield* LaptopOutbox.stage({ outboxDir: outbox2, kind: "file", label: "draft.txt", destination: dest2, content: "wip" })
      const rel = yield* LaptopOutbox.applyApproval(outbox2, { approved: true, selectedIds: [a.id], expiresAt: 9_999_999_999_999, now: 1000 })
      expect(rel.released.map((i) => i.id)).toEqual([a.id])
      expect(rel.rejected.map((i) => i.id)).toEqual([b.id])
      expect(readFileSync(dest1, "utf8")).toBe("total,1420\n")
      expect(existsSync(dest2)).toBe(false)
      expect(item1.status).toBe("pending")
      expect(item2.status).toBe("pending")

      // Refuses credential destination.
      const credErr = yield* LaptopOutbox.stage({
        outboxDir: outbox2,
        kind: "file",
        label: "key",
        destination: "~/.ssh/authorized_keys",
        content: "ssh-ed25519 ...",
      }).pipe(Effect.flip)
      expect(credErr.message).toContain("credential path")

      // Clipboard bridge is one-way (host -> workspace) by default.
      const bridge = LaptopOutbox.createClipboardBridge()
      expect(bridge.transfer({ direction: "host-to-workspace", text: "invoice #44" })).toEqual({ allowed: true, text: "invoice #44" })
      expect(bridge.transfer({ direction: "workspace-to-host", text: "exfil" }).allowed).toBe(false)
      expect(bridge.transfer({ direction: "workspace-to-host", text: "approved snippet", explicitApproval: true })).toEqual({
        allowed: true,
        text: "approved snippet",
      })
    }),
  )
})

describe("Phase 4 — H3 & H4: Pause, takeover, auth handoff, resume adaptation & control banner", () => {
  it.live("parks agent during takeover, clears acting banner, detects human field edits on resume, and hands off MFA/CAPTCHA", () =>
    Effect.gen(function* () {
      const cues: string[] = []
      let stopped = false
      const ctrl = LaptopHandoffHuman.createController({
        task: "Submit vendor invoice",
        workspaceId: "ws_1",
        watchMode: "windowed",
        onCue: (event, detail) => Effect.sync(() => { cues.push(`${event}:${detail}`) }),
        onStop: () => Effect.sync(() => { stopped = true }),
      })

      // Agent acting: banner visible and actions allowed.
      expect(ctrl.canAgentAct()).toEqual({ ok: true })
      const actingBanner = ctrl.banner()
      expect(actingBanner.visible).toBe(true)
      expect(actingBanner.agentActing).toBe(true)
      expect(actingBanner.headline).toContain("AGENT IN CONTROL")
      expect(LaptopCards.bannerHtml(actingBanner)).toContain("AGENT IN CONTROL")

      // Human takes over and changes a form field + focuses a different window.
      yield* ctrl.takeover("owner editing amount field", {
        worldStateHash: "hash_before",
        focusedWindow: "Invoice Form",
        windows: ["Invoice Form"],
        fields: { vendor: "Acme", amount: "100.00" },
        at: 1000,
      })
      expect(ctrl.canAgentAct().ok).toBe(false)
      expect(ctrl.banner().visible).toBe(false)
      expect(ctrl.banner().headline).toContain("YOU ARE IN CONTROL")

      // Resume ALWAYS re-reads fresh observation and reports exact field & focus changes.
      const resumed = yield* ctrl.resume(() =>
        Effect.succeed({
          worldStateHash: "hash_after",
          focusedWindow: "Invoice Form — Confirm",
          windows: ["Invoice Form — Confirm", "Receipt Preview"],
          fields: { vendor: "Acme", amount: "1420.00" },
          at: 5000,
        }),
      )
      expect(resumed.hasChanges).toBe(true)
      expect(resumed.focusChanged).toBe(true)
      expect(resumed.addedWindows).toContain("Receipt Preview")
      expect(resumed.changedFields).toEqual([{ field: "amount", before: "100.00", after: "1420.00" }])
      expect(resumed.guidance).toContain("amount")
      expect(ctrl.canAgentAct()).toEqual({ ok: true })

      // Login/MFA/CAPTCHA handoff sets neverBypass=true and parks agent.
      const authState = yield* ctrl.handoffAuth("mfa", "Enter 6-digit authenticator code")
      expect(authState.mode).toBe("human_takeover")
      expect(authState.authHandoff?.neverBypass).toBe(true)
      expect(ctrl.canAgentAct().ok).toBe(false)

      // Stop releases workspace and clears banner.
      yield* ctrl.stop("done")
      expect(stopped).toBe(true)
      expect(ctrl.banner().visible).toBe(false)
      expect(cues.length).toBeGreaterThanOrEqual(4)
    }),
  )
})

describe("Phase 4 — A3: Windowed watch mode & KWin virtual desktop helpers", () => {
  it.live("builds hidden vs windowed kwin_wayland args and parses VirtualDesktopManager output", () =>
    Effect.sync(() => {
      const hidden = LaptopVirtual.buildKwinArgs({ mode: "hidden", socket: "s1", width: "1280", height: "800", scale: 1 })
      expect(hidden).toContain("--virtual")
      expect(hidden).not.toContain("--wayland-display")

      const windowed = LaptopVirtual.buildKwinArgs({
        mode: "windowed",
        socket: "s2",
        width: "1024",
        height: "640",
        scale: 1.25,
        hostWaylandDisplay: "wayland-0",
      })
      expect(windowed).toContain("--wayland-display")
      expect(windowed).toContain("wayland-0")
      expect(windowed).not.toContain("--virtual")
      expect(windowed).toContain("--scale")
      expect(windowed).toContain("1.25")

      const raw = `a(iss) 2 0 "uuid-1" "Desktop 1" 1 "uuid-2" "OpenCode Agent"`
      expect(LaptopKwin.parseVirtualDesktops(raw)).toEqual([
        { position: 0, id: "uuid-1", name: "Desktop 1" },
        { position: 1, id: "uuid-2", name: "OpenCode Agent" },
      ])
      expect(LaptopKwin.moveWindowToDesktopScript("KWin", "uuid-2")).toContain("win.desktops = [target]")
    }),
  )
})

describe("Phase 4 — H9: Deduplicated secret-free task notifications", () => {
  it.live("notifies once per finished task and scrubs secrets from desktop and chat text", () =>
    Effect.gen(function* () {
      const desktopLog: Array<{ title: string; body: string }> = []
      const chatLog: string[] = []
      const notifier = LaptopSystem.createTaskNotifier({
        desktop: (title, body) => Effect.sync(() => { desktopLog.push({ title, body }) }),
        chat: (msg) => Effect.sync(() => { chatLog.push(msg) }),
      })

      const first = yield* notifier.send({
        kind: "finished",
        taskID: "t_fin_1",
        title: "Task done",
        body: "Uploaded with token sk-proj-supersecretvalue1234567890",
      })
      expect(first.delivered).toBe(true)
      expect(desktopLog).toHaveLength(1)
      expect(desktopLog[0]?.body).not.toContain("sk-proj-supersecretvalue1234567890")
      expect(desktopLog[0]?.body).toContain("{{SECRET_REDACTED}}")
      expect(chatLog[0]).toContain("{{SECRET_REDACTED}}")

      // Duplicate finish notification for same task is skipped (notifies once).
      const second = yield* notifier.send({
        kind: "finished",
        taskID: "t_fin_1",
        title: "Task done",
        body: "Again",
      })
      expect(second.delivered).toBe(false)
      expect(desktopLog).toHaveLength(1)
    }),
  )
})

describe("Phase 4 — H7: Final task report and review", () => {
  it.live("builds and saves a secret-free Markdown report with done/not-done, file diff, evidence, budget, rollback & uncertainties", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const workDir = path.join(dir.path, "work")
      const snapRoot = path.join(dir.path, "snaps")
      const reportsDir = path.join(dir.path, "reports")
      yield* Effect.promise(() => fs.mkdir(workDir, { recursive: true }))
      writeFileSync(path.join(workDir, "a.txt"), "v1")
      const snap = yield* LaptopSnapshot.create({ taskID: "task_rep_1", targetDir: workDir, rootDir: snapRoot, preferReflink: true })
      writeFileSync(path.join(workDir, "b.txt"), "new file")

      const created = LaptopPlan.create("File October invoices", [
        { id: "s1", goal: "Scan folder", expectedResult: "Files found" },
        { id: "s2", goal: "Stage outbox", expectedResult: "Card shown" },
      ])
      if (!created.ok) throw new Error(created.error)
      const plan = LaptopPlan.recordAttempt(LaptopPlan.startStep(created.plan, "s1"), "s1", { passed: true, observed: "3 files" })
      const budget = LaptopTriggers.evaluateBudget(
        LaptopTriggers.recordBudgetUsage(LaptopTriggers.createBudget({ maxSteps: 20, maxCostUsd: 2 }, 1000), { steps: 4, costUsd: 0.15, passed: true }, 4000),
        4000,
      )
      const pair: LaptopRecall.EvidencePair = {
        stepId: "s1",
        before: "/tmp/s1-before.png",
        after: "/tmp/s1-after.png",
        metadataFile: "/tmp/s1.json",
        maskedRegions: 1,
        createdAt: new Date(4000).toISOString(),
      }

      const report = LaptopReport.build({
        taskID: "task_rep_1",
        title: "File October invoices",
        outcome: "partial",
        plan,
        snapshot: snap,
        evidencePairs: [pair],
        videoPath: "/tmp/run.mp4",
        budget,
        uncertainties: ["One PDF had low OCR confidence (token sk-proj-secret12345678901234567890 omitted)"],
      })
      const saved = LaptopReport.save(report, reportsDir)
      const md = readFileSync(saved.markdownFile, "utf8")
      expect(md).toContain("## What was done")
      expect(md).toContain("Scan folder")
      expect(md).toContain("## What was not done")
      expect(md).toContain("Stage outbox")
      expect(md).toContain("+ added: b.txt")
      expect(md).toContain("opencode laptop rollback --task task_rep_1")
      expect(md).toContain("/tmp/s1-after.png")
      expect(md).toContain("/tmp/run.mp4")
      expect(md).toContain("steps=4/20")
      expect(md).not.toContain("sk-proj-secret12345678901234567890")
      expect(md).toContain("{{SECRET_REDACTED}}")
    }),
  )
})

describe("Phase 4 — H6 & J7: Reusable task templates and operator runbook", () => {
  it.live("lists built-ins, persists custom templates, validates required inputs, and ships docs/laptop.md", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      expect(LaptopTemplates.list(dir.path).length).toBeGreaterThanOrEqual(6)

      // Missing required input is rejected clearly.
      const bad = LaptopTemplates.instantiate("invoice-filing", { month: "2026-10" }, { dir: dir.path })
      expect(bad.ok).toBe(false)

      // Valid instantiation produces ready-to-run prompt, profile, and budget.
      const ok = LaptopTemplates.instantiate("invoice-filing", { source_dir: "~/Downloads", month: "2026-10" }, { dir: dir.path })
      expect(ok.ok).toBe(true)
      if (ok.ok) {
        expect(ok.task.prompt).toContain("~/Downloads")
        expect(ok.task.prompt).toContain("2026-10")
        expect(ok.task.profile).toBe("workspace")
        expect(ok.task.budget.maxSteps).toBe(40)
      }

      // Custom saved template loads and runs by id.
      LaptopTemplates.save(
        {
          id: "custom-backup",
          name: "Custom Backup",
          description: "Stage backup archive",
          profile: "workspace",
          budget: { maxSteps: 15, maxCostUsd: 0.5 },
          inputs: [{ name: "folder", description: "Target folder", required: true }],
          promptTemplate: "Archive {{folder}} into outbox",
        },
        dir.path,
      )
      const custom = LaptopTemplates.instantiate("custom-backup", { folder: "reports" }, { dir: dir.path })
      expect(custom.ok).toBe(true)
      if (custom.ok) expect(custom.task.prompt).toBe("Archive reports into outbox")

      // J7 runbook exists and covers all key procedures.
      const runbookPath = path.resolve(import.meta.dir, "../../../../docs/laptop.md")
      expect(existsSync(runbookPath)).toBe(true)
      const runbook = readFileSync(runbookPath, "utf8")
      expect(runbook).toContain("/ultimate")
      expect(runbook).toContain("laptop_doctor")
      expect(runbook).toContain("Emergency Stop")
      expect(runbook).toContain("Outbox")
      expect(runbook).toContain("Rollback")
    }),
  )
})
