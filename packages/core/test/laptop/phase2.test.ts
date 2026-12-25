import { describe, expect } from "bun:test"
import { existsSync } from "fs"
import fs from "node:fs/promises"
import path from "path"
import { LaptopAudit } from "@opencode/core/orchestration/laptop/audit"
import { LaptopDaemon } from "@opencode/core/orchestration/laptop/daemon"
import { LaptopHandoff } from "@opencode/core/orchestration/laptop/handoff"
import { LaptopPanic } from "@opencode/core/orchestration/laptop/panic"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { LaptopSettings } from "@opencode/core/orchestration/laptop/settings"
import { LaptopTriggers } from "@opencode/core/orchestration/laptop/triggers"
import { LaptopVirtual } from "@opencode/core/orchestration/laptop/virtual"
import { LaptopWorkspace } from "@opencode/core/orchestration/laptop/workspace"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Duration, Effect, Layer, Ref, Schedule } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

const it = testEffect(Layer.empty)

const waitForCondition = (check: () => Effect.Effect<boolean>, timeoutMs = 4000) =>
  Effect.gen(function* () {
    const deadline = Date.now() + timeoutMs
    yield* Effect.suspend(() =>
      check().pipe(
        Effect.flatMap((ok) =>
          ok ? Effect.void : Date.now() >= deadline ? Effect.fail("timeout") : Effect.fail("retry"),
        ),
      ),
    ).pipe(
      Effect.retry({
        schedule: Schedule.spaced(Duration.millis(20)),
        while: (err) => err === "retry",
      }),
      Effect.orDie,
    )
  })

describe("Phase 2 — F9: Structured logs (audit.ts)", () => {
  it.live("writes redacted JSONL with shared IDs, rotates by size, and diagnoses failed tasks from the log alone", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const file = path.join(dir.path, "audit.jsonl")
      const fakeEnv = {
        OPENAI_API_KEY: "sk-proj-supersecretvalue1234567890",
        MY_DB_PASSWORD: "hunter2-super-secret",
      }

      // Append enough records to force rotation with small maxBytes.
      for (let i = 1; i <= 5; i += 1) {
        yield* LaptopAudit.append(
          {
            at: new Date(1700000000000 + i * 1000).toISOString(),
            sessionID: "ses_audit_1",
            runID: "run_99",
            taskID: "bench_invoice_export",
            stepID: `step-${i}`,
            workspaceID: "ws_alpha",
            tool: i === 4 ? "laptop_input" : "laptop_desktop",
            action: i === 4 ? "click" : "act",
            expected: `step ${i} succeeded`,
            observed:
              i === 4
                ? "Bearer eyJhbGciOiJIUzI1NiJ9.abcdef1234567890 failed with sk-proj-supersecretvalue1234567890 and hunter2-super-secret"
                : `step ${i} ok`,
            passed: i !== 4,
            ...(i === 4 ? { failureClass: "no_effect" as const } : {}),
            durationMs: 120 * i,
            tokens: 500 * i,
            costUsd: 0.002 * i,
            ...(i === 4 ? { evidenceFrames: ["/tmp/before.png", "/tmp/after.png"] } : {}),
          },
          { file, maxBytes: 420, maxFiles: 5, env: fakeEnv, extraSecrets: ["custom-inline-secret"] },
        )
      }

      // Verify size-based rotation actually produced rotated files.
      expect(existsSync(`${file}.1`)).toBe(true)

      // Verify secrets never hit disk in active or rotated files.
      const filesOnDisk = [file, `${file}.1`, `${file}.2`, `${file}.3`, `${file}.4`, `${file}.5`].filter(existsSync)
      const rawAll = yield* Effect.promise(async () =>
        (await Promise.all(filesOnDisk.map((candidate) => fs.readFile(candidate, "utf8")))).join("\n"),
      )
      expect(rawAll).not.toContain("sk-proj-supersecretvalue1234567890")
      expect(rawAll).not.toContain("hunter2-super-secret")
      expect(rawAll).not.toContain("eyJhbGciOiJIUzI1NiJ9")
      expect(rawAll).toContain("{{SECRET_OPENAI_API_KEY}}")
      expect(rawAll).toContain("{{SECRET_MY_DB_PASSWORD}}")
      expect(rawAll).toContain("{{SECRET_REDACTED}}")

      // Verify readAll and query across rotations return all 5 steps in chronological order.
      const all = yield* LaptopAudit.readAll(file, 5)
      expect(all.map((r) => r.stepID)).toEqual(["step-1", "step-2", "step-3", "step-4", "step-5"])
      expect(all[0]).toMatchObject({ sessionID: "ses_audit_1", runID: "run_99", workspaceID: "ws_alpha" })

      // Verify diagnoseTask diagnoses the failure solely from the audit log.
      const diagnosis = yield* LaptopAudit.diagnoseTask("bench_invoice_export", { file, maxFiles: 5 })
      expect(diagnosis.found).toBe(true)
      expect(diagnosis.totalSteps).toBe(5)
      expect(diagnosis.passedSteps).toBe(4)
      expect(diagnosis.failedSteps).toBe(1)
      expect(diagnosis.failureClasses).toEqual({ no_effect: 1 })
      expect(diagnosis.lastFailure?.stepID).toBe("step-4")
      expect(diagnosis.summary).toContain("step-4")
      expect(diagnosis.summary).toContain("no_effect")
      expect(diagnosis.totalDurationMs).toBe(120 * 15)
      expect(diagnosis.totalTokens).toBe(500 * 15)
    }),
  )
})

describe("Phase 2 — F4: Budgets and hard stops", () => {
  it.live("emits soft warning at 80% and hard stop at 100% naming the exact exceeded limit", () =>
    Effect.sync(() => {
      const started = 1_000_000
      let budget = LaptopTriggers.createBudget(
        { maxSteps: 10, maxTokens: 10_000, maxCostUsd: 1.0, maxDurationMs: 60_000, maxConsecutiveFailures: 3, warnRatio: 0.8 },
        started,
      )
      budget = LaptopTriggers.recordBudgetUsage(budget, { steps: 8, tokens: 4_000, costUsd: 0.4, passed: true }, started + 10_000)
      const warn = LaptopTriggers.evaluateBudget(budget, started + 10_000)
      expect(warn.ok).toBe(true)
      expect(warn.stopped).toBe(false)
      expect(warn.warnings.map((w) => w.limit)).toEqual(["steps"])
      expect(warn.warnings[0]?.message).toContain("80%")

      // Exceed steps limit -> hard stop naming steps.
      const stepHit = LaptopTriggers.evaluateBudget(
        LaptopTriggers.recordBudgetUsage(budget, { steps: 2, passed: true }, started + 12_000),
        started + 12_000,
      )
      expect(stepHit.stopped).toBe(true)
      expect(stepHit.exceededLimit).toBe("steps")
      expect(stepHit.reason).toContain("steps")
      expect(LaptopTriggers.formatBudgetReport(stepHit)).toContain("STOPPED (steps)")

      // Exceed cost limit -> hard stop naming cost.
      const costHit = LaptopTriggers.evaluateBudget(
        LaptopTriggers.recordBudgetUsage(budget, { costUsd: 0.65, passed: true }, started + 12_000),
        started + 12_000,
      )
      expect(costHit.stopped).toBe(true)
      expect(costHit.exceededLimit).toBe("cost")
      expect(costHit.reason).toContain("cost")

      // Exceed time limit -> hard stop naming time.
      const timeHit = LaptopTriggers.evaluateBudget(budget, started + 65_000)
      expect(timeHit.stopped).toBe(true)
      expect(timeHit.exceededLimit).toBe("time")
      expect(timeHit.reason).toContain("time")

      // Exceed consecutive failures -> hard stop naming consecutive_failures; a pass resets the streak.
      let failing = LaptopTriggers.createBudget({ maxConsecutiveFailures: 2 }, started)
      failing = LaptopTriggers.recordBudgetUsage(failing, { steps: 1, passed: false }, started + 100)
      failing = LaptopTriggers.recordBudgetUsage(failing, { steps: 1, passed: true }, started + 200)
      expect(LaptopTriggers.evaluateBudget(failing, started + 200).stopped).toBe(false)
      failing = LaptopTriggers.recordBudgetUsage(failing, { steps: 1, passed: false }, started + 300)
      failing = LaptopTriggers.recordBudgetUsage(failing, { steps: 1, passed: false }, started + 400)
      const failHit = LaptopTriggers.evaluateBudget(failing, started + 400)
      expect(failHit.stopped).toBe(true)
      expect(failHit.exceededLimit).toBe("consecutive_failures")
      expect(failHit.reason).toContain("consecutive_failures")
    }),
  )

  it.live("settings read experimental.laptop.budgets and quiet_hours, and plugin enforces max_steps hard stop", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
            laptop: {
              budgets: { max_steps: 2, max_cost_usd: 1.5, warn_ratio: 0.75 },
              quiet_hours: { start: "22:00", end: "07:00" },
            },
          })
          // Auto-approve laptop permissions in this test.
          const unsub = yield* h.bus.listen((event) => {
            if (event.type !== Permission.Event.Asked.type) return Effect.void
            const request = event.data as { id: never }
            return h.permissions.reply({ requestID: request.id, reply: "always" }).pipe(Effect.ignore)
          })
          yield* Effect.addFinalizer(() => unsub)

          const call = (id: string, name: string, input: unknown) =>
            executeTool(h.tools, {
              sessionID: h.caller.id,
              agent: LaptopPlugin.AGENT,
              messageID: SessionMessage.ID.make(`msg_${id}`),
              call: { type: "tool-call", id, name, input },
            })

          const step1 = yield* call("s1", "laptop_plan", {
            action: "create",
            task: "Budgeted task",
            steps: [{ goal: "step one", expectedResult: "done" }],
          })
          expect(step1.status).toBe("completed")

          const step2 = yield* call("s2", "laptop_plan", { action: "status" })
          expect(step2.status).toBe("completed")

          // Third step exceeds max_steps=2 and must hard-stop naming "steps".
          const step3 = yield* call("s3", "laptop_plan", { action: "status" })
          expect(step3.status).toBe("error")
          expect(JSON.stringify(step3)).toContain("steps")

          // Read-only health check remains accessible after budget hard stop and reports the stopped budget (`F8`).
          const healthRes = yield* call("h1", "laptop_trigger", { action: "health", format: "json" })
          expect(healthRes.status).toBe("completed")
          const healthText = JSON.stringify(healthRes)
          expect(healthText).toContain("Budgeted task")
          expect(healthText).toContain("steps")
        }),
      )
      expect(LaptopSettings.DEFAULTS.maxSteps).toBe(100)
    }),
  )
})

describe("Phase 2 — F6: Task queue, priority and quiet hours", () => {
  it.live("runs tasks in priority order, enforces one running task per workspace, and respects quiet hours", () =>
    Effect.sync(() => {
      // Quiet hours overnight wrap-around 22:00..07:00
      const quiet = { start: "22:00", end: "07:00" }
      expect(LaptopTriggers.isQuietHours(new Date(2026, 11, 7, 23, 30), quiet)).toBe(true)
      expect(LaptopTriggers.isQuietHours(new Date(2026, 11, 7, 6, 59), quiet)).toBe(true)
      expect(LaptopTriggers.isQuietHours(new Date(2026, 11, 7, 7, 0), quiet)).toBe(false)
      expect(LaptopTriggers.isQuietHours(new Date(2026, 11, 7, 14, 0), quiet)).toBe(false)

      // Priority ordering + one running task per workspace
      let q = LaptopTriggers.createQueue()
      q = LaptopTriggers.enqueueTask(q, { id: "low-1", workspaceId: "ws1", prompt: "low", priority: "low", enqueuedAt: 1 })
      q = LaptopTriggers.enqueueTask(q, { id: "norm-1", workspaceId: "ws1", prompt: "norm", priority: "normal", enqueuedAt: 2 })
      q = LaptopTriggers.enqueueTask(q, { id: "high-1", workspaceId: "ws1", prompt: "high", priority: "high", enqueuedAt: 3 })
      q = LaptopTriggers.enqueueTask(q, { id: "ws2-1", workspaceId: "ws2", prompt: "other ws", priority: "normal", enqueuedAt: 4 })

      const daytime = new Date(2026, 11, 7, 14, 0)
      // During quiet hours, non-urgent tasks defer.
      const nighttime = new Date(2026, 11, 7, 23, 30)
      const deferred = LaptopTriggers.dequeueNextTask(q, { now: nighttime, quietHours: quiet })
      expect(deferred.task).toBeUndefined()
      expect(deferred.deferredReason).toBe("quiet_hours")

      // Urgent task still runs during quiet hours if allowed.
      const qWithUrgent = LaptopTriggers.enqueueTask(q, {
        id: "urgent-1",
        workspaceId: "ws1",
        prompt: "urgent",
        priority: "urgent",
        enqueuedAt: 5,
      })
      const urgentOut = LaptopTriggers.dequeueNextTask(qWithUrgent, { now: nighttime, quietHours: quiet })
      expect(urgentOut.task?.id).toBe("urgent-1")

      // Daytime: high-1 runs first on ws1; ws1 is then busy, so ws2-1 runs next; then ws1 waits until high-1 completes.
      const d1 = LaptopTriggers.dequeueNextTask(q, { now: daytime, quietHours: quiet })
      expect(d1.task?.id).toBe("high-1")
      const d2 = LaptopTriggers.dequeueNextTask(d1.state, { now: daytime, quietHours: quiet })
      expect(d2.task?.id).toBe("ws2-1")
      const d3 = LaptopTriggers.dequeueNextTask(d2.state, { now: daytime, quietHours: quiet })
      expect(d3.task).toBeUndefined()
      expect(d3.deferredReason).toBe("workspace_busy")

      const afterDone = LaptopTriggers.completeTask(d3.state, "high-1", "completed")
      const d4 = LaptopTriggers.dequeueNextTask(afterDone, { now: daytime, quietHours: quiet })
      expect(d4.task?.id).toBe("norm-1")
    }),
  )

  it.live("daemon ticks defer work during quiet hours without waking the model", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR)
      const now = new Date()
      const startHour = String((now.getHours() + 23) % 24).padStart(2, "0")
      const endHour = String((now.getHours() + 2) % 24).padStart(2, "0")
      const daemon = yield* LaptopDaemon.make(h.sessions, () => ({
        maxWakes: 5,
        quietHours: { start: `${startHour}:00`, end: `${endHour}:00` },
      }))
      yield* daemon.start(h.caller.id, [{ id: "check-now", every: Duration.hours(1), check: "echo work", prompt: "do work" }])
      const ticks = yield* daemon.tickAll().pipe(
        Effect.provideService(LaptopDaemon.Checker, () => Effect.succeed({ ok: true, output: "new item" })),
      )
      expect(ticks[0]).toMatchObject({ trigger: "check-now", woke: false, detail: "quiet_hours" })
      yield* daemon.stop()
    }),
  )
})

describe("Phase 2 — F2: Independent supervisor & watchdog", () => {
  it.live("detects a frozen (SIGSTOP) child process without its help, kills and restarts it, then releases resources", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const hbFile = path.join(dir.path, "heartbeat.json")
      const releasedReasons = yield* Ref.make<ReadonlyArray<string>>([])
      const spawnedPids = yield* Ref.make<ReadonlyArray<number>>([])

      // Spawn a real node/bun child that writes heartbeats every 40ms until frozen or killed.
      const script = [
        `const fs = require("fs");`,
        `const file = process.argv[1];`,
        `const attempt = Number(process.argv[2]);`,
        `let step = 0;`,
        `const beat = () => {`,
        `  step += 1;`,
        `  const status = attempt >= 2 && step >= 2 ? "completed" : "running";`,
        `  fs.writeFileSync(file + ".tmp", JSON.stringify({ taskID: "t_watch", sessionID: "ses_w", step, at: Date.now(), pid: process.pid, status }));`,
        `  fs.renameSync(file + ".tmp", file);`,
        `  if (status === "completed") process.exit(0);`,
        `};`,
        `beat();`,
        `setInterval(beat, 40);`,
      ].join("\n")

      const supervisor = yield* LaptopDaemon.createSupervisor({
        heartbeatFile: hbFile,
        heartbeatTimeoutMs: 250,
        pollIntervalMs: 35,
        maxRestarts: 2,
        spawnAgent: (attempt) =>
          LaptopDaemon.spawnChildAgent("bun", ["-e", script, hbFile, String(attempt)]).pipe(
            Effect.tap((agent) => Ref.update(spawnedPids, (pids) => [...pids, agent.pid])),
          ),
        onReleaseResources: (reason) => Ref.update(releasedReasons, (list) => [...list, reason]),
      })

      yield* supervisor.start()
      // Wait for attempt 1 to write at least one heartbeat.
      yield* waitForCondition(() =>
        LaptopDaemon.readHeartbeat(hbFile).pipe(Effect.map((hb) => hb !== undefined && hb.step >= 1)),
      )
      const pid1 = (yield* Ref.get(spawnedPids))[0]!
      expect(LaptopVirtual.isPidAlive(pid1)).toBe(true)

      // Freeze attempt 1 with SIGSTOP: it cannot send any message or handle SIGTERM!
      process.kill(pid1, "SIGSTOP")

      // Supervisor must independently detect the hang within heartbeatTimeoutMs, SIGKILL pid1,
      // spawn attempt 2, let attempt 2 complete cleanly, and release resources.
      const finalStatus = yield* supervisor.waitForExit()
      expect(finalStatus.state).toBe("stopped")
      expect(finalStatus.stopReason).toBe("completed")
      expect(finalStatus.restarts).toBe(1)
      expect(finalStatus.attempts).toBe(2)
      expect(finalStatus.resourcesReleased).toBe(true)
      expect(finalStatus.events.some((event) => event.kind === "hang_detected")).toBe(true)
      expect(finalStatus.events.some((event) => event.kind === "restarted")).toBe(true)
      expect(LaptopVirtual.isPidAlive(pid1)).toBe(false)
      expect(yield* Ref.get(releasedReasons)).toEqual(["completed"])
    }),
  )

  it.live("enforces panic kill switch and budget hard stop immediately and releases resources", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const home = yield* tmpdirScoped()
      const hbFile = path.join(dir.path, "hb-budget.json")
      const released = yield* Ref.make<ReadonlyArray<string>>([])

      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const sup = yield* LaptopDaemon.createSupervisor({
            heartbeatFile: hbFile,
            heartbeatTimeoutMs: 5000,
            pollIntervalMs: 30,
            maxRestarts: 1,
            budget: { maxSteps: 2 },
            spawnAgent: () => LaptopDaemon.spawnChildAgent("sleep", ["30"]),
            onReleaseResources: (reason) => Ref.update(released, (list) => [...list, reason]),
          })
          yield* sup.start()
          const st1 = yield* sup.status()
          const pid = st1.agentPid!
          expect(LaptopVirtual.isPidAlive(pid)).toBe(true)

          yield* sup.recordStep({ steps: 1, passed: true })
          const verdict = yield* sup.recordStep({ steps: 1, passed: true })
          expect(verdict.stopped).toBe(true)
          expect(verdict.exceededLimit).toBe("steps")

          const finalSt = yield* sup.waitForExit()
          expect(finalSt.resourcesReleased).toBe(true)
          expect(finalSt.stopReason).toContain("steps")
          expect(LaptopVirtual.isPidAlive(pid)).toBe(false)
          expect((yield* Ref.get(released)).length).toBe(1)

          // Now verify LaptopPanic stops supervisor immediately and releases resources.
          const panicReleased = yield* Ref.make<ReadonlyArray<string>>([])
          const sup2 = yield* LaptopDaemon.createSupervisor({
            heartbeatFile: path.join(dir.path, "hb-panic.json"),
            heartbeatTimeoutMs: 5000,
            pollIntervalMs: 30,
            spawnAgent: () => LaptopDaemon.spawnChildAgent("sleep", ["30"]),
            onReleaseResources: (reason) => Ref.update(panicReleased, (list) => [...list, reason]),
          })
          yield* sup2.start()
          const pid2 = (yield* sup2.status()).agentPid!
          yield* LaptopPanic.engage("test-panic")
          const panicFinal = yield* sup2.waitForExit()
          yield* LaptopPanic.clear()
          expect(panicFinal.stopReason).toBe("panic")
          expect(panicFinal.resourcesReleased).toBe(true)
          expect(LaptopVirtual.isPidAlive(pid2)).toBe(false)
          expect(yield* Ref.get(panicReleased)).toEqual(["panic"])
        }),
      )
    }),
  )
})

describe("Phase 2 — A4: Persistent workspace records and orphan reaping", () => {
  it.live("reaps stale/dead workspace records and cleans stale sockets while preserving live records", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const staleSocket = path.join(dir.path, "stale.sock")
      yield* Effect.promise(() => fs.writeFile(staleSocket, "stale"))

      const deadRecord: LaptopWorkspace.WorkspaceRecord = {
        id: "ws_dead_1",
        backend: "nested-kwin",
        virtualBackend: "kwin",
        pid: 999_999_991,
        busPids: [],
        socket: "stale.sock",
        socketPath: staleSocket,
        stateDir: path.join(dir.path, "ws_dead_1"),
        size: "1280x800",
        scale: 1,
        displayEnv: { WAYLAND_DISPLAY: "stale.sock" },
        appPids: [],
        profile: "workspace",
        networkPolicy: "allowlist",
        createdAt: Date.now() - 10_000,
        updatedAt: Date.now() - 10_000,
      }
      const liveSocket = path.join(dir.path, "live.sock")
      yield* Effect.promise(() => fs.writeFile(liveSocket, "live"))
      const liveRecord: LaptopWorkspace.WorkspaceRecord = {
        ...deadRecord,
        id: "ws_live_1",
        pid: process.pid,
        socket: "live.sock",
        socketPath: liveSocket,
        stateDir: path.join(dir.path, "ws_live_1"),
      }

      LaptopWorkspace.saveRecord(dir.path, deadRecord)
      LaptopWorkspace.saveRecord(dir.path, liveRecord)

      const report = yield* LaptopWorkspace.reapOrphans(dir.path)
      expect(report.reapedIds).toEqual(["ws_dead_1"])
      expect(report.liveIds).toEqual(["ws_live_1"])
      expect(report.cleanedSockets).toEqual([staleSocket])
      expect(existsSync(staleSocket)).toBe(false)
      expect(LaptopWorkspace.readRecord(dir.path, "ws_dead_1")).toBeUndefined()
      expect(LaptopWorkspace.readRecord(dir.path, "ws_live_1")?.pid).toBe(process.pid)
    }),
  )
})

describe("Phase 2 — F7: Resource caps (sandbox.ts)", () => {
  it.live("builds valid systemd-run scope args and parses systemctl show output", () =>
    Effect.sync(() => {
      const args = LaptopSandbox.buildScopeArgs("opencode-ws-1", { memoryMaxMb: 256, cpuQuotaPercent: 150, tasksMax: 64 }, "kwin_wayland", ["--virtual"])
      expect(args).toContain("--user")
      expect(args).toContain("--scope")
      expect(args).toContain("--unit=opencode-ws-1.scope")
      expect(args).toContain("MemoryMax=256M")
      expect(args).toContain("MemorySwapMax=0")
      expect(args).toContain("CPUQuota=150%")
      expect(args).toContain("TasksMax=64")
      expect(args.slice(-2)).toEqual(["kwin_wayland", "--virtual"])
      expect(LaptopSandbox.validUnitName("opencode-ws_1.test")).toBe(true)
      expect(LaptopSandbox.validUnitName("bad/unit name")).toBe(false)

      const parsed = LaptopSandbox.parseScopeShow(
        "opencode-ws-1",
        "ActiveState=failed\nSubState=failed\nMemoryCurrent=67108864\nCPUUsageNSec=123456789\nTasksCurrent=3\nResult=oom-kill\n",
      )
      expect(parsed).toEqual({
        unit: "opencode-ws-1.scope",
        activeState: "failed",
        subState: "failed",
        memoryBytes: 67108864,
        cpuUsageNs: 123456789,
        tasksCurrent: 3,
        result: "oom-kill",
        oomKilled: true,
      })
    }),
  )
})

describe("Phase 2 — F5 & F8: Sleep inhibitor helpers, systemd user unit, suspend detection & health format", () => {
  it.live("parses systemd-inhibit output, builds a valid user service unit, detects suspend jumps and formats health", () =>
    Effect.sync(() => {
      const sample = [
        "opencode-laptop 1000 person 4242 systemd-inhibit sleep:idle Running nightly invoice task block",
        "PowerDevil      1000 person 1286 org_kde_powerde handle-lid-switch KDE handles power events block",
      ].join("\n")
      const entries = LaptopHandoff.parseInhibitors(sample)
      expect(entries).toHaveLength(2)
      expect(entries[0]).toMatchObject({
        who: "opencode-laptop",
        pid: 4242,
        what: "sleep:idle",
        why: "Running nightly invoice task",
        mode: "block",
      })

      const unit = LaptopHandoff.userServiceUnit({ execStart: "/usr/local/bin/opencode laptop supervisor" })
      expect(unit.installPath).toBe("~/.config/systemd/user/opencode-laptop-supervisor.service")
      expect(unit.content).toContain("ExecStart=/usr/local/bin/opencode laptop supervisor")
      expect(unit.content).toContain("Restart=on-failure")
      expect(unit.content).toContain("WantedBy=default.target")

      expect(LaptopHandoff.detectSuspendResume(1000, 1100, 100).suspended).toBe(false)
      expect(LaptopHandoff.detectSuspendResume(1000, 35_000, 100).suspended).toBe(true)

      const budget = LaptopTriggers.evaluateBudget(
        LaptopTriggers.recordBudgetUsage(LaptopTriggers.createBudget({ maxSteps: 10 }, 1000), { steps: 3, tokens: 1200, costUsd: 0.04, passed: true }, 6000),
        6000,
      )
      const health = LaptopDaemon.buildHealthReport({
        daemon: { running: true, triggers: ["inbox"], ticks: [] },
        activeTask: { taskID: "task_invoices", step: 3, startedAt: 1000 },
        workspace: { id: "ws_1", backend: "nested-kwin", alive: true, pid: 1234 },
        budget,
        heartbeat: { taskID: "task_invoices", sessionID: "ses_1", step: 3, at: 5500, pid: 1234, status: "running" },
        heartbeatTimeoutMs: 5000,
        sleepInhibitor: { active: true, why: "Running task_invoices" },
        now: 6000,
      })
      const formatted = LaptopDaemon.formatHealthReport(health)
      expect(formatted).toContain("task=task_invoices step=3")
      expect(formatted).toContain("workspace=ws_1 (nested-kwin, pid=1234, alive=true)")
      expect(formatted).toContain("steps=3/10")
      expect(formatted).toContain("heartbeat=running age=500ms")
      expect(formatted).toContain("inhibitor=active (Running task_invoices)")
    }),
  )
})
