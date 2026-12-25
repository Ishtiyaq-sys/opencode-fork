import { describe, expect } from "bun:test"
import fs from "node:fs"
import path from "path"
import { LaptopPanic } from "@opencode/core/orchestration/laptop/panic"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"
import { Effect, Layer } from "effect"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(Layer.empty)

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const waitFor = (check: () => boolean, ms = 6000) =>
  Effect.promise(async () => {
    const end = Date.now() + ms
    while (!check() && Date.now() < end) await Bun.sleep(50)
    return check()
  })

/**
 * A fake agent server (a stopped `sleep`, so it is alive but hung), one of its marked children, an unmarked bystander,
 * and the real watchdog script watching them.
 */
const setup = (options: { deadman?: number; maxrun?: number; devices?: ReadonlyArray<string> } = {}) =>
  Effect.gen(function* () {
    const home = (yield* tmpdirScoped()).path
    const server = Bun.spawn(["sleep", "60"])
    const marked = Bun.spawn(["sleep", "60"], { env: { PATH: "/usr/bin:/bin", [LaptopVision.AGENT_MARKER]: String(server.pid) } })
    const bystander = Bun.spawn(["sleep", "60"], { env: { PATH: "/usr/bin:/bin" } })
    process.kill(server.pid, "SIGSTOP")
    const watchdog = Bun.spawn([
      "python3",
      "-c",
      LaptopPanic.WATCHDOG_SCRIPT,
      home,
      String(server.pid),
      String(options.deadman ?? 30),
      String(options.maxrun ?? 0),
      // No PyGObject listener in tests: a script that exits at once.
      "pass",
      ...(options.devices ?? []),
    ])
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const proc of [server, marked, bystander, watchdog]) proc.kill("SIGKILL")
      }),
    )
    const pulse = (value: Omit<LaptopPanic.Pulse, "pid">, pid = server.pid) =>
      fs.writeFileSync(path.join(home, "laptop-heartbeat.json"), JSON.stringify({ pid, ...value }))
    const killFile = path.join(home, "KILL")
    return { home, server, marked, bystander, watchdog, pulse, killFile }
  })

describe("G11: the emergency stop chain", () => {
  it.live("a held chord ends the agent's processes while the agent server is hung, without grabbing the keyboard", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      const fifo = path.join(dir, "event0")
      Bun.spawnSync(["mkfifo", fifo])
      const keyboard = fs.openSync(fifo, "r+")
      yield* Effect.addFinalizer(() => Effect.sync(() => fs.closeSync(keyboard)))
      const s = yield* setup({ devices: [fifo] })
      const key = (code: number) => {
        // struct input_event on 64-bit: timeval (16 bytes), u16 type, u16 code, s32 value.
        const event = Buffer.alloc(24)
        event.writeUInt16LE(1, 16)
        event.writeUInt16LE(code, 18)
        event.writeInt32LE(1, 20)
        fs.writeSync(keyboard, event)
      }
      for (const code of [29, 56, 1]) key(code)
      expect(yield* waitFor(() => fs.existsSync(s.killFile))).toBe(true)
      expect(fs.readFileSync(s.killFile, "utf8")).toContain("hotkey")
      expect(yield* waitFor(() => !alive(s.marked.pid))).toBe(true)
      expect(alive(s.bystander.pid)).toBe(true)
      expect(alive(s.watchdog.pid)).toBe(true)
    }),
  )

  it.live("the dead-man timer fires when an active agent stops beating", () =>
    Effect.gen(function* () {
      const s = yield* setup({ deadman: 1 })
      s.pulse({ at: Date.now() - 5000, active: true, activeSince: Date.now() - 5000 })
      expect(yield* waitFor(() => fs.existsSync(s.killFile))).toBe(true)
      expect(fs.readFileSync(s.killFile, "utf8")).toContain("dead-man")
      expect(yield* waitFor(() => !alive(s.marked.pid))).toBe(true)
    }),
  )

  it.live("a stale active heartbeat left by an earlier server never stops the new one", () =>
    Effect.gen(function* () {
      const s = yield* setup({ deadman: 1 })
      s.pulse({ at: Date.now() - 60_000, active: true, activeSince: Date.now() - 60_000 }, s.server.pid + 1)
      yield* Effect.promise(() => Bun.sleep(1500))
      expect(fs.existsSync(s.killFile)).toBe(false)
      expect(alive(s.marked.pid)).toBe(true)
    }),
  )

  it.live("an idle agent with a stale heartbeat is left alone", () =>
    Effect.gen(function* () {
      const s = yield* setup({ deadman: 1 })
      s.pulse({ at: Date.now() - 5000, active: false })
      yield* Effect.promise(() => Bun.sleep(1500))
      expect(fs.existsSync(s.killFile)).toBe(false)
      expect(alive(s.marked.pid)).toBe(true)
    }),
  )

  it.live("the hard maximum run time fires even while the agent keeps beating", () =>
    Effect.gen(function* () {
      const s = yield* setup({ maxrun: 1 })
      s.pulse({ at: Date.now(), active: true, activeSince: Date.now() - 5000 })
      expect(yield* waitFor(() => fs.existsSync(s.killFile))).toBe(true)
      expect(fs.readFileSync(s.killFile, "utf8")).toContain("maximum run time")
      expect(yield* waitFor(() => !alive(s.marked.pid))).toBe(true)
    }),
  )

  it.live("a sentinel from any source ends the agent's processes, including ones started after the stop", () =>
    Effect.gen(function* () {
      const s = yield* setup()
      fs.writeFileSync(s.killFile, "manual\n")
      expect(yield* waitFor(() => !alive(s.marked.pid))).toBe(true)
      const late = Bun.spawn(["sleep", "60"], { env: { PATH: "/usr/bin:/bin", [LaptopVision.AGENT_MARKER]: String(s.server.pid) } })
      yield* Effect.addFinalizer(() => Effect.sync(() => late.kill("SIGKILL")))
      expect(yield* waitFor(() => !alive(late.pid))).toBe(true)
      expect(alive(s.bystander.pid)).toBe(true)
    }),
  )

  it.live("the watchdog exits once the server is gone", () =>
    Effect.gen(function* () {
      const s = yield* setup()
      s.server.kill("SIGKILL")
      expect(yield* waitFor(() => s.watchdog.exitCode !== null)).toBe(true)
    }),
  )
})
