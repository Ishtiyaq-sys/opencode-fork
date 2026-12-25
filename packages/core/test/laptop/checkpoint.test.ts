import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopCheckpoint } from "@opencode/core/orchestration/laptop/checkpoint"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Effect, Layer, Ref } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

// These tests act on a fake real desktop; item 0.6 refuses that while the sandbox is enforced.
const it = testEffect(Layer.succeed(LaptopSandbox.Enforce, false))

const fixtures = (dir: string, scripts: Record<string, string>) =>
  Effect.promise(async () => {
    const bin = path.join(dir, "bin")
    await fs.mkdir(bin, { recursive: true })
    await Promise.all(
      Object.entries(scripts).map(([name, body]) =>
        fs.writeFile(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${dir}/calls.log"\n${body}\n`, { mode: 0o755 }),
      ),
    )
    return bin
  })
const calls = (dir: string) => Effect.promise(() => fs.readFile(path.join(dir, "calls.log"), "utf8").catch(() => ""))

const TREE = JSON.stringify([
  { path: [1], role: "application", name: "Mail", children: [{ path: [1, 0], role: "push button", name: "Send" }] },
])

const call = (h: { tools: Parameters<typeof executeTool>[0]; caller: { id: string } }, id: string, name: string, input: unknown) =>
  executeTool(h.tools, {
    sessionID: h.caller.id as never,
    agent: LaptopPlugin.AGENT,
    messageID: SessionMessage.ID.make(`msg_${id}`),
    call: { type: "tool-call", id, name, input },
  })

const approveAll = (h: Effect.Success<ReturnType<typeof orchestrationLayer>>) =>
  Effect.gen(function* () {
    const unsubscribe = yield* h.bus.listen((event) =>
      event.type === Permission.Event.Asked.type
        ? h.permissions.reply({ requestID: (event.data as Permission.Request).id, reply: "once" }).pipe(Effect.ignore)
        : Effect.void,
    )
    yield* Effect.addFinalizer(() => unsubscribe)
  })

describe("F1: the checkpoint file", () => {
  it.live("round-trips, survives a torn write as absent, and resolves side effects", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      expect(LaptopCheckpoint.read("ses_a", dir.path)).toBeUndefined()
      LaptopCheckpoint.update("ses_a", (current) => ({ ...current, stepCount: 3, workspaceId: "ws1" }), dir.path)
      expect(LaptopCheckpoint.read("ses_a", dir.path)).toMatchObject({ sessionID: "ses_a", stepCount: 3, workspaceId: "ws1" })
      yield* Effect.promise(() => fs.writeFile(path.join(dir.path, "ses_b.json"), '{"sessionID":'))
      expect(LaptopCheckpoint.read("ses_b", dir.path)).toBeUndefined()

      const key = LaptopCheckpoint.effectKey("ses_a", "laptop_desktop", { name: "Send", app: "Mail" })
      expect(LaptopCheckpoint.effectKey("ses_a", "laptop_desktop", { app: "Mail", name: "Send" })).toBe(key)
      expect(LaptopCheckpoint.effectKey("ses_b", "laptop_desktop", { app: "Mail", name: "Send" })).not.toBe(key)
      LaptopCheckpoint.beginEffect("ses_a", { key, tool: "laptop_desktop", summary: "Send" }, dir.path)
      const crashed = LaptopCheckpoint.effectWarnings(LaptopCheckpoint.read("ses_a", dir.path), "other")
      expect(crashed.join(" ")).toContain("may already have happened")
      LaptopCheckpoint.endEffect("ses_a", key, "done", dir.path)
      expect(LaptopCheckpoint.effectWarnings(LaptopCheckpoint.read("ses_a", dir.path), "other")).toEqual([])
      expect(LaptopCheckpoint.effectWarnings(LaptopCheckpoint.read("ses_a", dir.path), key).join(" ")).toContain("already completed")
    }),
  )
})

describe("F1: a restarted plugin resumes the Session's laptop state", () => {
  it.live("the plan and step counter carry over, and a lost workspace fails instead of acting on the real desktop", () =>
    Effect.gen(function* () {
      const first = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      yield* approveAll(first)
      const created = yield* call(first, "plan1", "laptop_plan", {
        action: "create",
        task: "file the invoice",
        steps: [{ goal: "open the form", expectedResult: "form visible" }],
      })
      expect(created.status).toBe("completed")
      const saved = LaptopCheckpoint.read(first.caller.id)
      expect(saved?.plan?.task).toBe("file the invoice")
      expect(saved?.stepCount).toBe(1)

      // A new plugin instance has empty memory, as after a crash; give it the first Session's checkpoint.
      const second = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      yield* approveAll(second)
      LaptopCheckpoint.update(second.caller.id, () => ({ ...saved!, sessionID: second.caller.id }))
      const status = yield* call(second, "plan2", "laptop_plan", { action: "status" })
      expect(JSON.stringify(status)).toContain("file the invoice")
      expect(LaptopCheckpoint.read(second.caller.id)?.stepCount).toBe(2)

      LaptopCheckpoint.update(second.caller.id, (current) => ({ ...current, workspaceId: "ws-gone" }))
      const lost = yield* Effect.exit(call(second, "screen", "laptop_screen", { action: "capture" }))
      expect(JSON.stringify(lost)).toContain("could not be reattached")
      const stopped = yield* call(second, "stop", "laptop_virtual", { action: "stop" })
      expect(stopped.status).toBe("completed")
      expect(LaptopCheckpoint.read(second.caller.id)?.workspaceId).toBeUndefined()
    }),
  )
})

describe("E6: a risky side effect is never repeated silently", () => {
  it.live("a completed send is recorded, and a crash between action and record is announced on the next risky ask", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* fixtures(dir.path, { python3: `case "$3" in tree) echo '${TREE}';; *) echo "[]";; esac` })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const asked = yield* Ref.make<ReadonlyArray<{ resource: string; reason: string }>>([])
      const unsubscribe = yield* h.bus.listen((event) => {
        if (event.type !== Permission.Event.Asked.type) return Effect.void
        const request = event.data as Permission.Request
        const reason = String((request.metadata as { reason?: unknown } | undefined)?.reason ?? "")
        return Ref.update(asked, (list) =>
          request.action === LaptopPlugin.RISK_ACTION ? [...list, ...request.resources.map((resource) => ({ resource, reason }))] : list,
        ).pipe(Effect.andThen(h.permissions.reply({ requestID: request.id, reply: "once" })), Effect.ignore)
      })
      yield* Effect.addFinalizer(() => unsubscribe)
      const input = { action: "act", app: "Mail", role: "push button", name: "Send" }
      const send = (id: string) => withEnv({ PATH: `${bin}:/usr/bin` }, () => call(h, id, "laptop_desktop", input))

      expect((yield* send("send1")).status).toBe("completed")
      const key = LaptopCheckpoint.effectKey(h.caller.id, "laptop_desktop", input)
      expect(LaptopCheckpoint.read(h.caller.id)?.effects).toMatchObject([{ key, status: "done", summary: expect.any(String) }])

      // The process died after the click but before its result was recorded.
      LaptopCheckpoint.beginEffect(h.caller.id, { key, tool: "laptop_desktop", summary: "Send" })
      expect((yield* send("send2")).status).toBe("completed")
      const second = (yield* Ref.get(asked))[1]
      expect(second?.resource).toContain("(possible repeat)")
      expect(second?.reason).toContain("may already have happened")
      expect((yield* calls(dir.path)).match(/act \[1,0\]/g)).toHaveLength(2)
      expect(LaptopCheckpoint.read(h.caller.id)?.effects.every((item) => item.status === "done")).toBe(true)
    }),
  )
})

describe("G2: access profiles", () => {
  it.live("each profile reaches exactly its paths, and secrets stay hidden in all of them", () =>
    Effect.sync(() => {
      const options = { home: "/home/u", workspaceDir: "/ws/files", folders: ["/home/u/Invoices"] }
      const workspace = LaptopSandbox.accessPolicy("workspace", options)
      expect(workspace.readWrite).toEqual(["/ws/files", "/home/u/Invoices"])
      expect(workspace.readOnly).toEqual([])
      const homeRo = LaptopSandbox.accessPolicy("home-ro", options)
      expect(homeRo.readWrite).toEqual(["/ws/files"])
      expect(homeRo.readOnly).toEqual(["/home/u"])
      expect(LaptopSandbox.accessPolicy("full", options).readWrite).toContain("/home/u")
      for (const policy of [workspace, homeRo, LaptopSandbox.accessPolicy("full", options)])
        expect(policy.hidden).toEqual(expect.arrayContaining(["/home/u/.ssh", "/home/u/.aws", "/home/u/.gnupg", "/home/u/.config/gh"]))
      expect(LaptopSandbox.widens("workspace", "full")).toBe(true)
      expect(LaptopSandbox.widens("full", "workspace")).toBe(false)
      expect(LaptopSandbox.widens("home-ro", "home-ro")).toBe(false)
    }),
  )

  it.live("the agent cannot widen the configured profile without the owner", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const asked = yield* Ref.make<ReadonlyArray<string>>([])
      const unsubscribe = yield* h.bus.listen((event) => {
        if (event.type !== Permission.Event.Asked.type) return Effect.void
        const request = event.data as Permission.Request
        return Ref.update(asked, (list) => [...list, ...request.resources]).pipe(
          Effect.andThen(
            h.permissions.reply({ requestID: request.id, reply: request.action === LaptopPlugin.RISK_ACTION ? "reject" : "once" }),
          ),
          Effect.ignore,
        )
      })
      yield* Effect.addFinalizer(() => unsubscribe)
      const refused = yield* Effect.exit(call(h, "wide", "laptop_virtual", { action: "start", profile: "full" }))
      expect(refused._tag).toBe("Failure")
      expect((yield* Ref.get(asked)).some((item) => item.startsWith("widen laptop access from workspace to full"))).toBe(true)

      const unattended = yield* Effect.exit(
        call(h, "wide2", "laptop_virtual", { action: "start", profile: "home-ro" }).pipe(
          Effect.provideService(Permission.Unattended, [{ action: "*", resource: "*", effect: "allow" }]),
        ),
      )
      expect(JSON.stringify(unattended)).toContain("Refused without a human present")
    }),
  )
})
