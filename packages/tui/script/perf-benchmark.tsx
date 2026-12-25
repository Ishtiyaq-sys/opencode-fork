#!/usr/bin/env bun
/**
 * Reproducible production-candidate performance benchmark.
 * Run from `packages/tui`: `bun run script/perf-benchmark.tsx`
 * Measures all 6 local runtime performance budgets on the real OpenTUI renderer and PromptAssembler.
 */
import { createHash } from "node:crypto"
import os from "node:os"
import path from "node:path"
import { createTestRenderer } from "@opentui/core/testing"
import { testRender } from "@opentui/solid"
import { RGBA } from "@opentui/core"
import { Effect, FileSystem } from "effect"
import { Global } from "@opencode/util/global"
import type { SessionMessageInfo } from "@opencode/client"
import { allocateBudget } from "../../core/src/session/prompt-assembler"
import { BUDGETS, clampVisualFps, perfTracker } from "../src/util/perf-budget"
import { measureEventLoop } from "../src/feature-plugins/system/perf"
import { Behavior, Companion } from "../src/component/companion"
import { Nexus } from "../src/component/nexus"
import { companionSnapshot } from "../src/companion/snapshot"
import { nexusSnapshot } from "../src/companion/nexus"
import { createAppFixture } from "../test/fixture/app"
import { createEventStream, createFetch, directory, json } from "../test/fixture/tui-client"
import { tmpdir } from "../test/fixture/fixture"

const repoRoot = path.resolve(import.meta.dir, "../../..")
const candidateBin = process.env.OPENCODE_CANDIDATE_BIN ?? "/tmp/opencode-candidate-isolated/bin/opencode"

function percentile(values: ReadonlyArray<number>, p: number): number {
  if (values.length === 0) return 0
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0
}

async function sha256File(filePath: string): Promise<string | undefined> {
  const file = Bun.file(filePath)
  if (!(await file.exists())) return undefined
  return createHash("sha256").update(new Uint8Array(await file.arrayBuffer())).digest("hex")
}

async function runCmd(cmd: string[], cwd = repoRoot) {
  const proc = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" })
  const out = await new Response(proc.stdout).text()
  await proc.exited
  return out.trim()
}

// 1. Environment & candidate metadata
const commit = await runCmd(["git", "rev-parse", "HEAD"])
const branch = await runCmd(["git", "rev-parse", "--abbrev-ref", "HEAD"])
const candidateSha = await sha256File(candidateBin)
const candidateVersion = candidateSha ? await runCmd([candidateBin, "--version"]) : "unavailable"

// 2. Measure Home first paint (1 cold import + 5 warm runs) & Input latency (20 keypresses)
const homePaintWarmMs: number[] = []
let homePaintColdMs = 0
const inputLatenciesMs: number[] = []

for (let runIdx = 0; runIdx < 6; runIdx++) {
  perfTracker.reset()
  await using app = await createAppFixture({
    width: 120,
    height: 36,
    fetch: async () => undefined,
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  const firstPaint = perfTracker.snapshot().homeFirstPaintMs ?? 0
  if (runIdx === 0) homePaintColdMs = firstPaint
  if (runIdx > 0) homePaintWarmMs.push(firstPaint)

  if (runIdx === 1) {
    for (let k = 0; k < 20; k++) {
      const t0 = performance.now()
      app.mockInput.pressKey("a")
      await app.renderOnce()
      inputLatenciesMs.push(performance.now() - t0)
    }
  }
}

// 3. Measure 2-second event loop lag, CPU, RSS
const loopSample = await measureEventLoop(2_000)

// 4. Measure Event-to-screen latency & 2,000-message chat smoothness
perfTracker.reset()
let chat2kMountMs = 0
let chat2kMountedRows = 0
let chat2kTotalMessages = 0
const eventLatenciesMs: number[] = []

{
  await using state = await tmpdir()
  const setup = await createTestRenderer({ width: 120, height: 36, kittyKeyboard: true, targetFps: 60 })
  await setup.renderer.setupTerminal()
  setup.renderer.start()
  const session = {
    id: "ses_bench_2000",
    title: "2000 msg perf benchmark",
    projectID: "proj_bench",
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const model = { providerID: "fixture", id: "fixture" }
  const messages: SessionMessageInfo[] = Array.from({ length: 1_000 }, (_, index) => [
    { type: "user" as const, id: `u-${index}`, text: `Message ${index}`, time: { created: index * 10 } },
    {
      type: "assistant" as const,
      id: `a-${index}`,
      agent: "build",
      model,
      finish: "stop" as const,
      time: { created: index * 10 + 1, completed: index * 10 + 2 },
      content: [{ type: "text" as const, text: `Reply ${index}` }],
    },
  ]).flat()
  const stream = createEventStream()
  const calls = createFetch((url) => {
    if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
    if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
    if (url.pathname === `/api/session/${session.id}/message`) return json({ data: messages.toReversed(), cursor: {} })
    if (url.pathname === `/api/session/${session.id}/inbox` || url.pathname === `/api/session/${session.id}/permission`)
      return json({ data: [] })
  }, stream)
  const server = Bun.serve({ port: 0, idleTimeout: 0, fetch: (request) => calls.fetch(request) })
  const { run } = await import("../src/app")
  const ready = Promise.withResolvers<void>()
  const tStart = performance.now()
  const task = Effect.runPromise(
    run({
      app: { name: "bench", version: "bench", channel: "bench" },
      server: { endpoint: { url: server.url.toString() } },
      config: {
        get: async () => ({ animations: false, session: { verbosity: "medium" }, tabs: { enabled: false } }),
        update: async () => ({}),
      },
      packages: { prepare: async () => ({ directory: "" }) },
      args: { sessionID: session.id },
      terminalHandoff: async () => ({ renderer: setup.renderer, mode: "dark", complete: ready.resolve }),
      log: () => {},
    }).pipe(Effect.provide(Global.layerWith({ state: state.path })), Effect.provide(FileSystem.layerNoop({}))),
  )

  try {
    await Promise.race([ready.promise, task])
    await setup.waitForFrame((frame) => frame.includes("Message 999"))
    chat2kMountMs = performance.now() - tStart
    const initialChat = perfTracker.snapshot().chat
    chat2kMountedRows = initialChat?.mountedRows ?? 0
    chat2kTotalMessages = initialChat?.totalMessages ?? 0

    for (let i = 0; i < 15; i++) {
      const token = `tok_${i}_`
      const t0 = performance.now()
      stream.emit({
        id: `evt_bench_${i}`,
        created: 100 + i,
        type: "session.text.delta",
        location: { directory },
        data: {
          sessionID: session.id,
          assistantMessageID: "a-999",
          ordinal: 0,
          delta: token,
        },
      })
      await setup.waitForFrame((frame) => frame.includes(token))
      eventLatenciesMs.push(performance.now() - t0)
    }
  } finally {
    setup.renderer.destroy()
    await task
    await server.stop()
  }
}

// 5. Measure visual systems FPS enforcement over 1.2s real time (requesting 20 FPS -> must clamp <= 8 FPS)
perfTracker.reset()
let visualObservedFps = 0
let visualSources: Record<string, number> = {}
{
  const theme = { background: { action: { primary: { base: RGBA.fromHex("#66d9df") } } } }
  const snapshot = companionSnapshot({
    sessionID: "ses_vis_bench",
    revision: 1,
    updated: 0,
    status: "busy",
    activity: { steps: 1 },
    children: [],
    progress: { open: 0, satisfied: 0, waived: 0, parts: [] },
    context: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: { usd: 0 },
    asks: [],
  })
  const nexusSnap = nexusSnapshot(
    {
      run: { id: "orn_bench", callerSessionID: "ses_vis_bench", mission: "bench", route: "hierarchy", timeCreated: 0 },
      nodes: [
        { sessionID: "ses_lead", runID: "orn_bench", parentSessionID: "ses_vis_bench", nodeID: "lead", template: "lead", tier: "frontier", hops: 0, tainted: false, verifierSessionIDs: [], timeCreated: 0 },
        { sessionID: "ses_work", runID: "orn_bench", parentSessionID: "ses_lead", nodeID: "work", template: "worker", tier: "mid", hops: 1, tainted: false, verifierSessionIDs: [], timeCreated: 0 },
      ],
      workOrders: [],
    },
    1,
    { now: 1_000 },
  )
  const app = await testRender(
    () => (
      <box flexDirection="row">
        <Companion sessionID="ses_vis_bench" snapshot={snapshot} settings={{ skin: "Ethereal", fps: 20 }} width={38} height={18} />
        <Behavior behavior="Working" skin="Ethereal" level={3} moving={true} theme={theme} width={24} height={12} />
        <Nexus sessionID="ses_vis_bench" snapshot={nexusSnap} settings={{ view: "Colony", fps: 24 }} width={36} height={18} />
      </box>
    ),
    { width: 110, height: 24 },
  )
  try {
    await app.renderOnce()
    await Bun.sleep(1_200)
    const snap = perfTracker.snapshot()
    visualObservedFps = snap.visual.observedFps
    visualSources = { ...snap.visual.sources }
  } finally {
    app.renderer.destroy()
  }
}

// 6. Measure Adaptive Startup Context Budget across all 4 modes & real provider context windows
const contextMatrix = [
  { mode: "direct" as const, modelContextWindow: 128_000, outputReserve: 8_000, mandatoryTokens: 2_400, skillTokens: 0, workingTokens: 1_800 },
  { mode: "specialized" as const, modelContextWindow: 200_000, outputReserve: 16_000, mandatoryTokens: 2_800, skillTokens: 3_600, workingTokens: 4_200 },
  { mode: "orchestrated" as const, modelContextWindow: 1_048_576, outputReserve: 32_000, mandatoryTokens: 3_200, skillTokens: 5_000, workingTokens: 12_000 },
  { mode: "quality_first" as const, modelContextWindow: 1_048_576, outputReserve: 65_536, mandatoryTokens: 3_500, skillTokens: 6_000, workingTokens: 18_000 },
].map((input) => ({
  mode: input.mode,
  window: input.modelContextWindow,
  outputReserve: input.outputReserve,
  plan: allocateBudget(input),
}))

const report = {
  timestamp: new Date().toISOString(),
  environment: {
    os: `${os.type()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0]?.model ?? "unknown",
    cores: os.cpus().length,
    memoryGb: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
    bunVersion: Bun.version,
    branch,
    commit,
    candidateBin,
    candidateVersion,
    candidateSha256: candidateSha ?? "not-found",
  },
  budgets: {
    inputLatency: {
      target: `< ${BUDGETS.inputLatencyMs} ms`,
      keypressP50Ms: Number(percentile(inputLatenciesMs, 0.5).toFixed(2)),
      keypressP95Ms: Number(percentile(inputLatenciesMs, 0.95).toFixed(2)),
      keypressMaxMs: Number(Math.max(...inputLatenciesMs).toFixed(2)),
      eventLoopLagP95Ms: Number(loopSample.lagP95.toFixed(2)),
      eventLoopLagMaxMs: Number(loopSample.lagMax.toFixed(2)),
      cpuPercent: Number(loopSample.cpu.toFixed(2)),
      rssMb: Number(loopSample.rss.toFixed(1)),
      pass: percentile(inputLatenciesMs, 0.95) < BUDGETS.inputLatencyMs && loopSample.lagP95 < BUDGETS.inputLatencyMs,
    },
    homeFirstPaint: {
      target: `< ${BUDGETS.homeFirstPaintMs} ms`,
      coldImportRunMs: Number(homePaintColdMs.toFixed(2)),
      warmP50Ms: Number(percentile(homePaintWarmMs, 0.5).toFixed(2)),
      warmP95Ms: Number(percentile(homePaintWarmMs, 0.95).toFixed(2)),
      warmMaxMs: Number(Math.max(...homePaintWarmMs).toFixed(2)),
      samples: homePaintWarmMs.map((v) => Number(v.toFixed(2))),
      pass: percentile(homePaintWarmMs, 0.95) < BUDGETS.homeFirstPaintMs,
    },
    eventToScreen: {
      target: `< ${BUDGETS.eventToScreenMs} ms`,
      p50Ms: Number(percentile(eventLatenciesMs, 0.5).toFixed(2)),
      p95Ms: Number(percentile(eventLatenciesMs, 0.95).toFixed(2)),
      maxMs: Number(Math.max(...eventLatenciesMs).toFixed(2)),
      samples: eventLatenciesMs.length,
      pass: percentile(eventLatenciesMs, 0.95) < BUDGETS.eventToScreenMs,
    },
    visualSystems: {
      target: `<= ${BUDGETS.visualMaxFps} fps`,
      clampedFrom20Fps: clampVisualFps(20),
      observedMaxFps: visualObservedFps,
      sources: visualSources,
      pass: clampVisualFps(20) <= BUDGETS.visualMaxFps && visualObservedFps <= BUDGETS.visualMaxFps,
    },
    chat2000Messages: {
      target: "2,000 messages smooth",
      totalMessages: chat2kTotalMessages,
      mountedRows: chat2kMountedRows,
      mountAndFirstFrameMs: Number(chat2kMountMs.toFixed(2)),
      pass: chat2kTotalMessages === 2_000 && chat2kMountedRows > 0 && chat2kMountedRows < 200,
    },
    startupContextBudget: {
      target: "adaptive (8K soft target, real provider limits & output reserve)",
      directWithin8k: !contextMatrix[0]!.plan.exceededSoftTarget,
      complexExpandsBeyond8k: contextMatrix.slice(1).every((row) => row.plan.effectiveBudgetTokens > 8_000 && row.plan.withinModelLimit),
      modes: contextMatrix,
      pass: !contextMatrix[0]!.plan.exceededSoftTarget && contextMatrix.every((row) => row.plan.withinModelLimit),
    },
  },
}

console.log(JSON.stringify(report, null, 2))
const failed = Object.entries(report.budgets).filter(([, value]) => !value.pass)
if (failed.length > 0) {
  console.error("OVER BUDGET:", failed.map(([k]) => k).join(", "))
  process.exit(1)
}
