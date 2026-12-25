import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopAtspi } from "@opencode/core/orchestration/laptop/atspi"
import { LaptopCdp } from "@opencode/core/orchestration/laptop/cdp"
import { LaptopChange } from "@opencode/core/orchestration/laptop/change"
import { LaptopInput } from "@opencode/core/orchestration/laptop/input"
import { LaptopInterrupts } from "@opencode/core/orchestration/laptop/interrupts"
import { LaptopPlan } from "@opencode/core/orchestration/laptop/plan"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopRecall } from "@opencode/core/orchestration/laptop/recall"
import { LaptopRefs } from "@opencode/core/orchestration/laptop/refs"
import { LaptopUinput } from "@opencode/core/orchestration/laptop/uinput"
import { LaptopVerify } from "@opencode/core/orchestration/laptop/verify"
import { LaptopVirtual } from "@opencode/core/orchestration/laptop/virtual"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"
import { LaptopWait } from "@opencode/core/orchestration/laptop/wait"
import { LaptopWorkspace } from "@opencode/core/orchestration/laptop/workspace"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Effect, Layer, Scope } from "effect"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

const it = testEffect(Layer.empty)

const makeSolidImage = (width: number, height: number, r: number, g: number, b: number): LaptopChange.RgbaImage => {
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r
    data[i * 4 + 1] = g
    data[i * 4 + 2] = b
    data[i * 4 + 3] = 255
  }
  return { width, height, data }
}

const paintBox = (
  image: LaptopChange.RgbaImage,
  box: LaptopVision.Region,
  r: number,
  g: number,
  b: number,
): LaptopChange.RgbaImage => {
  const copy = new Uint8Array(image.data)
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      const idx = (y * image.width + x) * 4
      copy[idx] = r
      copy[idx + 1] = g
      copy[idx + 2] = b
      copy[idx + 3] = 255
    }
  }
  return { width: image.width, height: image.height, data: copy }
}

describe("Phase 1 A2 & J1: Workspace interface & capability manifest", () => {
  it.live("swapping workspace backends in the plugin changes no tool code", () =>
    Effect.gen(function* () {
      let controlsRef: LaptopWorkspace.MemoryWorkspaceControls | undefined
      const memoryFactory: LaptopWorkspace.BackendFactory = {
        create: (opts) =>
          LaptopWorkspace.createMemory({
            ...opts,
            initialTree: [
              {
                path: [0],
                role: "application",
                name: "DemoApp",
                children: [
                  {
                    path: [0, 0],
                    role: "push button",
                    name: "Save",
                    bounds: { x: 100, y: 50, width: 80, height: 30 },
                    states: ["enabled", "showing", "visible"],
                    actions: ["click"],
                  },
                ],
              },
            ],
          }).pipe(
            Effect.map(({ workspace, controls }) => {
              controlsRef = controls
              return workspace
            }),
          ),
      }

      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const unsubscribe = yield* h.bus.listen((event) => {
        if (event.type !== Permission.Event.Asked.type) return Effect.void
        return h.permissions.reply({ requestID: (event.data as Permission.Request).id, reply: "once" }).pipe(Effect.ignore)
      })
      yield* Effect.addFinalizer(() => unsubscribe)

      const call = (id: string, name: string, input: unknown) =>
        executeTool(h.tools, {
          sessionID: h.caller.id,
          agent: LaptopPlugin.AGENT,
          messageID: SessionMessage.ID.make(`msg_${id}`),
          call: { type: "tool-call", id, name, input },
        }).pipe(Effect.provideService(LaptopWorkspace.Backend, memoryFactory))

      const started = yield* call("start", "laptop_virtual", { action: "start", size: "1024x640" })
      expect(started.status).toBe("completed")
      expect(JSON.stringify(started)).toContain("backend=memory")
      expect(JSON.stringify(started)).toContain("geometry=1024x640@1x")

      const clicked = yield* call("click", "laptop_input", { action: "click", x: 140, y: 65 })
      expect(clicked.status).toBe("completed")
      expect(controlsRef?.actions).toEqual([{ kind: "click", x: 140, y: 65, button: "left", count: 1 }])

      // Out-of-bounds click is rejected before reaching the backend (B4)
      const oob = yield* call("oob", "laptop_input", { action: "click", x: 2000, y: 65 })
      expect(oob.status).toBe("error")
      expect(controlsRef?.actions.length).toBe(1)

      const tree = yield* call("snap", "laptop_desktop", { action: "snapshot", app: "DemoApp" })
      expect(tree.status).toBe("completed")
      const treeText = tree.status === "completed" ? (tree.content ?? []).map((c) => ("text" in c ? c.text : "")).join("") : ""
      expect(treeText).toContain('push button "Save"')

      const stopped = yield* call("stop", "laptop_virtual", { action: "stop" })
      expect(stopped.status).toBe("completed")
    }),
  )

  it.live("workspace snapshot, revert, file exchange and capability checks work cleanly", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const scope = yield* Scope.make()
      const { workspace } = yield* LaptopWorkspace.createMemory({
        size: "800x600",
        scale: 1.25,
        inputDrivers: [],
        networkPolicy: "none",
      }).pipe(Scope.provide(scope))

      expect(LaptopWorkspace.canPerform(workspace.manifest, "input.pointer").ok).toBe(false)
      expect(LaptopWorkspace.canPerform(workspace.manifest, "network").ok).toBe(false)
      expect(LaptopWorkspace.canPerform(workspace.manifest, "capture").ok).toBe(true)

      const src = path.join(dir.path, "note.txt")
      yield* Effect.promise(() => fs.writeFile(src, "v1"))
      const inWs = yield* workspace.exchangeFile("in", src, "docs/note.txt")
      const snap = yield* workspace.snapshot("baseline")
      yield* Effect.promise(() => fs.writeFile(inWs, "corrupted"))
      expect(yield* Effect.promise(() => fs.readFile(inWs, "utf8"))).toBe("corrupted")

      yield* workspace.revert(snap.id)
      expect(yield* Effect.promise(() => fs.readFile(inWs, "utf8"))).toBe("v1")

      const outFile = path.join(dir.path, "exported.txt")
      yield* workspace.exchangeFile("out", "docs/note.txt", outFile)
      expect(yield* Effect.promise(() => fs.readFile(outFile, "utf8"))).toBe("v1")

      // Path traversal must be refused
      const escape = yield* workspace.exchangeFile("in", src, "../../escape.txt").pipe(Effect.flip)
      expect(escape.message).toContain("escapes")

      yield* Scope.close(scope, { _tag: "Success", value: undefined } as never)
    }),
  )
})

describe("Phase 1 A5, B6, A6, C3, A7: Scaling, coordinates, env scrub, AT-SPI & CDP profiles", () => {
  it.live("maps tree bounds, OCR and window points to identical logical coordinates at 1.0, 1.25, 1.5 and 2.0 scale", () =>
    Effect.sync(() => {
      const kscreen = JSON.stringify({
        outputs: [
          { name: "eDP-1", enabled: true, primary: true, pos: { x: 0, y: 0 }, size: { width: 2560, height: 1600 }, scale: 1.25 },
          { name: "HDMI-1", enabled: true, pos: { x: 2048, y: 0 }, size: { width: 3840, height: 2160 }, scale: 2 },
        ],
      })
      const monitors = LaptopUinput.parseKscreenMonitors(kscreen)
      expect(monitors).toHaveLength(2)
      expect(monitors[0]).toEqual({ id: "eDP-1", x: 0, y: 0, width: 2048, height: 1280, scale: 1.25, primary: true })
      expect(monitors[1]).toEqual({ id: "HDMI-1", x: 2048, y: 0, width: 1920, height: 1080, scale: 2, primary: false })

      // Target button at logical (300, 200) of size 100x40 => logical centre (350, 220)
      const treeNode: LaptopAtspi.Node = { path: [0, 1], role: "push button", name: "Submit", bounds: { x: 300, y: 200, width: 100, height: 40 } }
      const fromTree = LaptopAtspi.centerOf(treeNode)!
      expect(fromTree).toEqual({ x: 350, y: 220 })

      for (const scale of [1, 1.25, 1.5, 2]) {
        const physicalBox = { x: 300 * scale, y: 200 * scale, width: 100 * scale, height: 40 * scale }
        const fromOcr = LaptopVision.centerOfBounds(physicalBox, { displayScale: scale })
        expect(fromOcr).toEqual(fromTree)
      }

      // Multi-monitor offset + window-relative mapping
      const onSecondMonitor = LaptopVision.toLogicalPoint({ x: 200, y: 100 }, { displayScale: 2, monitorOffsetX: 2048, monitorOffsetY: 0 })
      expect(onSecondMonitor).toEqual({ x: 2148, y: 50 })
      expect(LaptopVision.fromWindowPoint({ x: 50, y: 80 }, { x: 40, y: 60 }, 2)).toEqual({ x: 70, y: 110 })
    }),
  )

  it.live("scrubEnv strips secrets while preserving GPU/display/font variables (A6)", () =>
    Effect.sync(() => {
      const cleaned = LaptopVirtual.scrubEnv({
        PATH: "/usr/bin",
        HOME: "/home/user",
        WAYLAND_DISPLAY: "wayland-1",
        EGL_PLATFORM: "wayland",
        OPENAI_API_KEY: "sk-123",
        GITHUB_TOKEN: "ghp_xyz",
        AWS_SECRET_ACCESS_KEY: "aws-secret",
        SSH_AUTH_SOCK: "/run/ssh.sock",
        MY_SERVICE_PASSWORD: "pw",
      })
      expect(cleaned.PATH).toBe("/usr/bin")
      expect(cleaned.EGL_PLATFORM).toBe("wayland")
      expect(cleaned.OPENAI_API_KEY).toBeUndefined()
      expect(cleaned.GITHUB_TOKEN).toBeUndefined()
      expect(cleaned.AWS_SECRET_ACCESS_KEY).toBeUndefined()
      expect(cleaned.SSH_AUTH_SOCK).toBeUndefined()
      expect(cleaned.MY_SERVICE_PASSWORD).toBeUndefined()
    }),
  )

  it.live("refuses copying a real browser profile unless accessProfile is full (A7)", () =>
    Effect.gen(function* () {
      const err = yield* LaptopCdp.launch({
        executable: "/bin/true",
        copyProfileFrom: "/tmp/some-profile",
        accessProfile: "workspace",
      }).pipe(Effect.flip, Effect.scoped)
      expect(err.message).toContain('accessProfile: "full"')
    }),
  )
})

describe("Phase 1 B4: Complete action set, bounds rejection & Unicode clipboard paste-restore", () => {
  it.live("plans hover, mouse_down, mouse_up, key_down, key_up across drivers and rejects out-of-bounds points", () =>
    Effect.sync(() => {
      expect(LaptopInput.plan("xdotool", { kind: "hover", x: 10, y: 20 })).toEqual({
        commands: [{ command: "xdotool", args: ["mousemove", "10", "20"] }],
      })
      expect(LaptopInput.plan("xdotool", { kind: "mouse_down", x: 10, y: 20, button: "middle" })).toEqual({
        commands: [{ command: "xdotool", args: ["mousemove", "10", "20", "mousedown", "2"] }],
      })
      expect(LaptopInput.plan("xdotool", { kind: "key_down", key: "Shift_L" })).toEqual({
        commands: [{ command: "xdotool", args: ["keydown", "Shift_L"] }],
      })
      expect(LaptopInput.plan("ydotool", { kind: "key_up", key: "ctrl" })).toEqual({
        commands: [{ command: "ydotool", args: ["key", "29:0"] }],
      })
      expect(LaptopInput.validateBounds({ kind: "click", x: -1, y: 10 })).toContain("negative")
      expect(LaptopInput.validateBounds({ kind: "click", x: 1280, y: 10 }, { width: 1280, height: 800 })).toContain("outside")
      expect(LaptopInput.validateBounds({ kind: "click", x: 1279, y: 799 }, { width: 1280, height: 800 })).toBeUndefined()
    }),
  )

  it.live("types accented and non-Latin Unicode text via clipboard paste and restores previous clipboard", () =>
    Effect.gen(function* () {
      expect(LaptopInput.needsClipboardPaste("plain ascii 123")).toBe(false)
      expect(LaptopInput.needsClipboardPaste("café 日本語 हिंदी")).toBe(true)

      let clipboard = "original clipboard"
      let pasted = ""
      yield* LaptopInput.typeUnicodeViaClipboard(
        "café 日本語",
        () =>
          Effect.sync(() => {
            pasted = clipboard
          }),
        {
          read: () => Effect.sync(() => clipboard),
          write: (value) =>
            Effect.sync(() => {
              clipboard = value
            }),
        },
      )
      expect(pasted).toBe("café 日本語")
      expect(clipboard).toBe("original clipboard")
    }),
  )
})

describe("Phase 1 C4, C7, B7, C9, C10: Tree deltas, change detection, waits, dialogs & masked evidence", () => {
  it.live("tree delta snapshots shrink output to a fraction of full snapshots without missing changes (C4)", () =>
    Effect.sync(() => {
      const baseChildren: Array<LaptopAtspi.Node> = Array.from({ length: 25 }, (_, i) => ({
        path: [0, i],
        role: i === 24 ? "push button" : "text",
        name: i === 24 ? "Submit" : `Field ${i}`,
        states: i === 0 ? ["enabled", "focused"] : ["enabled"],
        bounds: { x: 10, y: i * 30, width: 200, height: 24 },
      }))
      const tree1: ReadonlyArray<LaptopAtspi.Node> = [{ path: [0], role: "dialog", name: "Big Form", children: baseChildren }]
      const first = LaptopRefs.diffSnapshot(LaptopRefs.empty, "FormApp", tree1)
      expect(first.mode).toBe("full")

      // Change one field name and move focus to Field 1
      const updatedChildren = baseChildren.map((node, i) =>
        i === 0
          ? { ...node, states: ["enabled"] }
          : i === 1
            ? { ...node, name: "Field 1: Alice", states: ["enabled", "focused"] }
            : node,
      )
      const tree2: ReadonlyArray<LaptopAtspi.Node> = [{ path: [0], role: "dialog", name: "Big Form", children: updatedChildren }]
      const delta = LaptopRefs.diffSnapshot(first.table, "FormApp", tree2)
      expect(delta.mode).toBe("delta")
      expect(delta.changed.map((n) => n.name)).toContain("Field 1: Alice")
      expect(delta.focused?.name).toBe("Field 1: Alice")
      expect(delta.stats.outputChars).toBeLessThan(delta.stats.fullChars * 0.4)

      // Ref bounds lookup (B6)
      const submitRef = [...delta.table.entries.values()].find((e) => e.name === "Submit")!.ref
      expect(LaptopRefs.centerOf(delta.table, submitRef)).toEqual({ x: 110, y: 24 * 30 + 12 })
    }),
  )

  it.live("detects unchanged frames, region diffs, spinners (C7) and waits for settle (B7)", () =>
    Effect.gen(function* () {
      const base = makeSolidImage(100, 100, 20, 20, 20)
      const same = LaptopChange.compareImages(base, base)
      expect(same.changed).toBe(false)
      expect(same.hammingDistance).toBe(0)

      const clicked = paintBox(base, { x: 20, y: 20, width: 30, height: 20 }, 240, 240, 240)
      const diff = LaptopChange.compareImages(base, clicked, { region: { x: 20, y: 20, width: 30, height: 20 } })
      expect(diff.changed).toBe(true)
      expect(diff.diffRatio).toBe(1)

      // Spinner localized to (10,10,12x12)
      const spinnerBox = { x: 10, y: 10, width: 12, height: 12 }
      const f1 = paintBox(base, { x: 10, y: 10, width: 6, height: 6 }, 255, 255, 255)
      const f2 = paintBox(base, { x: 16, y: 10, width: 6, height: 6 }, 255, 255, 255)
      const f3 = paintBox(base, { x: 16, y: 16, width: 6, height: 6 }, 255, 255, 255)
      const spin = LaptopChange.detectSpinner([f1, f2, f3], spinnerBox)
      expect(spin.spinning).toBe(true)
      expect(spin.outsideStable).toBe(true)

      // Wait for screen settle: 2 changing frames then 2 stable frames
      const sequence = [f1, f2, clicked, clicked, clicked]
      let cursor = 0
      const settled = yield* LaptopWait.waitForScreenSettle(
        () => Effect.sync(() => sequence[Math.min(cursor++, sequence.length - 1)]!),
        { timeoutMs: 1000, intervalMs: 5, stableChecks: 2 },
      )
      expect(settled.met).toBe(true)
      expect(settled.reason).toBe("settled")
    }),
  )

  it.live("classifies surprise dialogs and never bypasses login/CAPTCHA (C9)", () =>
    Effect.sync(() => {
      const before = { windows: [{ id: "w1", title: "Editor" }] }
      const after = {
        windows: [
          { id: "w1", title: "Editor" },
          { id: "w2", title: "Save changes before closing?", modal: true },
          { id: "w3", title: "Verify you are human - CAPTCHA", modal: true },
          { id: "w4", title: "Sign in with SSO", modal: true },
          { id: "w5", title: "Tip of the day", modal: true },
        ],
      }
      const decisions = LaptopInterrupts.watch(before, after)
      const byId = new Map(decisions.map((d) => [d.dialog.id, d]))
      expect(byId.get("w2")?.policy).toBe("ask_permission")
      expect(byId.get("w3")?.policy).toBe("handoff_human")
      expect(byId.get("w3")?.neverBypass).toBe(true)
      expect(byId.get("w4")?.policy).toBe("handoff_human")
      expect(byId.get("w4")?.neverBypass).toBe(true)
      expect(byId.get("w5")?.policy).toBe("dismiss_safe")
    }),
  )

  it.live("masks password field pixels before saving evidence frames and enforces retention (C10)", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bright = makeSolidImage(80, 60, 220, 220, 220)
      const beforePng = path.join(dir.path, "raw-before.png")
      const afterPng = path.join(dir.path, "raw-after.png")
      yield* LaptopChange.writePng(beforePng, bright)
      yield* LaptopChange.writePng(afterPng, bright)

      const secretNodes: ReadonlyArray<LaptopAtspi.Node> = [
        { path: [0, 1], role: "password text", name: "Password", secret: true, bounds: { x: 20, y: 20, width: 30, height: 10 } },
      ]
      const secrets = LaptopAtspi.secretBounds(secretNodes)
      expect(secrets).toHaveLength(1)

      const evDir = path.join(dir.path, "evidence")
      const pair1 = yield* LaptopRecall.saveEvidencePair({
        dir: evDir,
        stepId: "step-1",
        beforeFile: beforePng,
        afterFile: afterPng,
        secretBounds: secrets,
        maxPairs: 1,
      })
      const saved = yield* LaptopChange.readPng(pair1.after)
      // Inside password box must be pure black (0,0,0)
      const insideIdx = (25 * saved.width + 30) * 4
      expect([saved.data[insideIdx], saved.data[insideIdx + 1], saved.data[insideIdx + 2]]).toEqual([0, 0, 0])
      // Outside password box stays bright (220,220,220)
      const outsideIdx = (5 * saved.width + 5) * 4
      expect([saved.data[outsideIdx], saved.data[outsideIdx + 1], saved.data[outsideIdx + 2]]).toEqual([220, 220, 220])

      // Saving a second pair with maxPairs: 1 prunes step-1
      yield* LaptopRecall.saveEvidencePair({
        dir: evDir,
        stepId: "step-2",
        beforeFile: beforePng,
        afterFile: afterPng,
        maxPairs: 1,
        now: Date.now() + 1000,
      })
      expect(yield* Effect.promise(() => Bun.file(pair1.metadataFile).exists())).toBe(false)
    }),
  )
})

describe("Phase 1 D1, E1, E2, E4: Plan-then-act, post-action verification, retry policy & loop/stall detection", () => {
  it.live("rejects plan steps missing expectedResult and tracks attempts cleanly (D1)", () =>
    Effect.sync(() => {
      const invalid = LaptopPlan.create("Edit doc", [{ goal: "Click Save", expectedResult: "" }])
      expect(invalid.ok).toBe(false)

      const created = LaptopPlan.create("File task", [
        { id: "s1", goal: "Create summary file", expectedResult: "summary.txt exists", maxAttempts: 2, layer: "L1" },
      ])
      expect(created.ok).toBe(true)
      if (!created.ok) return
      const started = LaptopPlan.startStep(created.plan, "s1")
      const retry = LaptopPlan.recordAttempt(started, "s1", { passed: false, observed: "missing" })
      expect(retry.steps[0]?.status).toBe("in_progress")
      const done = LaptopPlan.recordAttempt(retry, "s1", { passed: true, observed: "file exists" })
      expect(LaptopPlan.isDone(done)).toBe(true)
    }),
  )

  it.live("catches a deliberately broken click within one step as no_effect (E1)", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const frame = path.join(dir.path, "unchanged.png")
      yield* LaptopChange.writePng(frame, makeSolidImage(64, 64, 40, 40, 40))

      const res = yield* LaptopVerify.verify(
        { kind: "screen_changed", beforeFrame: frame },
        { timeoutMs: 80, intervalMs: 15, captureAfterFrame: () => Effect.succeed(frame) },
      )
      expect(res.passed).toBe(false)
      expect(res.failureClass).toBe("no_effect")
      expect(res.elapsedMs).toBeLessThan(1000)
    }),
  )

  it.live("maps every failure class to its exact recovery response and caps retries (E2)", () =>
    Effect.sync(() => {
      expect(LaptopVerify.decideRecovery({ failureClass: "stale_ref", stepAttempts: 1, taskAttempts: 1 }).action).toBe("refresh_tree")
      expect(LaptopVerify.decideRecovery({ failureClass: "not_found", stepAttempts: 1, taskAttempts: 1 }).action).toBe("switch_layer")
      expect(LaptopVerify.decideRecovery({ failureClass: "no_effect", stepAttempts: 1, taskAttempts: 1 }).action).toBe("switch_layer")
      expect(LaptopVerify.decideRecovery({ failureClass: "timeout", stepAttempts: 1, taskAttempts: 1 }).action).toBe("wait_and_retry")
      expect(LaptopVerify.decideRecovery({ failureClass: "blocked_by_dialog", stepAttempts: 1, taskAttempts: 1 }).action).toBe("handle_dialog")
      expect(LaptopVerify.decideRecovery({ failureClass: "permission_denied", stepAttempts: 0, taskAttempts: 0 }).escalateToHuman).toBe(true)
      // Cap reached escalates
      expect(LaptopVerify.decideRecovery({ failureClass: "timeout", stepAttempts: 3, maxStepAttempts: 3, taskAttempts: 3 }).escalateToHuman).toBe(true)
    }),
  )

  it.live("stops repeated identical actions and stalled plans instead of looping silently (E4)", () =>
    Effect.sync(() => {
      let state = LaptopVerify.emptyLoopState
      const r1 = LaptopVerify.recordStep(state, { worldStateHash: "abc", action: { click: [10, 10] }, completedSteps: 0 }, { maxRepeats: 3 })
      expect(r1.status).toBe("ok")
      state = r1.state
      const r2 = LaptopVerify.recordStep(state, { worldStateHash: "abc", action: { click: [10, 10] }, completedSteps: 0 }, { maxRepeats: 3 })
      expect(r2.status).toBe("ok")
      state = r2.state
      const r3 = LaptopVerify.recordStep(state, { worldStateHash: "abc", action: { click: [10, 10] }, completedSteps: 0 }, { maxRepeats: 3 })
      expect(r3.status).toBe("loop_detected")
      if (r3.status === "loop_detected") expect(r3.askHuman).toBe(true)

      // Distinct actions with zero plan progress triggers stall_detected
      let stall = LaptopVerify.emptyLoopState
      for (let i = 0; i < 3; i++) {
        const res = LaptopVerify.recordStep(stall, { worldStateHash: `h${i}`, action: { step: i }, completedSteps: 0 }, { maxRepeats: 5, maxFlatSteps: 4 })
        expect(res.status).toBe("ok")
        stall = res.state
      }
      const stalled = LaptopVerify.recordStep(stall, { worldStateHash: "h3", action: { step: 3 }, completedSteps: 0 }, { maxRepeats: 5, maxFlatSteps: 4 })
      expect(stalled.status).toBe("stall_detected")
    }),
  )
})
