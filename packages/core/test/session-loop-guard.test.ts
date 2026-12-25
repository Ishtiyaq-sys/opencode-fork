import { expect } from "bun:test"
import { ai, StreamEvent } from "@opencode/ai/effect"
import { ChatCompletions } from "@opencode/ai/apis"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { EventTable } from "@opencode/core/event/sql"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStep } from "@opencode/core/session/runner/step"
import { SessionTable } from "@opencode/core/session/sql"
import { Snapshot } from "@opencode/core/snapshot"
import { ToolOutput } from "@opencode/core/tool-output"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { eq } from "drizzle-orm"
import { Effect, Layer } from "effect"
import { testEffect } from "./lib/effect"
import { languageModel } from "../../ai/test/lib/model"

const it = testEffect(
  Layer.merge(
    AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, SessionProjector.node, ToolOutput.node]), [
      Bus.node.replace(Bus.configured({ persist: true })),
    ]),
    TestLLM.layer(),
  ),
)

import { Tool } from "@opencode/core/tool"

const reply = (...calls: ReadonlyArray<{ id: string; name: string; input: unknown }>) =>
  TestLLM.complete(
    { reason: "stop", usage: { inputTokens: 1, outputTokens: 1, nonCachedInputTokens: 1 } },
    ...calls.map((call) => StreamEvent.toolCall(call)),
  )

it.live("loop_guard: an identical call that just failed is answered with the earlier failure, once, until something changes", () =>
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const llm = yield* TestLLM.Test
    const sessionID = Session.ID.create()
    const steps = yield* SessionStep.make.pipe(
      Effect.provide(
        Layer.mock(Snapshot.Service)({
          capture: () => Effect.succeed(Snapshot.ID.make("snap")),
          files: () => Effect.succeed([]),
        }),
      ),
    )
    yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] }).run()
    yield* db.insert(SessionTable).values({ id: sessionID, project_id: Project.ID.global, slug: "loop", directory: "/project", version: "test" }).run()
    const model = SessionRunnerModel.resolved(languageModel({ id: "test-model", provider: "test", api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }) }), {
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      limit: { context: 100_000, output: 1_000 },
      cost: [],
    })
    const executed: Array<string> = []
    const failures: Array<string> = []
    const step = (call: { id: string; name: string; input: unknown }, loopGuard = true) =>
      Effect.gen(function* () {
        yield* llm.push(reply(call))
        yield* steps.attempt({
          loopGuard,
          isLocationClosed: () => false,
          sessionID,
          assistantMessageID: SessionMessage.ID.create(),
          agent: Agent.defaultID,
          model,
          prepared: {
            retry: () => Effect.void,
            request: ai.request({ model: model.model, prompt: "go" }),
            options: {},
            executeTool: ({ call: running }) =>
              Effect.gen(function* () {
                executed.push(running.id)
                if (running.name === "flaky") return yield* new Tool.Error({ message: "connection refused" })
                return { content: [{ type: "text" as const, text: "ok" }] }
              }),
          },
          retry: () => Effect.succeed({ retry: false }),
          recoverContinuation: true,
          recoverOverflow: Effect.succeed(false),
          recoverSignature: Effect.succeed(false),
        })
        const rows = yield* db.select().from(EventTable).where(eq(EventTable.aggregate_id, sessionID)).all()
        failures.length = 0
        failures.push(...rows.filter((row) => row.type.startsWith("session.tool.failed")).map((row) => JSON.stringify(row.data)))
      })
    const flaky = (id: string) => ({ id, name: "flaky", input: { host: "db" } })

    yield* step(flaky("c1"))
    yield* step(flaky("c2"))
    // c2 was answered from the earlier failure and never ran.
    expect(executed).toEqual(["c1"])
    expect(failures.at(-1)).toContain("This identical call just failed: connection refused")
    // Told once: the next identical call is allowed to try again.
    yield* step(flaky("c3"))
    expect(executed).toEqual(["c1", "c3"])
    // A successful change to the files lifts the guard at once.
    yield* step({ id: "w", name: "write", input: {} })
    yield* step(flaky("c4"))
    yield* step(flaky("c5"))
    expect(executed).toEqual(["c1", "c3", "w", "c4"])
    // So does a command, which can start the server the call needed. It says nothing about files, so the ceiling below stays.
    yield* step({ id: "s", name: "shell", input: { command: "systemctl start db" } })
    yield* step(flaky("c5b"))
    expect(executed).toEqual(["c1", "c3", "w", "c4", "s", "c5b"])
    // Off, every call runs.
    yield* step(flaky("c6"), false)
    yield* step(flaky("c7"), false)
    expect(executed.slice(-2)).toEqual(["c6", "c7"])
    // CH-72: the ceiling extends only because files changed (the `write` above), once per extension, and resets on the next input.
    expect(steps.ceiling(sessionID, 1000, 999)).toBe(1000)
    expect(steps.ceiling(sessionID, 1000, 1000)).toBe(1250)
    expect(steps.ceiling(sessionID, 1000, 1250)).toBe(1250)
    expect(steps.ceiling(sessionID, 1000, 3)).toBe(1000)
    expect(steps.ceiling(Session.ID.create(), 1000, 1000)).toBe(1000)
  }),
)
