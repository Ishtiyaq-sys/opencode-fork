import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Orchestration } from "@opencode/schema/orchestration"
import { Effect, Layer, Ref } from "effect"
import { git, initRepo } from "./fixture/git"
import { withEnv } from "./fixture/env"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "./lib/orchestration"
import { executeTool } from "./lib/tool"

// Child processes and real git drive these tests, so they run on the live clock.
const it = testEffect(Layer.empty)
const REVIVE = path.resolve(import.meta.dir, "../src/orchestration/supervisor/revive.ts")

const installed = (home: string) =>
  Effect.promise(async () => {
    const child = Bun.spawn(["bun", REVIVE, "install"], { env: { ...process.env, OPENCODE_HARNESS_HOME: home }, stdout: "pipe", stderr: "pipe" })
    await child.exited
  })

describe("Phase 8: the evolve tool", () => {
  it.live("every action asks a human, remembers nothing, and an unattended run is refused", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      yield* installed(home.path)
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR)
      const asked = yield* Ref.make<ReadonlyArray<string>>([])
      const unsubscribe = yield* h.bus.listen((event) => {
        if (event.type !== Permission.Event.Asked.type) return Effect.void
        const request = event.data as { id: never; action: string; resources: string[] }
        return Ref.update(asked, (list) => [...list, `${request.action}: ${request.resources[0]}`]).pipe(
          Effect.andThen(h.permissions.reply({ requestID: request.id, reply: "once" }).pipe(Effect.ignore)),
        )
      })
      yield* Effect.addFinalizer(() => unsubscribe)
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const call = (id: string, input: unknown) =>
            executeTool(h.tools, {
              sessionID: h.caller.id,
              agent: h.caller.agent!,
              messageID: SessionMessage.ID.make(`msg_${id}`),
              call: { type: "tool-call", id, name: "orchestration_evolve", input },
            })
          expect(JSON.stringify(yield* call("status", { action: "status" }))).toContain('current')
          expect(yield* Ref.get(asked)).toEqual([])
          expect((yield* call("scout", { action: "scout" })).status).toBe("completed")
          const asks = yield* Ref.get(asked)
          expect(asks).toHaveLength(1)
          expect(asks[0]).toStartWith("orchestration_evolve: scout for upgrade proposals [")
          const unattended = yield* call("rollback", { action: "rollback" }).pipe(
            Effect.provideService(Permission.Unattended, [{ action: "*", resource: "*", effect: "allow" }]),
          )
          expect(unattended.status).toBe("error")
          expect(JSON.stringify(unattended)).toContain("refused without a human present")
        }),
      )
    }),
  )

  it.live("the scout turns three similar recorded lessons into a proposal once a week", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      yield* installed(home.path)
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR)
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? h.permissions.reply({ requestID: (event.data as { id: never }).id, reply: "once" }).pipe(Effect.ignore)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      yield* Effect.forEach(
        ["Slack", "Teams", "Obsidian"],
        (app) =>
          h.ledger.recordLesson({
            runID: Orchestration.RunID.make("orn_pain"),
            nodeID: Orchestration.NodeID.make("15-0000"),
            paths: [],
            text: `AT-SPI snapshot of '${app}' returned an empty tree after ${app.length * 111}ms`,
          } as never),
        { discard: true },
      )
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const call = (id: string, input: unknown) =>
            executeTool(h.tools, {
              sessionID: h.caller.id,
              agent: h.caller.agent!,
              messageID: SessionMessage.ID.make(`msg_${id}`),
              call: { type: "tool-call", id, name: "orchestration_evolve", input },
            })
          const first = JSON.stringify(yield* call("one", { action: "scout" }))
          expect(first).toContain("scanned now")
          expect(first).toContain("Fix a recurring failure (3x this week)")
          const second = JSON.stringify(yield* call("two", { action: "scout" }))
          expect(second).toContain("under a week old")
          expect(second).toContain("recurring failure")
          expect(JSON.stringify(yield* call("three", { action: "proposals" }))).toContain("recurring failure")
        }),
      )
    }),
  )

  it.live("an upgrade needs a goal and a configured tournament runner, and promotes nothing without them", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      yield* Effect.addFinalizer(() => Effect.promise(() => Bun.$`chmod -R u+w ${home.path}`.quiet().nothrow()))
      yield* installed(home.path)
      const blue = path.join(home.path, "slots", "blue")
      yield* Effect.promise(async () => {
        await fs.mkdir(blue, { recursive: true })
        await initRepo(blue)
        await Bun.write(path.join(blue, "router.ts"), "export const tier = 'cheap'\n")
        await git(blue, "add", ".")
        await git(blue, "commit", "-q", "-m", "v1")
        await fs.mkdir(path.join(home.path, "eval-vault", "tasks"), { recursive: true })
        await Bun.write(
          path.join(home.path, "eval-vault", "tasks", "t.json"),
          JSON.stringify({ id: "t", domain: "15-0000", mission: "m", checks: [{ type: "file-exists", path: "x" }] }),
        )
        const seal = Bun.spawn(["bun", REVIVE, "seal"], { env: { ...process.env, OPENCODE_HARNESS_HOME: home.path }, stdout: "pipe" })
        await seal.exited
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
        settings: { evolution: { runner: "true", checks: ["true"] } },
      })
      const unsubscribe = yield* h.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? h.permissions.reply({ requestID: (event.data as { id: never }).id, reply: "once" }).pipe(Effect.ignore)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribe)
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const missing = yield* executeTool(h.tools, {
            sessionID: h.caller.id,
            agent: h.caller.agent!,
            messageID: SessionMessage.ID.make("msg_goal"),
            call: { type: "tool-call", id: "goal", name: "orchestration_evolve", input: { action: "upgrade" } },
          })
          expect(JSON.stringify(missing)).toContain("upgrade needs a goal")
        }),
      )
      const bare = yield* orchestrationLayer(ROUTING_FIXTURE_DIR)
      const unsubscribeBare = yield* bare.bus.listen((event) =>
        event.type === Permission.Event.Asked.type
          ? bare.permissions.reply({ requestID: (event.data as { id: never }).id, reply: "once" }).pipe(Effect.ignore)
          : Effect.void,
      )
      yield* Effect.addFinalizer(() => unsubscribeBare)
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const result = yield* executeTool(bare.tools, {
            sessionID: bare.caller.id,
            agent: bare.caller.agent!,
            messageID: SessionMessage.ID.make("msg_norunner"),
            call: { type: "tool-call", id: "norunner", name: "orchestration_evolve", input: { action: "upgrade", goal: "Cache the router lookups" } },
          })
          expect(JSON.stringify(result)).toContain("evolution.runner")
        }),
      )
      expect(yield* Effect.promise(() => fs.readlink(path.join(home.path, "current")).catch(() => ""))).toBe("")
    }),
  )
})
