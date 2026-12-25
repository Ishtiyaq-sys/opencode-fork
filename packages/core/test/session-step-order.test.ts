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

it.live("runs mutating calls of one step in call order while read-only calls stay parallel", () =>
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
    yield* db
      .insert(ProjectTable)
      .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
      .run()
    yield* db
      .insert(SessionTable)
      .values({ id: sessionID, project_id: Project.ID.global, slug: "order", directory: "/project", version: "test" })
      .run()
    const model = SessionRunnerModel.resolved(
      languageModel({ id: "test-model", provider: "test", api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }) }),
      {
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        limit: { context: 100_000, output: 1_000 },
        cost: [],
      },
    )
    yield* llm.push(
      TestLLM.complete(
        { reason: "stop", usage: { inputTokens: 1, outputTokens: 1, nonCachedInputTokens: 1 } },
        StreamEvent.toolCall({ id: "w1", name: "write", input: {} }),
        StreamEvent.toolCall({ id: "r1", name: "read", input: {} }),
        StreamEvent.toolCall({ id: "w2", name: "write", input: {} }),
        StreamEvent.toolCall({ id: "s1", name: "shell", input: { command: "sleep 1" } }),
      ),
    )
    const log: Array<string> = []
    yield* steps.attempt({
      harness: { version: "test-build", flags: ["harness_probe"] },
      isLocationClosed: () => false,
      sessionID,
      assistantMessageID: SessionMessage.ID.create(),
      agent: Agent.defaultID,
      model,
      prepared: {
        retry: () => Effect.void,
        request: ai.request({ model: model.model, prompt: "go" }),
        options: {},
        executeTool: ({ call }) =>
          Effect.gen(function* () {
            log.push(`start ${call.id}`)
            yield* Effect.sleep(call.id === "w1" ? 60 : 5)
            log.push(`end ${call.id}`)
            return { content: [{ type: "text", text: "ok" }] }
          }),
      },
      retry: () => Effect.succeed({ retry: false }),
      recoverContinuation: true,
      recoverOverflow: Effect.succeed(false),
      recoverSignature: Effect.succeed(false),
    })
    const started = yield* db.select().from(EventTable).where(eq(EventTable.aggregate_id, sessionID)).all()
    expect(started.find((row) => row.type === "session.step.started.1")?.data).toMatchObject({
      harness: { version: "test-build", flags: ["harness_probe"] },
    })
    expect(log.indexOf("start w2")).toBeGreaterThan(log.indexOf("end w1"))
    expect(log.indexOf("start s1")).toBeLessThan(log.indexOf("end w1"))
    expect(log.indexOf("start r1")).toBeLessThan(log.indexOf("end w1"))
  }),
)
