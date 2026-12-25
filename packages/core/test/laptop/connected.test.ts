import { afterAll, describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopCards } from "@opencode/core/orchestration/laptop/cards"
import { LaptopChange } from "@opencode/core/orchestration/laptop/change"
import { LaptopDesk } from "@opencode/core/orchestration/laptop/desk"
import { LaptopJobs } from "@opencode/core/orchestration/laptop/jobs"
import { LaptopMacro } from "@opencode/core/orchestration/laptop/macro"
import { LaptopMemory } from "@opencode/core/orchestration/laptop/memory"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopRisk } from "@opencode/core/orchestration/laptop/risk"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { LaptopSystem } from "@opencode/core/orchestration/laptop/system"
import { LaptopVision } from "@opencode/core/orchestration/laptop/vision"
import { LaptopVm } from "@opencode/core/orchestration/laptop/vm"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Duration, Effect, Exit, Layer } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

const it = testEffect(Layer.succeed(LaptopSandbox.Enforce, false))

const setup = (reply: "once" | "reject") =>
  Effect.gen(function* () {
    const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
    const asked: Permission.Request[] = []
    const unsubscribe = yield* h.bus.listen((event) => {
      if (event.type !== Permission.Event.Asked.type) return Effect.void
      const request = event.data as Permission.Request
      asked.push(request)
      return h.permissions.reply({ requestID: request.id, reply }).pipe(Effect.ignore)
    })
    yield* Effect.addFinalizer(() => unsubscribe)
    let count = 0
    const call = (name: string, input: unknown) =>
      executeTool(h.tools, {
        sessionID: h.caller.id,
        agent: LaptopPlugin.AGENT,
        messageID: SessionMessage.ID.make(`msg_connected${count}`),
        call: { type: "tool-call", id: `connected${count++}`, name, input },
      }).pipe(Effect.map((result) => ({ status: result.status, text: JSON.stringify(result) })))
    return { call, asked, sessionID: h.caller.id }
  })

const picture = (width: number, height: number, box?: LaptopVision.Region): LaptopChange.RgbaImage => {
  const data = new Uint8Array(width * height * 4).fill(255)
  if (box)
    for (let y = box.y; y < box.y + box.height; y++)
      for (let x = box.x; x < box.x + box.width; x++) data.set([0, 0, 0, 255], (y * width + x) * 4)
  return { width, height, data }
}

const servers: Array<{ stop: () => void }> = []
afterAll(() => servers.forEach((server) => server.stop()))

describe("laptop functions reached through the tools", () => {
  it.live("undo shows what is lost, puts the folder back, and a refusal leaves it alone", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      const folder = path.join(dir, "work")
      const read = (name: string) => Effect.promise(() => Bun.file(path.join(folder, name)).text())
      yield* Effect.promise(() => Bun.write(path.join(folder, "a.txt"), "first"))
      const yes = yield* setup("once")
      expect((yield* yes.call("laptop_task", { action: "undo" })).text).toContain("no snapshot")
      expect((yield* yes.call("laptop_task", { action: "snapshot", folder })).text).toContain("kept 1 files")
      yield* Effect.promise(() => Promise.all([Bun.write(path.join(folder, "a.txt"), "second"), Bun.write(path.join(folder, "b.txt"), "new")]))
      expect((yield* yes.call("laptop_task", { action: "undo" })).text).toContain("put back 1 files and removed 1 new ones")
      const question = yes.asked.find((item) => item.action === LaptopPlugin.RISK_ACTION)
      expect(String(question?.metadata?.reason)).toContain("added: b.txt")
      expect(yield* read("a.txt")).toBe("first")
      expect(yield* Effect.promise(() => fs.readdir(folder))).toEqual(["a.txt"])

      const no = yield* setup("reject")
      yield* no.call("laptop_task", { action: "snapshot", folder }).pipe(Effect.exit)
      expect(yield* read("a.txt")).toBe("first")
    }))

  it.live("a background command is asked for, runs, and its output can be read", () =>
    Effect.gen(function* () {
      const yes = yield* setup("once")
      const id = /(run-[0-9a-f]{8})/.exec((yield* yes.call("laptop_task", { action: "run", command: "echo ready; sleep 1" })).text)![1]!
      expect(yes.asked.some((item) => item.action === "shell")).toBe(true)
      let seen = ""
      for (let tries = 0; tries < 40 && !seen.includes("finished"); tries++) {
        yield* Effect.sleep("250 millis")
        seen = (yield* yes.call("laptop_task", { action: "run_status", job: id })).text
      }
      expect(seen).toContain("finished")
      expect(seen).toContain("ready")
      const place = (yield* tmpdirScoped()).path
      yield* yes.call("laptop_task", { action: "run", command: "pwd > here.txt", workdir: place, silentMinutes: "1" })
      yield* Effect.sleep("2 seconds")
      expect((yield* Effect.promise(() => Bun.file(path.join(place, "here.txt")).text())).trim()).toBe(place)
      expect((yield* yes.call("laptop_task", { action: "run", command: "pwd", workdir: "/no/such" })).text).toContain("no folder")
      expect((yield* yes.call("laptop_task", { action: "run", command: "pwd", silentMinutes: "soon" })).text).toContain("Expected number")
      expect((yield* yes.call("laptop_task", { action: "run", command: "cat ~/.ssh/id_rsa" })).text).toContain("credential path")
      const no = yield* setup("reject")
      expect(Exit.isFailure(yield* no.call("laptop_task", { action: "run", command: "echo no" }).pipe(Effect.exit))).toBe(true)
      const dollars = yield* setup("once")
      const other = /(run-[0-9a-f]{8})/.exec((yield* dollars.call("laptop_task", { action: "run", command: 'a=kept; echo "$a $$"' })).text)![1]!
      yield* Effect.sleep("2 seconds")
      expect((yield* dollars.call("laptop_task", { action: "run_status", job: other })).text).toMatch(/kept \d+/)
    }), 30_000)

  it.live("a stuck command is ended, and one that crashes starts again only as often as asked", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      const base = { sessionID: "ses_jobs", dir }
      const [stuck, crashed] = yield* Effect.all([
        LaptopJobs.start({ ...base, id: `stuck-${process.pid}`, command: "sleep 60", silentMs: 2_500 }),
        LaptopJobs.start({ ...base, id: `crash-${process.pid}`, command: "echo try; exit 3", maxRestarts: 1 }),
      ])
      const [slow, broken] = yield* Effect.all([stuck.wait(), crashed.wait()], { concurrency: 2 })
      expect(slow.stopReason).toBe("hung_max_restarts")
      expect(broken.stopReason).toBe("crashed_max_restarts")
      expect(crashed.tail().match(/try/g)).toHaveLength(2)
    }), 30_000)

  it.live("a note stays with the session, and a stage without a handoff gets one from the conversation", () =>
    Effect.gen(function* () {
      const { call, sessionID } = yield* setup("once")
      expect((yield* call("laptop_task", { action: "note", note: "the printer is called Olga" })).text).toContain("noted")
      expect(LaptopMemory.readWorkingNotes(sessionID)).toContain("- the printer is called Olga")
      const turns = Array.from({ length: 5 }, (_, index) => ({ id: `m${index}`, role: "assistant" as const, text: `found invoice ${index}`, at: "" }))
      expect(LaptopMemory.compactAtBoundary({ taskID: sessionID, stepBoundary: true, turns, maxInlineTurns: 2 }).handoffSummary).toContain("found invoice 0")
    }))

  it.live("two macros that did the same with other values become one with parameters", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      yield* withEnv({ OPENCODE_HARNESS_HOME: dir }, () => Effect.gen(function* () {
        const steps = LaptopMacro.compile("x", [
          { tool: "laptop_system", input: { action: "volume" }, ok: true },
          { tool: "laptop_system", input: { action: "volume", level: 50 }, ok: true },
          { tool: "laptop_macro", input: { action: "save", name: "a" }, ok: true },
        ]).steps
        expect(steps).toEqual([{ tool: "laptop_system", input: { action: "volume", level: 50 } }])
        const macro = (name: string, text: string) =>
          Effect.promise(() => Bun.write(path.join(dir, "macros", `${name}.json`), JSON.stringify({ name, steps: [{ tool: "laptop_system", input: { action: "clipboard_write", text } }] })))
        yield* macro("one", "Monday")
        yield* macro("two", "Tuesday")
        const { call } = yield* setup("once")
        expect((yield* call("laptop_macro", { action: "distill", name: "days", from: ["one", "two"] })).text).toContain("arg_1")
        const file = path.join(dir, "macros", "days.json")
        const made = yield* Effect.promise(() => Bun.file(file).json())
        expect(made.steps[0].input.text).toBe("{{arg_1}}")
        yield* Effect.promise(() => Bun.write(file, JSON.stringify({ ...made, stats: { runs: 3, successes: 1, failures: 2, consecutiveFailures: 2 } })))
        expect((yield* call("laptop_macro", { action: "admit", name: "days" })).text).toContain("failed in 2 of 3 runs")
      }))
    }))

  it.live("the person gets scripts and service files to run themselves; nothing is installed", () =>
    Effect.gen(function* () {
      const { call } = yield* setup("reject")
      expect((yield* call("laptop_virtual", { action: "guest_script", target: "windows" })).text).toContain("qemu-img create")
      expect((yield* call("laptop_trigger", { action: "at_login" })).text).toContain("service start")
      expect((yield* call("laptop_trigger", { action: "status" })).text).toContain("screened")
      expect((yield* call("laptop_gateway", { action: "status" })).text).toContain("waitingForThePerson")
      expect((yield* call("laptop_doctor", {})).text).toContain("containers: not used")
      expect((yield* call("laptop_system", { action: "clipboard_in" }).pipe(Effect.exit))._tag).toBe("Failure")
    }), 30_000)

  it.live("a password card gives back a handle's worth, and is never sent to a phone", () =>
    Effect.gen(function* () {
      const card: LaptopCards.Card = { title: "Sign in", fields: [{ type: "secret", id: "pw", label: "Password", host: "github.com" }], actions: [{ id: "ok", label: "OK" }] }
      const { call } = yield* setup("once")
      expect((yield* call("laptop_card", { card, via: "phone" })).text).toContain("never sent through a chat")
      expect(LaptopCards.toText(card)).toContain("typed only on the computer")
      expect(LaptopCards.html(card, "n")).toContain('type="password"')
      const answer = yield* LaptopCards.serve(card, {
        timeout: Duration.seconds(5),
        open: (url) => Effect.promise(() => fetch(url, { method: "POST", body: JSON.stringify({ action: "ok", checked: [], secrets: { pw: "hunter2" } }) })).pipe(Effect.asVoid),
      })
      expect(answer.secrets).toEqual({ pw: "hunter2" })
    }))
})

describe("laptop parts", () => {
  it.effect("a loading sign is a small part that keeps moving; a cursor and a new page are not", () =>
    Effect.sync(() => {
      const spin = [0, 1, 2, 3].map((at) => picture(200, 200, { x: 90 + (at % 2) * 10, y: 90, width: 10, height: 20 }))
      const cursor = [0, 1, 2, 3].map((at) => picture(200, 200, at % 2 ? { x: 50, y: 50, width: 2, height: 16 } : undefined))
      const page = [picture(200, 200), picture(200, 200, { x: 0, y: 0, width: 200, height: 150 }), picture(200, 200), picture(200, 200)]
      expect(LaptopChange.stillLoading(spin)).toBe(true)
      expect(LaptopChange.stillLoading(cursor)).toBe(false)
      expect(LaptopChange.stillLoading(page)).toBe(false)
      expect(LaptopChange.stillLoading([picture(20, 20), picture(20, 20), picture(20, 20)])).toBe(false)
      expect(LaptopChange.stillLoading([])).toBe(false)
    }))

  it.effect("a point in a window's picture becomes a point on the screen", () =>
    Effect.sync(() => {
      const origin = LaptopDesk.pictureOrigin({ x: 100, y: 50, width: 800, height: 630 }, { width: 1200, height: 900 })
      expect(origin).toEqual({ x: 100, y: 80, scale: 1.5 })
      expect(LaptopVision.fromWindowPoint(origin, LaptopVision.centerOfBounds({ x: 290, y: 140, width: 20, height: 20 }), origin.scale)).toEqual({ x: 300, y: 180 })
    }))

  it.live("the clipboard of a virtual display is its own", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      const bin = path.join(dir, "bin")
      yield* Effect.promise(() => Bun.write(path.join(bin, "xclip"), `#!/bin/sh\ncat > "${dir}/clip-$DISPLAY"\n`))
      yield* Effect.promise(() => fs.chmod(path.join(bin, "xclip"), 0o755))
      yield* withEnv({ PATH: `${bin}:${process.env.PATH}` }, () =>
        LaptopSystem.clipboardWrite("hidden").pipe(Effect.provideService(LaptopVision.DisplayEnv, { DISPLAY: ":77", XDG_SESSION_TYPE: "x11", WAYLAND_DISPLAY: undefined })),
      )
      expect(yield* Effect.promise(() => Bun.file(path.join(dir, "clip-:77")).text())).toBe("hidden")
      expect(LaptopRisk.classify({ tool: "laptop_system", input: { action: "clipboard_out" } })?.category).toBe("data_export")
    }))

  it.live("the vision helper asks a model server and prints a box; quotes in its settings stay text", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      const image = path.join(dir, "screen.png")
      yield* Effect.promise(() => Bun.write(image, "png"))
      const asked: string[] = []
      const server = Bun.serve({
        port: 0,
        fetch: async (request) => {
          asked.push(await request.text())
          return Response.json({ choices: [{ message: { content: "click(start_box='(120, 48)')" } }] })
        },
      })
      servers.push(server)
      const command = LaptopVision.buildUiTarsCommand({ endpoint: `http://127.0.0.1:${server.port}/v1`, model: `it's $(touch ${dir}/no)` })
      const boxes = yield* LaptopVision.groundWith(image, command, { label: "gear icon" })
      expect(boxes[0]).toMatchObject({ text: "gear icon", x: 112, y: 40, width: 16 })
      expect(JSON.parse(asked[0]!).model).toBe(`it's $(touch ${dir}/no)`)
      expect(yield* Effect.promise(() => Bun.file(path.join(dir, "no")).exists())).toBe(false)
    }))

  it.live("a guest image script keeps a strange path as text", () =>
    Effect.gen(function* () {
      const script = LaptopVm.buildGuestImageScript({ guestOs: "linux", outputImage: "/tmp/a'$(id).qcow2" })
      const shown = yield* LaptopVision.exec("bash", ["-c", script.replace("qemu-img create", "true")])
      expect(shown).toContain("/tmp/a'$(id).qcow2")
    }))
})
