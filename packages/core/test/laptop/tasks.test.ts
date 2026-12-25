import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopRisk } from "@opencode/core/orchestration/laptop/risk"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Effect, Exit, Layer } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

const it = testEffect(Layer.succeed(LaptopSandbox.Enforce, false))

/** The real plugin with a person who gives `reply` to every question; `asked` holds what they were shown. */
const setup = (reply: "once" | "reject", onAsk: () => Promise<void> = async () => {}) =>
  Effect.gen(function* () {
    const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
    const asked: string[] = []
    const unsubscribe = yield* h.bus.listen((event) => {
      if (event.type !== Permission.Event.Asked.type) return Effect.void
      const request = event.data as Permission.Request
      asked.push(request.resources.join())
      return Effect.promise(onAsk).pipe(Effect.andThen(h.permissions.reply({ requestID: request.id, reply })), Effect.ignore)
    })
    yield* Effect.addFinalizer(() => unsubscribe)
    let count = 0
    const call = (name: string, input: unknown, agent = LaptopPlugin.AGENT) =>
      executeTool(h.tools, {
        sessionID: h.caller.id,
        agent,
        messageID: SessionMessage.ID.make(`msg_task${count}`),
        call: { type: "tool-call", id: `task${count++}`, name, input },
      }).pipe(Effect.map((result) => ({ status: result.status, text: JSON.stringify(result) })))
    return { call, asked }
  })

describe("5.1: laptop job tools are reachable through the plugin", () => {
  it.live("a file leaves only after the owner approves the list, and a refusal keeps it", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      yield* Effect.promise(() => fs.writeFile(path.join(dir, "a.txt"), "hello"))
      const destination = path.join(dir, "out", "a.txt")
      const stage = { action: "stage", file: path.join(dir, "a.txt"), destination }
      const no = yield* setup("reject")
      expect((yield* no.call("laptop_outbox", stage)).text).toContain("Nothing leaves until release is approved")
      // Declining ends the call itself, so the model never gets a result to argue with.
      expect(Exit.isFailure(yield* no.call("laptop_outbox", { action: "release" }).pipe(Effect.exit))).toBe(true)
      expect(yield* Effect.promise(() => Bun.file(destination).exists())).toBe(false)

      const yes = yield* setup("once")
      yield* yes.call("laptop_outbox", stage)
      expect((yield* yes.call("laptop_outbox", { action: "release" })).text).toContain(`released ${destination}`)
      expect(yes.asked.join()).toContain(`a.txt (5 bytes) to ${destination}`)
      expect(yield* Effect.promise(() => Bun.file(destination).text())).toBe("hello")
      expect((yield* yes.call("laptop_outbox", { ...stage, file: path.join(process.env.HOME!, ".ssh", "id_rsa") })).text).toContain("credential path")
    }))

  it.live("a job's stages carry their handoff on, and the report names what was not done", () =>
    Effect.gen(function* () {
      const { call } = yield* setup("once")
      const stage = (title: string) => ({ title, goal: `${title} the invoices`, expectedResult: "done" })
      const made = (yield* call("laptop_task", { action: "create_job", title: "Invoices", stages: [stage("Collect"), stage("File")] })).text
      const job = /job (\S+?)\\+n/.exec(made)![1]!
      const [first, second] = [...made.matchAll(/\\+n([^:\\]+): (?:Collect|File)/g)].map((match) => match[1]!)
      expect((yield* call("laptop_task", { action: "start_stage", job, stage: first })).text).toContain("Collect the invoices")
      const handoff = /handoff: ([^"\\]+)/.exec((yield* call("laptop_task", { action: "complete_stage", job, stage: first, passed: true, summary: "12 found", handoff: "12 files in ~/in" })).text)![1]!
      expect((yield* call("laptop_task", { action: "resume_job", job })).text).toContain(`next: ${second}`)
      expect((yield* call("laptop_task", { action: "start_stage", job, stage: second })).text).toContain(handoff)
      yield* call("laptop_plan", { action: "create", task: "file invoices", steps: [{ goal: "open the form", expectedResult: "form visible" }] })
      const report = (yield* call("laptop_task", { action: "report", outcome: "partial", uncertainties: ["the March total"] })).text
      expect(report).toContain("open the form")
      expect(report).toContain("the March total")
      expect((yield* call("laptop_task", { action: "templates" })).text).toContain(":")
    }))

  it.live("a takeover waits for the person and reports what they changed", () =>
    Effect.gen(function* () {
      const dir = (yield* tmpdirScoped()).path
      const tree = path.join(dir, "tree.json")
      const windows = (...names: string[]) => JSON.stringify(names.map((name, index) => ({ path: [index], role: "application", name, children: [] })))
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(dir, "bin"))
        await fs.writeFile(tree, windows("Mail"))
        await fs.writeFile(path.join(dir, "bin", "python3"), `#!/bin/sh\ncat "${tree}"\n`, { mode: 0o755 })
      })
      yield* withEnv({ PATH: `${path.join(dir, "bin")}:/usr/bin:/bin` }, () =>
        Effect.gen(function* () {
          const { call, asked } = yield* setup("once", () => fs.writeFile(tree, windows("Mail", "Bank")))
          const done = yield* call("laptop_takeover", { reason: "Sign in to the bank." })
          expect(asked.join()).toContain("take over: Sign in to the bank.")
          expect(done.text).toContain("Bank")
        }),
      )
    }))

  it.live("only the laptop agent may use them, and a session that read an injection cannot send or write", () =>
    Effect.gen(function* () {
      const { call } = yield* setup("once")
      expect((yield* call("laptop_task", { action: "templates" }, "build" as never)).status).not.toBe("completed")
      expect((yield* call("laptop_virtual", { action: "attach", target: "nonsense" })).text).toContain("android:<adb serial>")
      expect(LaptopRisk.blockedWhenTainted("laptop_outbox", { action: "release" })).toBe(true)
      expect(LaptopRisk.blockedWhenTainted("laptop_document", { action: "merge" })).toBe(true)
      expect(LaptopRisk.blockedWhenTainted("laptop_virtual", { action: "attach" })).toBe(true)
      expect(LaptopRisk.blockedWhenTainted("laptop_document", { action: "text" })).toBe(false)
    }))
})
