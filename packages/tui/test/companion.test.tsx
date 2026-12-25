import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { getOwner } from "solid-js"
import { Behavior, BotSprite, colorOf, Companion, setShade, themeNear } from "../src/component/companion"
import { Nexus } from "../src/component/nexus"
import { nexusSnapshot } from "../src/companion/nexus"
import type { Run } from "../src/feature-plugins/sidebar/orchestration"
import { companionSnapshot, monthOf } from "../src/companion/snapshot"
import { botFor, MILESTONES, stageOf, MOTIONS, motionInfo, reserve, statLines } from "../src/feature-plugins/system/companion"
import type { Snapshot } from "../src/feature-plugins/system/snapshot"
import { BUDGETS, clampVisualFps, perfTracker } from "../src/util/perf-budget"

const idle: Snapshot = {
  sessionID: "ses_companion",
  revision: 1,
  updated: 0,
  status: "idle",
  activity: { steps: 0 },
  children: [],
  progress: { open: 0, satisfied: 0, waived: 0, parts: [] },
  context: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  cost: { usd: 0 },
  asks: [],
}

test("shows only what the harness knows: no model, no context, no success without a verified child", () => {
  const mapped = companionSnapshot({ ...idle, revision: 5, status: "busy", cost: { usd: 0.25 } })
  expect(mapped).toMatchObject({ sessionId: "ses_companion", revision: 5, activity: "Working", status: "running", cost: 0.25 })
  expect(mapped).not.toHaveProperty("model")
  expect(mapped).not.toHaveProperty("context")
  expect(mapped.verified).toBeUndefined()
})

test("a waiting permission is approval, a failure is an error, and a passed helper is verified", () => {
  expect(companionSnapshot({ ...idle, asks: [{ id: "a", kind: "permission", sessionID: "ses_x", question: "x", choices: [], since: 0 }] })).toMatchObject({ activity: "Approval", permission: true })
  expect(companionSnapshot({ ...idle, asks: [{ id: "f", kind: "form", sessionID: "ses_x", question: "x", choices: [], since: 0 }] })).toMatchObject({ activity: "Listening", permission: false })
  expect(companionSnapshot({ ...idle, status: "error" })).toMatchObject({ activity: "Error", status: "failed" })
  const helpers = companionSnapshot({
    ...idle,
    children: [
      { sessionID: "ses_a", runID: "orn_1", nodeID: "n", role: "worker", state: "running" },
      { sessionID: "ses_b", runID: "orn_1", nodeID: "n", role: "verifier", state: "passed" },
      { sessionID: "ses_c", runID: "orn_1", nodeID: "n", role: "worker", state: "failed" },
      { sessionID: "ses_d", runID: "orn_1", nodeID: "n", role: "lead", state: "escalated" },
    ],
  }).children
  // Finished helpers, escalated ones included, leave the scene; running ones stay.
  expect(helpers).toEqual([{ id: "ses_a", role: "Implementer", activity: "Working", status: "running" }])
})

test("a bot keeps its form for the month it was picked in and resets after", () => {
  const picked = { skin: "Seraph" as const, month: monthOf(new Date(2026, 11, 15)) }
  expect(botFor(picked, new Date(2026, 11, 31))).toBe("Seraph")
  expect(botFor(picked, new Date(2027, 0, 1))).toBe("Ethereal")
})

test("short terminals reserve less, and under nine rows the companion is one status line", () => {
  // The package's parent bot is 38×18 cells and a helper row adds 9 (INTEGRATION.md section 1).
  expect(reserve("Floating", false, { width: 120, height: 60 })).toEqual({ width: 38, height: 18 })
  expect(reserve("Floating", true, { width: 120, height: 60 }).height).toBe(27)
  expect(reserve("Floating", false, { width: 30, height: 14 })).toEqual({ width: 26, height: 4 })
})

test("both supplied packages are installed unchanged and share one V5.1 engine", () => {
  const root = path.resolve(import.meta.dir, "../../../vendor/companion")
  for (const name of ["ethereal-v5", "ethereal-nexus"]) {
    const sums = readFileSync(path.join(root, name, "SHA256SUMS"), "utf8").trim().split("\n")
    const bad = sums.filter((line) => {
      const [hash, file] = [line.slice(0, 64), line.slice(66)]
      return createHash("sha256").update(readFileSync(path.join(root, name, file))).digest("hex") !== hash
    })
    expect(bad).toEqual([])
  }
  const engine = (dir: string) => readFileSync(path.join(root, dir, "src/animation-engine.mjs"), "utf8")
  expect(engine("ethereal-nexus/vendor/ethereal-v5")).toBe(engine("ethereal-v5"))
})

test("draws the Ethereal bot with its real frames into a frame buffer, and a session with no snapshot draws nothing", async () => {
  const app = await testRender(
    () => (
      <Companion
        sessionID="ses_companion"
        snapshot={companionSnapshot({ ...idle, status: "busy" })}
        settings={{ skin: "Seraph", fps: 8 }}
        width={40}
        height={24}
      />
    ),
    { width: 40, height: 24 },
  )
  await app.renderOnce()
  const frame = app.captureCharFrame()
  expect(frame).toMatch(/[▀▄]/)
  expect(frame).not.toContain("SERAPH")
  app.renderer.destroy()
})

const run = (outcome?: "passed" | "failed" | "escalated"): Run => ({
  run: { id: "orn_1", callerSessionID: "ses_companion", mission: "m", route: "hierarchy", timeCreated: 0, ...(outcome ? { outcome } : {}) },
  nodes: [
    { sessionID: "ses_lead", runID: "orn_1", parentSessionID: "ses_companion", nodeID: "lead", template: "lead", tier: "frontier", hops: 0, tainted: false, verifierSessionIDs: [], timeCreated: 0 },
    {
      sessionID: "ses_work",
      runID: "orn_1",
      parentSessionID: "ses_lead",
      nodeID: "work",
      template: "worker",
      tier: "mid",
      hops: 1,
      tainted: false,
      verifierSessionIDs: ["ses_check"],
      timeCreated: 0,
      ...(outcome ? { outcome } : {}),
    },
  ],
  workOrders: [],
})

test("a run is a workflow of its real nodes: delegation is a dependency, verified only on a passed verdict", () => {
  const live = nexusSnapshot(run(), 4)!
  expect(live.nodes.map((node) => [node.id, node.deps, node.state, node.verified])).toEqual([
    ["ses_lead", [], "running", false],
    ["ses_work", ["ses_lead"], "running", false],
    ["ses_check", ["ses_work"], "running", false],
  ])
  expect(live).toMatchObject({ revision: 4, status: "running", verified: false })
  const done = nexusSnapshot(run("passed"), 5)!
  expect(done).toMatchObject({ status: "completed", verified: true })
  expect(done.nodes.find((node) => node.id === "ses_work")).toMatchObject({ state: "completed", verified: true })
  expect(nexusSnapshot(run("failed"), 6)!.nodes.find((node) => node.id === "ses_work")).toMatchObject({ state: "failed", verified: false })
  expect(nexusSnapshot(undefined, 1)).toBeUndefined()
})

test("each node is posed by what it is really doing, and a finished node hands its result up", () => {
  const live = nexusSnapshot(run(), 7, { now: 60_000 })!
  expect(live.agents!.map((agent) => [agent.id, agent.activity])).toEqual([
    ["ses_lead", "Thinking"],
    ["ses_work", "Working"],
    ["ses_check", "Scanning"],
  ])
  expect(live.transfers).toEqual([])
  expect(live.agents!.map((agent) => agent.motion?.name ?? null)).toEqual(["Gathering", "Operate station", null])
  expect(nexusSnapshot(run(), 7, { now: 100 })!.agents!.find((agent) => agent.id === "ses_work")!.activity).toBe("Spawning")
  expect(nexusSnapshot(run(), 7, { now: 60_000, blocked: new Set(["ses_work"]) })!.agents!.find((agent) => agent.id === "ses_work")).toMatchObject({ activity: "Approval", state: "waiting" })
  expect(nexusSnapshot(run("passed"), 8, { now: 60_000 })!.transfers).toEqual([
    { id: "ses_work:result", from: "ses_work", to: "ses_lead", label: "result", state: "delivered", progress: null },
  ])
  expect(nexusSnapshot(run("failed"), 9, { now: 60_000 })!.transfers![0]).toMatchObject({ state: "failed" })
  expect(nexusSnapshot(run("escalated"), 10, { now: 60_000 })!.agents!.find((agent) => agent.id === "ses_work")).toMatchObject({ activity: "Approval", state: "blocked" })
})

test("the bot colours are scaled by the shade and redrawn, not edited", () => {
  const color = colorOf()
  setShade(1)
  const full = color("#86d7b3")!
  setShade(0.5)
  const half = color("#86d7b3")!
  // Deeper: the spread between channels (saturation) grows, and nothing gets lighter.
  expect(Math.max(half.r, half.g, half.b) - Math.min(half.r, half.g, half.b)).toBeGreaterThan(Math.max(full.r, full.g, full.b) - Math.min(full.r, full.g, full.b))
  expect(half.r + half.g + half.b).toBeLessThan(full.r + full.g + full.b)
  setShade(0.8)
})

test("draws the Nexus workflow canvas from a real run, with no edit path", async () => {
  const app = await testRender(
    () => <Nexus sessionID="ses_companion" snapshot={nexusSnapshot(run(), 1)} settings={{ view: "Living graph" }} width={80} height={30} />,
    { width: 80, height: 30 },
  )
  await app.renderOnce()
  const frame = app.captureCharFrame()
  expect(frame).toMatch(/[▀▄█]/)
  expect(frame.trim().length).toBeGreaterThan(0)
  app.renderer.destroy()
})

test("the bot takes the colours of the harness theme: the nearest bot theme to its accent", () => {
  expect(themeNear([0x66, 0xd9, 0xdf])).toBe("Ocean")
  expect(themeNear([0xe7, 0x8e, 0x99])).toBe("Blood Moon")
  expect(themeNear([0xff, 0xd2, 0x89])).toBe("Solar")
})

test("the bot draws only its sprite: no panel colour, no labels, and whatever is under it shows through", async () => {
  const under = RGBA.fromInts(12, 34, 56)
  const app = await testRender(
    () => (
      <box width={30} height={15} backgroundColor={under}>
        <Companion sessionID="ses_companion" snapshot={companionSnapshot({ ...idle, status: "busy" })} settings={{ skin: "Seraph", theme: "Ocean" }} width={30} height={15} />
      </box>
    ),
    { width: 30, height: 15 },
  )
  await app.renderOnce()
  await app.renderOnce()
  const lines = app.captureSpans().lines
  const backgrounds = lines.flatMap((line) => line.spans.map((span) => span.bg.toInts().join()))
  // Ocean paints #071318 behind the sprite; none of it may reach the screen, and the box under the bot stays visible.
  expect(backgrounds).not.toContain(RGBA.fromHex("#071318").toInts().join())
  expect(backgrounds).toContain(under.toInts().join())
  const text = app.captureCharFrame()
  expect(text).toMatch(/[▀▄]/)
  expect(text).not.toMatch(/[A-Za-z0-9]/)
  app.renderer.destroy()
})

test("a helper bot draws the package sprite at the size asked, transparent around it, and only moving ones animate", async () => {
  const theme = { background: { action: { primary: { base: RGBA.fromHex("#66d9df") } } } }
  const app = await testRender(
    () => (
      <box flexDirection="row" backgroundColor={RGBA.fromInts(12, 34, 56)}>
        <BotSprite theme={theme} skin="Wraith" role="Implementer" activity="Working" moving={false} width={8} height={5} />
      </box>
    ),
    { width: 10, height: 6 },
  )
  await app.renderOnce()
  const rows = app.captureCharFrame().split("\n")
  expect(rows.slice(0, 5).join("")).toMatch(/[▀▄]/)
  expect(rows.slice(0, 5).every((row) => !/[▀▄]/.test(row.slice(8)))).toBe(true)
  expect(app.captureSpans().lines[0]!.spans.some((span) => span.bg.toInts().join() === "12,34,56,255")).toBe(true)
  app.renderer.destroy()
})

test("the Stats tab lists only what the snapshot knows", () => {
  const lines = statLines({ ...idle, status: "busy", revision: 4, activity: { steps: 2 }, cost: { usd: 0 }, asks: [], children: [], checkpoint: undefined } as any)
  expect(lines[0]).toBe("Status      busy · 2 steps · revision 4")
  expect(lines).toContain("Cost        none yet")
  expect(lines).toContain("Needs you   nothing")
  expect(lines.some((line) => line.startsWith("Checkpoint") || line.startsWith("Last error"))).toBe(false)
})

test("the lab has every motion the packages draw, each described, and each one draws a sprite", async () => {
  expect(MOTIONS.length).toBeGreaterThanOrEqual(57)
  expect(new Set(MOTIONS).size).toBe(MOTIONS.length)
  expect(MOTIONS.filter((motion) => motionInfo(motion) === "")).toEqual([])
  const theme = { background: { action: { primary: { base: RGBA.fromHex("#66d9df") } } } }
  const blank = []
  for (const motion of MOTIONS) {
    const app = await testRender(() => <Behavior behavior={motion} skin="Ethereal" level={5} moving={false} theme={theme} width={52} height={16} />, {
      width: 52,
      height: 16,
    })
    await app.renderOnce()
    const frame = app.captureCharFrame()
    if (!/[▀▄]/.test(frame) || /[A-Za-z]/.test(frame)) blank.push(motion)
    app.renderer.destroy()
  }
  expect(blank).toEqual([])
})

test("the stage is this month's words against the agreed milestones", () => {
  expect(MILESTONES).toHaveLength(10)
  expect([0, 499_999, 500_000, 2_000_000, 51_300_000, 80_000_000, 200_000_000].map(stageOf)).toEqual([1, 1, 2, 3, 9, 10, 10])
})

test("visual systems (Companion and Nexus) clamp frame rate to max 8 fps and record frames in perfTracker", async () => {
  perfTracker.reset()
  expect(clampVisualFps(20)).toBe(BUDGETS.visualMaxFps)
  const app = await testRender(
    () => (
      <box flexDirection="row">
        <Companion
          sessionID="ses_fps_cap"
          snapshot={companionSnapshot({ ...idle, status: "busy" })}
          settings={{ skin: "Ethereal", fps: 20 }}
          width={40}
          height={24}
        />
        <Nexus
          sessionID="ses_fps_cap"
          snapshot={nexusSnapshot(run(), 1)}
          settings={{ view: "Colony", fps: 24 }}
          width={40}
          height={24}
        />
      </box>
    ),
    { width: 84, height: 24 },
  )
  await app.renderOnce()
  const snap = perfTracker.snapshot()
  expect(snap.visual.capFps).toBe(8)
  expect(snap.visual.observedFps).toBeLessThanOrEqual(8)
  expect(snap.budgets.find((item) => item.id === "visual_fps")?.status).toBe("pass")
  app.renderer.destroy()
})

test("a moving bot never asks for its theme from the timer, where a plugin's theme cannot be read", async () => {
  const theme = { background: { action: { primary: { base: RGBA.fromHex("#5588ff") } } } }
  const outside: string[] = []
  const strict = (name: string) => {
    if (!getOwner()) outside.push(name)
    return theme
  }
  const app = await testRender(
    () => (
      <box>
        <BotSprite skin="Ethereal" role="Planner" activity="Working" moving theme={strict("bot")} />
        <Behavior behavior="Thinking" skin="Ethereal" level={1} moving theme={strict("behavior")} width={12} height={6} />
      </box>
    ),
    { width: 40, height: 20 },
  )
  try {
    await app.renderOnce()
    await Bun.sleep(BUDGETS.visualMinIntervalMs * 3)
    expect(outside).toEqual([])
  } finally {
    app.renderer.destroy()
  }
})
