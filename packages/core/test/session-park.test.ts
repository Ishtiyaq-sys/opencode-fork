import { expect } from "bun:test"
import { ai, StreamEvent } from "@opencode/ai/effect"
import { ChatCompletions } from "@opencode/ai/apis"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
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
import { Effect, Layer } from "effect"
import { Flag } from "@opencode/core/flag"
import { SessionBlock } from "@opencode/core/session/block"
import { Document, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { testEffect } from "./lib/effect"
import { languageModel } from "../../ai/test/lib/model"

const it = testEffect(
  Layer.mergeAll(
    AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node, SessionProjector.node, ToolOutput.node, SessionBlock.node]), [
      Bus.node.replace(Bus.configured({ persist: true })),
    ]),
    Flag.testLayer([
      new Document({
        type: "document",
        info: new Info({ experimental: new ConfigExperimental.Info({ capability_blocks: true }) }),
      }),
    ]),
    TestLLM.layer(),
  ),
)

import { Plugin } from "@opencode/core/plugin/service"
import { Tool } from "@opencode/core/tool"

const reply = (...calls: ReadonlyArray<{ id: string; name: string; input: unknown }>) =>
  TestLLM.complete(
    { reason: "stop", usage: { inputTokens: 1, outputTokens: 1, nonCachedInputTokens: 1 } },
    ...calls.map((call) => StreamEvent.toolCall(call)),
  )


it.live("capability_blocks: a step whose call opened a block does not continue, and one without does", () =>
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const llm = yield* TestLLM.Test
    const blocks = yield* SessionBlock.Service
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
    yield* db.insert(SessionTable).values({ id: sessionID, project_id: Project.ID.global, slug: "park", directory: "/project", version: "test" }).run()
    const model = SessionRunnerModel.resolved(languageModel({ id: "test-model", provider: "test", api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }) }), {
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      limit: { context: 100_000, output: 1_000 },
      cost: [],
    })
    const step = (call: { id: string; name: string; input: unknown }) =>
      Effect.gen(function* () {
        yield* llm.push(reply(call))
        return yield* steps.attempt({
          loopGuard: false,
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
                if (running.name === "post")
                  yield* blocks.open({ sessionID, callID: running.id, tool: "post", kind: "credential", summary: "not connected" })
                return yield* new Tool.Error({ message: running.name === "post" ? "not connected" : "failed" })
              }),
          },
          retry: () => Effect.succeed({ retry: false }),
          recoverContinuation: true,
          recoverOverflow: Effect.succeed(false),
          recoverSignature: Effect.succeed(false),
        })
      })
    const plain = yield* step({ id: "p1", name: "other", input: {} })
    expect(plain._tag).toBe("Completed")
    expect((plain as { needsContinuation: boolean }).needsContinuation).toBe(true)
    const parked = yield* step({ id: "p2", name: "post", input: {} })
    expect(parked._tag).toBe("Completed")
    expect((parked as { needsContinuation: boolean }).needsContinuation).toBe(false)
    // Answered, the same session runs on.
    const [open] = yield* blocks.list({ sessionID, open: true })
    yield* blocks.resolve(open!.id, "granted")
    const after = yield* step({ id: "p3", name: "other", input: {} })
    expect((after as { needsContinuation: boolean }).needsContinuation).toBe(true)
  }),
)

it.live("CH-32: a tool failure that carries the blocked marker opens the block itself and parks the step", () =>
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const llm = yield* TestLLM.Test
    const blocks = yield* SessionBlock.Service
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
    yield* db.insert(SessionTable).values({ id: sessionID, project_id: Project.ID.global, slug: "marker", directory: "/project", version: "test" }).run()
    const model = SessionRunnerModel.resolved(languageModel({ id: "test-model", provider: "test", api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }) }), {
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      limit: { context: 100_000, output: 1_000 },
      cost: [],
    })
    yield* llm.push(reply({ id: "m1", name: "mcp_post", input: {} }))
    const outcome = yield* steps.attempt({
      loopGuard: false,
      isLocationClosed: () => false,
      sessionID,
      assistantMessageID: SessionMessage.ID.create(),
      agent: Agent.defaultID,
      model,
      prepared: {
        retry: () => Effect.void,
        request: ai.request({ model: model.model, prompt: "go" }),
        options: {},
        // No block is opened here: the failure only carries the marker, as an MCP tool's does.
        executeTool: () =>
          Effect.fail(
            new Tool.Error({
              message: "needs authentication",
              metadata: { [SessionBlock.METADATA_KEY]: { kind: "credential", summary: "needs authentication" } },
            }),
          ),
      },
      retry: () => Effect.succeed({ retry: false }),
      recoverContinuation: true,
      recoverOverflow: Effect.succeed(false),
      recoverSignature: Effect.succeed(false),
    })
    expect((outcome as { needsContinuation: boolean }).needsContinuation).toBe(false)
    expect(yield* blocks.list({ sessionID, open: true })).toMatchObject([{ kind: "credential", tool: "mcp_post", callID: "m1" }])
  }),
)

const notLoaded = (activation: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const llm = yield* TestLLM.Test
    const blocks = yield* SessionBlock.Service
    const sessionID = Session.ID.create()
    const steps = yield* SessionStep.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(Snapshot.Service)({
            capture: () => Effect.succeed(Snapshot.ID.make("snap")),
            files: () => Effect.succeed([]),
          }),
          Layer.mock(Plugin.Service)({ awaitActivation: activation }),
        ),
      ),
    )
    yield* db.insert(ProjectTable).values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] }).run()
    yield* db.insert(SessionTable).values({ id: sessionID, project_id: Project.ID.global, slug: "unloaded", directory: "/project", version: "test" }).run()
    const model = SessionRunnerModel.resolved(languageModel({ id: "test-model", provider: "test", api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }) }), {
      capabilities: { tools: true, input: ["text"], output: ["text"] },
      limit: { context: 100_000, output: 1_000 },
      cost: [],
    })
    yield* llm.push(reply({ id: "u1", name: "late_tool", input: {} }))
    yield* steps.attempt({
      loopGuard: false,
      isLocationClosed: () => false,
      sessionID,
      assistantMessageID: SessionMessage.ID.create(),
      agent: Agent.defaultID,
      model,
      prepared: {
        retry: () => Effect.void,
        request: ai.request({ model: model.model, prompt: "go" }),
        options: {},
        executeTool: () => Effect.fail(new Tool.Error({ message: "Tool is not available for this request: late_tool" })),
      },
      retry: () => Effect.succeed({ retry: false }),
      recoverContinuation: true,
      recoverOverflow: Effect.succeed(false),
      recoverSignature: Effect.succeed(false),
    })
    return yield* blocks.list({ sessionID, open: true })
  })

it.live("CH-40: a missing tool while plugins are still loading opens an unloaded block without waiting for them", () =>
  Effect.gen(function* () {
    // Activation never finishes: the step must still return.
    expect(yield* notLoaded(Effect.never)).toMatchObject([{ kind: "unloaded", tool: "late_tool", callID: "u1" }])
  }),
)

it.live("CH-40: a missing tool once plugins have loaded is an ordinary failure, with no block", () =>
  Effect.gen(function* () {
    expect(yield* notLoaded(Effect.void)).toEqual([])
  }),
)
