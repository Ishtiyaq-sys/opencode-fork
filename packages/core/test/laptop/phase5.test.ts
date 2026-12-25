import { describe, expect } from "bun:test"
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "fs"
import path from "path"
import { Effect, Schema } from "effect"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { Model } from "@opencode/schema/model"
import { FSUtil } from "@opencode/util/fs-util"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LaptopAdapters } from "@opencode/core/orchestration/laptop/adapters/index"
import { LaptopAudit } from "@opencode/core/orchestration/laptop/audit"
import { LaptopChange } from "@opencode/core/orchestration/laptop/change"
import { LaptopInput } from "@opencode/core/orchestration/laptop/input"
import { LaptopLadder } from "@opencode/core/orchestration/laptop/ladder"
import { LaptopMacro } from "@opencode/core/orchestration/laptop/macro"
import { LaptopMemory } from "@opencode/core/orchestration/laptop/memory"
import { LaptopPanic } from "@opencode/core/orchestration/laptop/panic"
import { LaptopPortal } from "@opencode/core/orchestration/laptop/portal"
import { LaptopSettings } from "@opencode/core/orchestration/laptop/settings"
import { LaptopSkills } from "@opencode/core/orchestration/laptop/skills"
import { LaptopSpeech } from "@opencode/core/orchestration/laptop/speech"
import { LaptopStages } from "@opencode/core/orchestration/laptop/stages"
import { LaptopTriggers } from "@opencode/core/orchestration/laptop/triggers"
import { LaptopVideo } from "@opencode/core/orchestration/laptop/video"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"
import { LaptopVoice } from "@opencode/core/orchestration/laptop/voice"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { formatScoreTable, runBenchmark } from "./bench/runner"
import { PERSONAL_BENCHMARK_TASKS } from "./bench/tasks"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([FSUtil.node])))

const solidPng = (w: number, h: number, r: number, g: number, b: number) => {
  const data = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r
    data[i * 4 + 1] = g
    data[i * 4 + 2] = b
    data[i * 4 + 3] = 255
  }
  return LaptopChange.encodePng({ width: w, height: h, data })
}

const makeFakeBin = (dir: string, name: string, script: string) => {
  const file = path.join(dir, name)
  writeFileSync(file, `#!/bin/sh\n${script}\n`)
  chmodSync(file, 0o755)
  return file
}

describe("Phase 5 — C5 & C6: OCR caching, visual grounder fallback & hardware probe", () => {
  it.live("caches visual grounder results by frame hash + label and skips grounder when tree succeeds", () =>
    Effect.gen(function* () {
      LaptopVision.clearCaches()
      const dir = yield* tmpdirScoped()
      const png = path.join(dir.path, "screen.png")
      const counter = path.join(dir.path, "count.txt")
      writeFileSync(png, solidPng(64, 64, 20, 20, 20))
      const fakeGrounder = makeFakeBin(
        dir.path,
        "fake-grounder",
        `echo x >> "${counter}"; printf '[{"text":"settings gear","x":10,"y":12,"width":20,"height":20,"confidence":96}]'`,
      )

      // Tree hit must NEVER invoke the visual grounder.
      const treeHit = yield* LaptopVision.groundTarget(png, "Save", {
        treeBoxes: [{ text: "Save", x: 1, y: 2, width: 30, height: 14, confidence: 100 }],
        skipOcr: true,
        grounderCommand: fakeGrounder,
      })
      expect(treeHit.found).toBe(true)
      expect(treeHit.source).toBe("tree")
      expect(treeHit.grounderInvoked).toBe(false)
      expect(existsSync(counter)).toBe(false)

      // When tree & OCR miss, visual grounder runs once and caches by frame hash + label.
      const first = yield* LaptopVision.groundTarget(png, "settings gear", {
        treeBoxes: [],
        skipOcr: true,
        grounderCommand: fakeGrounder,
      })
      const second = yield* LaptopVision.groundTarget(png, "settings gear", {
        treeBoxes: [],
        skipOcr: true,
        grounderCommand: fakeGrounder,
      })
      expect(first.found).toBe(true)
      expect(first.source).toBe("grounder")
      if (first.found) {
        expect(first.point.centerX).toBe(20)
        expect(first.point.centerY).toBe(22)
      }
      expect(second.found).toBe(true)
      expect(readFileSync(counter, "utf8").trim().split("\n").length).toBe(1)
      expect(LaptopVision.cacheStats().grounderHits).toBe(1)

      const cmd = LaptopVision.buildUiTarsCommand({ endpoint: "http://127.0.0.1:8000/v1" })
      expect(cmd).toContain("UI-TARS-1.5-7B")
    }),
  )
})

describe("Phase 5 — D2 & D3: Hybrid control ladder (L1/L1.5/L2/L3) & typed app adapters with fake binaries", () => {
  it.live("prefers cheapest verifiable layer (L1 -> L1.5 -> L2 -> L3) and logs structured LayerDecision", () =>
    Effect.gen(function* () {
      const outcome = yield* LaptopLadder.climb(
        [
          { layer: "L3", label: "vision", run: Effect.succeed("clicked-pixels") },
          { layer: "L2", label: "atspi", run: Effect.succeed("clicked-tree") },
          { layer: "L1", label: "cli", run: Effect.fail({ message: "no direct cli flag" }) },
          { layer: "L1.5", label: "pdf.extractText", run: Effect.succeed("extracted-text") },
        ],
        { task: "extract-invoice", stepId: "s1" },
      )
      expect(outcome.layer).toBe("L1.5")
      expect(outcome.value).toBe("extracted-text")
      expect(outcome.fallbacks).toHaveLength(1)
      expect(outcome.fallbacks[0]!.layer).toBe("L1")
      expect(outcome.decision.chosenLayer).toBe("L1.5")
      expect(outcome.decision.reason).toContain("L1.5")
    }),
  )

  it.live("runs Files, PDF, and Office adapters with fake binaries and blocks credential paths", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const binDir = path.join(dir.path, "bin")
      const workDir = path.join(dir.path, "work")
      const outDir = path.join(dir.path, "out")
      mkdirSync(binDir, { recursive: true })
      mkdirSync(workDir, { recursive: true })
      mkdirSync(outDir, { recursive: true })

      // Files adapter: list, organizeByExtension, deduplicate, fake gio trash, credential refusal
      writeFileSync(path.join(workDir, "a.pdf"), "same-bytes")
      writeFileSync(path.join(workDir, "b.pdf"), "same-bytes")
      writeFileSync(path.join(workDir, "notes.txt"), "unique")
      const trashedLog = path.join(dir.path, "trashed.log")
      const fakeGio = makeFakeBin(binDir, "gio", `echo "$@" >> "${trashedLog}"`)

      const dedup = yield* LaptopAdapters.LaptopFilesAdapter.deduplicate(workDir, {
        quarantineDir: path.join(dir.path, "dups"),
      })
      expect(dedup.duplicates).toHaveLength(1)
      const org = yield* LaptopAdapters.LaptopFilesAdapter.organizeByExtension(workDir, { ".pdf": "pdfs", ".txt": "notes" })
      expect(org.moved).toHaveLength(2)
      const trashRes = yield* LaptopAdapters.LaptopFilesAdapter.trash(path.join(workDir, "notes", "notes.txt"), { gioBin: fakeGio })
      expect(trashRes.trashed).toContain("notes.txt")
      expect(readFileSync(trashedLog, "utf8")).toContain("trash")
      const credErr = yield* LaptopAdapters.LaptopFilesAdapter.trash(path.join(workDir, ".env"), { gioBin: fakeGio }).pipe(Effect.flip)
      expect(credErr.message).toContain("credential")

      // PDF adapter with fake pdfinfo, pdftotext, pdftoppm, gs
      const samplePdf = path.join(workDir, "pdfs", "a.pdf")
      const fakePdfInfo = makeFakeBin(binDir, "pdfinfo", `printf 'Title: October Invoice\\nPages: 2\\nPage size: 612 x 792 pts\\n'`)
      const fakePdfText = makeFakeBin(binDir, "pdftotext", `printf 'Vendor: Acme Corp\\nTotal: $1,420.00\\n'`)
      const fakePdfPpm = makeFakeBin(binDir, "pdftoppm", `out=""; for a in "$@"; do out="$a"; done; printf 'png' > "\${out}-1.png"`)
      const fakeGs = makeFakeBin(binDir, "gs", `for a in "$@"; do case "$a" in -sOutputFile=*) f="\${a#-sOutputFile=}"; printf '%%PDF-1.4' > "$f" ;; esac; done`)

      const meta = yield* LaptopAdapters.LaptopPdfAdapter.info(samplePdf, { pdfinfo: fakePdfInfo })
      expect(meta.pages).toBe(2)
      expect(meta.title).toBe("October Invoice")
      const txt = yield* LaptopAdapters.LaptopPdfAdapter.extractText(samplePdf, { bins: { pdftotext: fakePdfText } })
      expect(txt).toContain("$1,420.00")
      const rendered = yield* LaptopAdapters.LaptopPdfAdapter.renderPages(samplePdf, path.join(outDir, "pages"), {
        bins: { pdftoppm: fakePdfPpm },
      })
      expect(rendered).toHaveLength(1)
      const merged = yield* LaptopAdapters.LaptopPdfAdapter.merge([samplePdf, samplePdf], path.join(outDir, "merged.pdf"), {
        gs: fakeGs,
      })
      expect(merged.inputCount).toBe(2)
      expect(existsSync(merged.outputFile)).toBe(true)

      // Office adapter with fake libreoffice binary
      const docFile = path.join(dir.path, "report.odt")
      writeFileSync(docFile, "dummy-odt")
      const fakeLo = makeFakeBin(
        binDir,
        "libreoffice",
        `fmt=""; out=""; src=""; prev=""; for a in "$@"; do case "$prev" in --convert-to) fmt="$a" ;; --outdir) out="$a" ;; esac; prev="$a"; src="$a"; done; base=$(basename "$src" .odt); printf 'Converted text from report' > "$out/$base.$fmt"`,
      )
      const conv = yield* LaptopAdapters.LaptopOfficeAdapter.convert(docFile, "pdf", outDir, { libreoffice: fakeLo })
      expect(conv.outputFile).toEndWith("report.pdf")
      const inspected = yield* LaptopAdapters.LaptopOfficeAdapter.inspectText(docFile, { libreoffice: fakeLo })
      expect(inspected).toContain("Converted text")
    }),
  )
})

describe("Phase 5 — D6 & J3: Model routing, budgets & model-agnostic role config", () => {
  it.live("reads per-role models from config, routes cheap vs strong roles, and enforces cost cap", () =>
    Effect.sync(() => {
      const settings = LaptopSettings.read([
        {
          type: "document",
          info: {
            experimental: Schema.decodeUnknownSync(ConfigExperimental.Info)({
              laptop: {
                models: {
                  planner: "anthropic/claude-sonnet-4",
                  observer: "google/gemini-2.5-flash",
                  grounder: "local/ui-tars-1.5-7b",
                  grounder_command: "uitars-wrapper",
                },
              },
            }),
          },
        },
      ])
      expect(settings.models.planner).toEqual(Model.Ref.parse("anthropic/claude-sonnet-4"))
      expect(settings.models.observer).toEqual(Model.Ref.parse("google/gemini-2.5-flash"))
      expect(settings.models.grounderCommand).toBe("uitars-wrapper")

      const budget = LaptopTriggers.createBudget({ maxCostUsd: 1.0, warnRatio: 0.8 }, 1000)
      const warnBudget = LaptopTriggers.recordBudgetUsage(budget, { steps: 1, costUsd: 0.85, passed: true }, 2000)
      const overBudget = LaptopTriggers.recordBudgetUsage(warnBudget, { steps: 1, costUsd: 0.2, passed: true }, 3000)

      const obs = LaptopTriggers.selectModelForStep({ role: "observer", models: settings.models, budget: warnBudget, now: 2000 })
      expect(obs.allowed).toBe(true)
      expect(obs.tier).toBe("cheap")
      expect(obs.model).toBe(settings.models.observer)
      expect(obs.budgetWarning).toContain("cost")

      const plan = LaptopTriggers.selectModelForStep({ role: "planner", models: settings.models, budget: warnBudget, now: 2000 })
      expect(plan.tier).toBe("strong")
      expect(plan.model).toBe(settings.models.planner)

      const stopped = LaptopTriggers.selectModelForStep({ role: "planner", models: settings.models, budget: overBudget, now: 3000 })
      expect(stopped.allowed).toBe(false)
      expect(stopped.stoppedByBudget).toBe(true)

      const savings = LaptopTriggers.estimateRoutingSavings(
        [
          { role: "planner", tokens: 5000 },
          { role: "observer", tokens: 15000 },
          { role: "triage", tokens: 5000 },
        ],
        { strong: 15, cheap: 0.5 },
      )
      expect(savings.routedUsd).toBeLessThan(savings.baselineUsd)
      expect(savings.savingsRatio).toBeGreaterThan(0.7)
    }),
  )
})

describe("Phase 5 — F3, I4 & D7: Context compaction, per-app notes & multi-stage long jobs", () => {
  it.live("persists per-app notes, compacts only at step boundaries, and checkpoints multi-stage jobs", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const prevHome = process.env.OPENCODE_HARNESS_HOME
      process.env.OPENCODE_HARNESS_HOME = dir.path
      try {
        // I4: per-app notes
        const notes = yield* LaptopMemory.rememberApp("LibreOffice Calc", "export-csv", "File -> Save As -> Text CSV")
        expect(notes["export-csv"]).toContain("Text CSV")
        const apps = yield* LaptopMemory.listAppNotes()
        expect(apps).toContain("libreoffice-calc")
        const boot = yield* LaptopMemory.bootContext()
        expect(boot).toContain("App notes (libreoffice-calc):")
        expect(boot).toContain("export-csv")

        // F3: working notes + step-boundary compaction
        LaptopMemory.appendWorkingNote("task-f3", "Customer ID is CUST-9921 (token sk-proj-secret12345678901234567890)")
        const turns = Array.from({ length: 8 }, (_, i) => ({
          id: `t${i}`,
          stepId: `step-${i + 1}`,
          role: "tool" as const,
          text: `Did step ${i + 1}`,
          screenshotData: "X".repeat(128),
          screenshotPath: `/tmp/s${i + 1}.png`,
          at: new Date().toISOString(),
        }))
        const blockedMid = LaptopMemory.compactAtBoundary({ taskID: "task-f3", stepBoundary: false, turns, maxInlineTurns: 3 })
        expect(blockedMid.compacted).toBe(false)

        const done = LaptopMemory.compactAtBoundary({
          taskID: "task-f3",
          stepBoundary: true,
          turns,
          maxInlineTurns: 3,
          keepRecentScreenshots: 1,
        })
        expect(done.compacted).toBe(true)
        expect(done.droppedScreenshots).toBe(7)
        expect(done.archivedTurns).toBe(5)
        expect(existsSync(done.rawHistoryFile!)).toBe(true)
        expect(done.handoffSummary).toContain("CUST-9921")
        expect(done.handoffSummary).not.toContain("sk-proj-secret12345678901234567890")
        expect(done.handoffSummary).toContain("{{SECRET_REDACTED}}")

        // D7: single-agent multi-stage job with single workspace owner lock & file handoff
        const created = LaptopStages.createJob({
          id: "multi-hour-audit",
          title: "Monthly audit",
          workspaceId: "ws-1",
          stages: [
            { id: "scan", title: "Scan", goal: "Scan files", expectedResult: "List written" },
            { id: "report", title: "Report", goal: "Build report", expectedResult: "Report saved" },
          ],
        })
        expect(created.ok).toBe(true)
        if (!created.ok) return
        expect(created.job.executionMode).toBe("single-agent")

        const s1 = LaptopStages.startStage("multi-hour-audit", "scan", "agent-run-1")
        expect(s1.ok).toBe(true)
        const conflict = LaptopStages.startStage("multi-hour-audit", "report", "agent-run-2")
        expect(conflict.ok).toBe(false)

        const c1 = LaptopStages.completeStage("multi-hour-audit", "scan", {
          ownerToken: "agent-run-1",
          passed: true,
          summary: "Scanned 12 files",
          handoffContent: "file-list.csv",
        })
        expect(c1.ok).toBe(true)
        const resumed = LaptopStages.resumeJob("multi-hour-audit")
        expect(resumed.found).toBe(true)
        expect(resumed.done).toBe(false)
        expect(resumed.nextStage?.id).toBe("report")
        expect(resumed.nextStage?.inputFiles).toEqual([c1.ok ? c1.handoffFile! : ""])
      } finally {
        if (prevHome === undefined) delete process.env.OPENCODE_HARNESS_HOME
        else process.env.OPENCODE_HARNESS_HOME = prevHome
      }
    }),
  )
})

describe("Phase 5 — I3 & E3: Macro review/parameterize, draft skill admission & self-healing macros", () => {
  it.live("publishes draft skills awaiting /admit, heals one broken step, and retires unreliable macros", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const base = LaptopMacro.parameterize(
        {
          name: "Export Ledger",
          steps: [
            { tool: "laptop_desktop", input: { action: "text", name: "Folder", text: "/work/2026-10" } },
            { tool: "laptop_desktop", input: { action: "act", name: "Export CSV" } },
          ],
        },
        { folder: { literal: "/work/2026-10", defaultValue: "/work/2026-10" } },
      )
      const review = LaptopMacro.reviewDraft(base)
      expect(review.placeholders).toContain("folder")

      // I3: draft skill -> /admit
      const pub = LaptopSkills.publishDraft(base, { rootDir: path.join(dir.path, "skills") })
      expect(pub.ok).toBe(true)
      expect(LaptopSkills.listSkills(path.join(dir.path, "skills")).drafts).toEqual(["export-ledger"])
      const admitted = LaptopSkills.admitDraft("export-ledger", path.join(dir.path, "skills"))
      expect(admitted.ok).toBe(true)
      expect(LaptopSkills.listSkills(path.join(dir.path, "skills")).admitted).toEqual(["export-ledger"])
      expect(readFileSync(admitted.ok ? admitted.skillFile : "", "utf8")).toContain("status: admitted")

      // E3: 0 model calls on happy path; 1 model call when one button changes + v2 proposal
      const happy = yield* LaptopMacro.replayWithHeal(base, { laptop_desktop: () => Effect.succeed("ok") })
      expect(happy.modelCalls).toBe(0)

      const healed = yield* LaptopMacro.replayWithHeal(
        base,
        {
          laptop_desktop: (inp) =>
            (inp as { name?: string }).name === "Export CSV" ? Effect.fail("Button not found") : Effect.succeed("typed"),
        },
        {
          healStep: () =>
            Effect.succeed({
              output: "clicked Export to CSV",
              repairedStep: { tool: "laptop_desktop", input: { action: "act", name: "Export to CSV" } },
            }),
        },
      )
      expect(healed.modelCalls).toBe(1)
      expect(healed.proposedMacro?.version).toBe(2)

      // Auto-retire after 3 consecutive failures
      let m = base
      m = LaptopMacro.recordRun(m, false)
      m = LaptopMacro.recordRun(m, false)
      m = LaptopMacro.recordRun(m, false)
      expect(m.status).toBe("retired")
      expect(LaptopSkills.publishDraft(m, { rootDir: path.join(dir.path, "skills") }).ok).toBe(false)
      const retiredErr = yield* LaptopMacro.replayWithHeal(m, { laptop_desktop: () => Effect.succeed("ok") }).pipe(Effect.flip)
      expect(retiredErr.message).toContain("retired")
    }),
  )
})

describe("Phase 5 — C2, I7, B2 & H8: Video encoding, local telemetry, portal safety & voice approval gate", () => {
  it.live("derives local telemetry showing weakest task types and layer counts from audit log (I7)", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const logFile = path.join(dir.path, "audit.jsonl")
      yield* LaptopAudit.append(
        { at: "2026-12-07T00:00:00Z", sessionID: "s1", taskID: "t1", stepID: "1", tool: "shell", passed: true, durationMs: 10, costUsd: 0.01, taskType: "file-organization", layer: "L1" },
        { file: logFile },
      )
      yield* LaptopAudit.append(
        { at: "2026-12-07T00:01:00Z", sessionID: "s1", taskID: "t2", stepID: "1", tool: "laptop_desktop", passed: false, durationMs: 30, costUsd: 0.12, taskType: "data-entry-forms", layer: "L2" },
        { file: logFile },
      )
      yield* LaptopAudit.append(
        { at: "2026-12-07T00:02:00Z", sessionID: "s1", taskID: "t3", stepID: "1", tool: "laptop_desktop", passed: true, durationMs: 25, costUsd: 0.1, taskType: "data-entry-forms", layer: "L2" },
        { file: logFile },
      )
      const telemetry = yield* LaptopAudit.computeTelemetry({ file: logFile })
      expect(telemetry.totalTasks).toBe(3)
      expect(telemetry.weakestTaskTypes[0]!.taskType).toBe("data-entry-forms")
      expect(telemetry.weakestTaskTypes[0]!.successRate).toBe(0.5)
      expect(telemetry.layerCounts.L1).toBe(1)
      expect(telemetry.layerCounts.L2).toBe(2)
    }),
  )

  it.live("handles RemoteDesktop portal consent outcomes, timeouts, panic gating & real-only target (B2)", () =>
    Effect.gen(function* () {
      const granted = yield* LaptopPortal.openSession({
        runner: () => Effect.succeed(JSON.stringify({ status: "granted", sessionHandle: "/org/session/1", devices: 3, restoreToken: "tok-1", eisSupported: true })),
      })
      expect(granted.status).toBe("granted")
      const dismissed = yield* LaptopPortal.openSession({
        runner: () => Effect.succeed(JSON.stringify({ status: "dismissed", reason: "User cancelled" })),
      })
      expect(dismissed.status).toBe("dismissed")
      const timedOut = yield* LaptopPortal.openSession({
        runner: () => Effect.succeed(JSON.stringify({ status: "timeout", reason: "Timed out" })),
      })
      expect(timedOut.status).toBe("timeout")

      // Input driver selection: portal only for real Wayland seat, never for virtual desktops
      const realWayland = LaptopInput.available({ XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-1" }, { virtual: false, portalReady: true })
      const virtWayland = LaptopInput.available({ XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "opencode-virtual" }, { virtual: true, portalReady: true })
      expect(realWayland[0]).toBe("portal")
      expect(virtWayland).not.toContain("portal")
      expect(LaptopInput.driverTarget("portal")).toBe("real")

      // Panic blocks portal immediately
      const dir = yield* tmpdirScoped()
      const prevHome = process.env.OPENCODE_HARNESS_HOME
      process.env.OPENCODE_HARNESS_HOME = dir.path
      try {
        yield* LaptopPanic.engage("test panic")
        const blocked = yield* LaptopPortal.openSession({
          runner: () => Effect.succeed(JSON.stringify({ status: "granted" })),
        })
        expect(blocked.status).toBe("blocked_by_panic")
        yield* LaptopPanic.clear()
      } finally {
        if (prevHome === undefined) delete process.env.OPENCODE_HARNESS_HOME
        else process.env.OPENCODE_HARNESS_HOME = prevHome
      }
    }),
  )

  it.live("encodes real still frames to playable WebM when ffmpeg is available (C2) and gates voice approvals (H8)", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      if (LaptopVision.which("ffmpeg")) {
        const f1 = path.join(dir.path, "f1.png")
        const f2 = path.join(dir.path, "f2.png")
        writeFileSync(f1, solidPng(64, 48, 30, 60, 120))
        writeFileSync(f2, solidPng(64, 48, 120, 60, 30))
        const webm = path.join(dir.path, "session.webm")
        const rec = yield* LaptopVideo.encodeFramesToWebm([f1, f2], webm, { fps: 2 })
        expect(rec.playable).toBe(true)
        expect(rec.frames).toBe(2)
        expect(rec.sizeBytes).toBeGreaterThan(32)
      }

      // H8: voice probe, pw-record argument plan & approval gate enforcement
      expect(LaptopSpeech.recordArgs("pw-record", "/tmp/a.wav", 4, "mic1")).toContain("--target=mic1")
      const probe = yield* LaptopVoice.probeVoice({ wakeWord: "hey laptop" })
      expect(probe.whisperModelConfigured).toBe(false)

      // Prove voice approval gate blocks denied spoken commands and surfaces risk classes
      const fakeBinDir = path.join(dir.path, "voice-bin")
      mkdirSync(fakeBinDir, { recursive: true })
      const fakeWav = path.join(dir.path, "dummy-whisper.ggml")
      writeFileSync(fakeWav, "model")
      // Produce a valid non-silent 16-bit PCM WAV (>SILENCE peak) via fake parecord + fake whisper-cli
      makeFakeBin(
        fakeBinDir,
        "parecord",
        `out=""; for a in "$@"; do out="$a"; done; python3 -c 'import struct,sys; f=open(sys.argv[1],"wb"); f.write(b"RIFF"+struct.pack("<I",100)+b"WAVEfmt "+struct.pack("<IHHIIHH",16,1,1,16000,32000,2,16)+b"data"+struct.pack("<I",64)+struct.pack("<32h",*([5000,-5000]*16)))' "$out"`,
      )
      makeFakeBin(fakeBinDir, "whisper-cli", `printf '[00:00:00.000 --> 00:00:02.000]  hey laptop sudo rm -rf /tmp/test\\n'`)
      const prevPath = process.env.PATH
      process.env.PATH = `${fakeBinDir}:${prevPath ?? ""}`
      try {
        const prompted: string[] = []
        const seenRisks: string[][] = []
        const loop = yield* LaptopVoice.make({
          config: () => ({ wakeWord: "hey laptop", whisperModel: fakeWav, source: "fake-mic" }),
          approve: ({ risky }) =>
            Effect.sync(() => {
              seenRisks.push([...risky])
              return false
            }),
          prompt: (_sid, text) =>
            Effect.sync(() => {
              prompted.push(text)
            }),
        })
        const verdict = yield* loop.step("ses_voice_1")
        expect(verdict).toBe("denied")
        expect(prompted).toHaveLength(0)
        expect(seenRisks[0]).toContain("sudo_privilege")
      } finally {
        process.env.PATH = prevPath
      }
    }),
  )

  it.live("runs full 29-task personal benchmark (I1 + Phase 5 Exit Test) with 100% pass rate and zero regressions", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const baseline = path.join(dir.path, "bench-baseline.json")
      const run1 = yield* runBenchmark(PERSONAL_BENCHMARK_TASKS, { baselineFile: baseline })
      const run2 = yield* runBenchmark(PERSONAL_BENCHMARK_TASKS, { baselineFile: baseline })
      expect(run1.report.total).toBe(29)
      expect(run1.report.passed).toBe(29)
      expect(run2.comparison?.hasRegression).toBe(false)
      expect(formatScoreTable(run2.report, run2.comparison)).toContain("29/29 passed")
    }),
  )
})
