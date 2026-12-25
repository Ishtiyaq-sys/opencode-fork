import { describe, expect } from "bun:test"
import path from "path"
import { Message } from "@opencode/ai"
import { TestLLM } from "@opencode/ai/testing"
import { OrchestrationExecutive } from "@opencode/core/orchestration/executive"
import { ContextIntelligence } from "@opencode/core/session/context-intelligence"
import { Agent } from "@opencode/core/agent"
import { Flag } from "@opencode/core/flag"
import { Orchestration } from "@opencode/schema/orchestration"
import { OrchestrationData } from "@opencode/core/orchestration/data"
import { OrchestrationPlugin } from "@opencode/core/orchestration/plugin"
import { OrchestrationPrompt } from "@opencode/core/orchestration/prompt"
import { OrchestrationRun } from "@opencode/core/orchestration/run"
import { layer } from "@effect/platform-node/NodeFileSystem"
import { FSUtil } from "@opencode/util/fs-util"
import { Context, Effect, Exit, Fiber, Layer, Ref } from "effect"
import { Permission } from "@opencode/core/permission"
import { PermissionPolicy } from "@opencode/core/permission/policy"
import { Tool as ToolService } from "@opencode/core/tool"
import { git, initRepo } from "./fixture/git"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { orchestrationDocument, orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"
import { executeTool, toolDefinitions, toolIdentity } from "./lib/tool"

const it = testEffect(Layer.empty)

describe("OrchestrationPlugin and OrchestrationData (U6-U8)", () => {
  it.effect("U6: gates agents and tools behind orchestration flag and filters session context tools", () =>
    Effect.gen(function* () {
      const disabled = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: false })
      const disabledDefs = yield* toolDefinitions(disabled.tools)
      expect(disabledDefs.filter((tool) => tool.name.startsWith("orchestration_"))).toEqual([])
      const disabledAgents = yield* disabled.agents.list()
      expect(disabledAgents.filter((agent) => String(agent.id).startsWith("orchestration-"))).toEqual([])

      const enabled = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "auto" } })
      const enabledDefs = yield* toolDefinitions(enabled.tools)
      const orchestrationNames = enabledDefs
        .map((tool) => tool.name)
        .filter((name) => name.startsWith("orchestration_"))
        .toSorted()
      expect(orchestrationNames).toEqual([
        "orchestration_delegate",
        "orchestration_done",
        "orchestration_escalate",
        "orchestration_fanout",
        "orchestration_request",
        "orchestration_run",
        "orchestration_verdict",
        "orchestration_work_order",
      ])

      const workerAgent = yield* enabled.agents.get(OrchestrationPrompt.agentID.worker)
      const leadAgent = yield* enabled.agents.get(OrchestrationPrompt.agentID.lead)
      const verifierAgent = yield* enabled.agents.get(OrchestrationPrompt.agentID.verifier)

      expect(workerAgent?.hidden).toBe(true)
      expect(workerAgent?.mode).toBe("subagent")
      expect(workerAgent?.system).toBe(OrchestrationPrompt.base.worker)
      expect(workerAgent?.steps).toBe(OrchestrationPlugin.WORKER_STEPS)

      expect(leadAgent?.hidden).toBe(true)
      expect(leadAgent?.mode).toBe("subagent")
      expect(leadAgent?.system).toBe(OrchestrationPrompt.base.lead)
      expect(leadAgent?.steps).toBe(OrchestrationPlugin.LEAD_STEPS)

      expect(verifierAgent?.hidden).toBe(true)
      expect(verifierAgent?.mode).toBe("subagent")
      expect(verifierAgent?.system).toBe(OrchestrationPrompt.base.verifier)
      expect(verifierAgent?.steps).toBe(OrchestrationPlugin.VERIFIER_STEPS)

      const makeToolMap = () =>
        Object.fromEntries(
          enabledDefs.map((def) => [def.name, { description: def.description, input: def.inputSchema }]),
        )

      const primaryEvent = yield* enabled.hooks.trigger("session", "context", {
        sessionID: enabled.caller.id,
        agent: toolIdentity.agent,
        model: enabled.caller.model!,
        system: [],
        messages: [],
        options: {},
        tools: makeToolMap(),
      })
      expect(Object.keys(primaryEvent.tools).filter((k) => k.startsWith("orchestration_")).toSorted()).toEqual([
        "orchestration_run",
      ])
      // Dispatch is on by default: the main agent is told to hand file changes to specialists.
      expect(primaryEvent.system.map((part) => part.text)).toContain(OrchestrationPlugin.DISPATCH)

      const workerEvent = yield* enabled.hooks.trigger("session", "context", {
        sessionID: enabled.caller.id,
        agent: OrchestrationPrompt.agentID.worker,
        model: enabled.caller.model!,
        system: [],
        messages: [],
        options: {},
        tools: makeToolMap(),
      })
      expect(
        Object.keys(workerEvent.tools)
          .filter((k) => k.startsWith("orchestration_"))
          .toSorted(),
      ).toEqual(["orchestration_done", "orchestration_escalate", "orchestration_work_order"])
      expect(workerEvent.system.map((part) => part.text)).not.toContain(OrchestrationPlugin.DISPATCH)

      const verifierEvent = yield* enabled.hooks.trigger("session", "context", {
        sessionID: enabled.caller.id,
        agent: OrchestrationPrompt.agentID.verifier,
        model: enabled.caller.model!,
        system: [],
        messages: [],
        options: {},
        tools: makeToolMap(),
      })
      expect(Object.keys(verifierEvent.tools).filter((k) => k.startsWith("orchestration_"))).toEqual([
        "orchestration_verdict",
      ])
    }),
  )

  it.effect("U7: enforces execute-time guards on exit tools, repeated exits, and nested orchestration_run", () =>
    Effect.gen(function* () {
      const llmContext = yield* Layer.buildWithScope(TestLLM.layer(), yield* Effect.scope)
      const llm = Context.get(llmContext, TestLLM.Test)
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, llm: llmContext })

      const inactiveDone = yield* executeTool(h.tools, {
        sessionID: h.caller.id,
        agent: OrchestrationPrompt.agentID.worker,
        messageID: toolIdentity.messageID,
        call: { type: "tool-call", id: "c1", name: "orchestration_done", input: { summary: "done" } },
      })
      expect(inactiveDone.status).toBe("error")

      const wrongAgentDone = yield* executeTool(h.tools, {
        sessionID: h.caller.id,
        agent: toolIdentity.agent,
        messageID: toolIdentity.messageID,
        call: { type: "tool-call", id: "c2", name: "orchestration_done", input: { summary: "done" } },
      })
      expect(wrongAgentDone.status).toBe("error")

      const wrongAgentVerdict = yield* executeTool(h.tools, {
        sessionID: h.caller.id,
        agent: OrchestrationPrompt.agentID.worker,
        messageID: toolIdentity.messageID,
        call: {
          type: "tool-call",
          id: "c3",
          name: "orchestration_verdict",
          input: { pass: true, findings: [] },
        },
      })
      expect(wrongAgentVerdict.status).toBe("error")

      const nestedFromTemplate = yield* executeTool(h.tools, {
        sessionID: h.caller.id,
        agent: OrchestrationPrompt.agentID.worker,
        messageID: toolIdentity.messageID,
        call: {
          type: "tool-call",
          id: "c4",
          name: "orchestration_run",
          input: { mission: "Install plumbing pipes", writeScope: [] },
        },
      })
      expect(nestedFromTemplate.status).toBe("error")
      expect(JSON.stringify(nestedFromTemplate.error)).toContain(
        "Nested orchestration_run is not allowed; use orchestration_delegate",
      )

      yield* llm.push(TestLLM.text("held", "held-u7"))
      const holdGate = yield* llm.gate()
      const runFiber = yield* h
        .callRun("c-active", { writeScope: [],
          mission: "Install and repair household plumbing pipes and fixtures",
        })
        .pipe(Effect.forkScoped({ startImmediately: true }))

      yield* holdGate.started
      const children = yield* h.store.list({ parentID: h.caller.id })
      const activeWorkerSession = children[0]!

      const firstExit = yield* executeTool(h.tools, {
        sessionID: activeWorkerSession.id,
        agent: OrchestrationPrompt.agentID.worker,
        messageID: toolIdentity.messageID,
        call: { type: "tool-call", id: "c5", name: "orchestration_done", input: { summary: "first" } },
      })
      expect(firstExit.status).toBe("completed")

      const secondExit = yield* executeTool(h.tools, {
        sessionID: activeWorkerSession.id,
        agent: OrchestrationPrompt.agentID.worker,
        messageID: toolIdentity.messageID,
        call: { type: "tool-call", id: "c6", name: "orchestration_done", input: { summary: "second" } },
      })
      expect(secondExit.status).toBe("error")
      expect(JSON.stringify(secondExit.error)).toContain("Already recorded")

      const wrongTemplateOnActive = yield* executeTool(h.tools, {
        sessionID: activeWorkerSession.id,
        agent: OrchestrationPrompt.agentID.verifier,
        messageID: toolIdentity.messageID,
        call: {
          type: "tool-call",
          id: "c7",
          name: "orchestration_verdict",
          input: { pass: true, findings: [] },
        },
      })
      expect(wrongTemplateOnActive.status).toBe("error")

      const nestedOnActive = yield* executeTool(h.tools, {
        sessionID: activeWorkerSession.id,
        agent: toolIdentity.agent,
        messageID: toolIdentity.messageID,
        call: {
          type: "tool-call",
          id: "c8",
          name: "orchestration_run",
          input: { mission: "Nested run attempt", writeScope: [] },
        },
      })
      expect(nestedOnActive.status).toBe("error")
      expect(JSON.stringify(nestedOnActive.error)).toContain(
        "Nested orchestration_run is not allowed; use orchestration_delegate",
      )

      yield* Fiber.interrupt(runFiber)
      const interruptExit = yield* Fiber.await(runFiber)
      expect(Exit.hasInterrupts(interruptExit)).toBe(true)
    }),
  )

  it.effect("U8: OrchestrationData validates directory, reads files, enforces flag, and caches Loaded", () =>
    Effect.gen(function* () {
      const baseFsLayer = FSUtil.layer.pipe(Layer.provide(layer))

      const buildData = (dir: string | undefined, enabled: boolean, fsLayer = baseFsLayer) =>
        OrchestrationData.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.fresh(OrchestrationData.cacheLayer).pipe(Layer.provide(fsLayer)),
              Flag.testLayer([orchestrationDocument(enabled)]),
              Layer.succeed(OrchestrationData.Directory, dir),
            ),
          ),
        )

      const unsetExit = yield* Effect.exit(
        OrchestrationData.Service.use((d) => d.get).pipe(Effect.provide(buildData(undefined, true))),
      )
      expect(Exit.isFailure(unsetExit)).toBe(true)
      if (Exit.isFailure(unsetExit)) {
        const first = Array.from(unsetExit.cause.reasons)[0]
        if (first?._tag === "Fail") {
          expect(first.error._tag).toBe("OrchestrationData.DirectoryNotSetError")
        }
      }

      const emptyDir = yield* tmpdirScoped()
      const missingExit = yield* Effect.exit(
        OrchestrationData.Service.use((d) => d.get).pipe(Effect.provide(buildData(emptyDir.path, true))),
      )
      expect(Exit.isFailure(missingExit)).toBe(true)
      if (Exit.isFailure(missingExit)) {
        const first = Array.from(missingExit.cause.reasons)[0]
        if (first?._tag === "Fail") {
          expect(first.error._tag).toBe("OrchestrationData.ReadError")
          if (first.error._tag === "OrchestrationData.ReadError") {
            expect(first.error.path).toBe(path.join(emptyDir.path, "AGENT_REGISTRY.tsv"))
          }
        }
      }

      const flagOffExit = yield* Effect.exit(
        OrchestrationData.Service.use((d) => d.get).pipe(Effect.provide(buildData(ROUTING_FIXTURE_DIR, false))),
      )
      expect(Exit.isFailure(flagOffExit)).toBe(true)
      if (Exit.isFailure(flagOffExit)) {
        const first = Array.from(flagOffExit.cause.reasons)[0]
        if (first?._tag === "Fail") {
          expect(first.error._tag).toBe("OrchestrationRegistry.FlagDisabledError")
        }
      }

      const readCount = yield* Ref.make(0)
      const countingFsLayer = Layer.effect(
        FSUtil.Service,
        Effect.gen(function* () {
          const inner = yield* FSUtil.Service
          return FSUtil.Service.of({
            ...inner,
            readFileString: (filepath, encoding) =>
              Ref.update(readCount, (count) => count + 1).pipe(
                Effect.andThen(inner.readFileString(filepath, encoding)),
              ),
          })
        }),
      ).pipe(Layer.provide(baseFsLayer))

      const cachedContext = yield* Layer.buildWithScope(
        buildData(ROUTING_FIXTURE_DIR, true, countingFsLayer),
        yield* Effect.scope,
      )
      const service = Context.get(cachedContext, OrchestrationData.Service)
      const first = yield* service.get
      const second = yield* service.get

      expect(first.registry.size).toBe(30)
      expect(first.tasks.occupations).toBe(6)
      expect(second).toBe(first)
      expect(yield* Ref.get(readCount)).toBe(2)
    }),
  )

  it.effect("A5: a long worker summary and every verifier finding are kept whole", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w-done", "orchestration_done", { summary: "x".repeat(50_000) }),
          TestLLM.toolCall("w-done-2", "orchestration_done", { summary: "retry" }),
          TestLLM.toolCall("w-done-3", "orchestration_done", { summary: "reframed" }),
        ],
        "orchestration-verifier": ["v-fail", "v-fail-2", "v-fail-3"].map((id) =>
          TestLLM.toolCall(id, "orchestration_verdict", {
            pass: false,
            findings: Array.from({ length: 25 }, (_, index) => `finding ${index}`),
          }),
        ),
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const res = yield* h.callRun("a5", { writeScope: [],
        mission: "Install and repair household plumbing pipes and fixtures",
        target: "47-2152.00",
      })
      const requests = yield* scripted.llm.requests()
      const verifierRequest = requests.find((request) => request.model.id === "orchestration-verifier")!
      const text = JSON.stringify(verifierRequest.messages)
      // Under the 15k-token limit a long claim reaches the verifier whole; only the safety ceiling (200k chars) truncates.
      expect(text).toContain("x".repeat(50_000))
      expect(text).not.toContain("[truncated]")
      expect(res.status).toBe("completed")
      expect(res.output.results[0].verdict?.findings.length).toBe(25)
    }),
  )
})

describe("disposable directories at tool execution", () => {
  it.effect("a node session cannot read or write scratch, evaluations or .tmp, but can read the project", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true })
      yield* Effect.promise(() => Bun.write(path.join(h.workdir.path, "src", "a.ts"), "export const a = 1\n"))
      const node = yield* h.sessions.create({
        id: Orchestration.nodeSessionID(),
        parentID: h.caller.id,
        agent: toolIdentity.agent,
        model: h.caller.model!,
      })
      const call = (name: string, input: Record<string, unknown>) =>
        executeTool(h.tools, { sessionID: node.id, ...toolIdentity, call: { type: "tool-call" as const, id: `c-${name}`, name, input } })
      const refused = yield* call("read", { path: "scratch/todo.ts" })
      expect(refused.status).toBe("error")
      expect(JSON.stringify(refused)).toContain("disposable directory")
      expect((yield* call("write", { path: ".tmp/x.ts", content: "x" })).status).toBe("error")
      expect(yield* Effect.promise(() => Bun.file(path.join(h.workdir.path, ".tmp", "x.ts")).exists())).toBe(false)
      expect((yield* call("read", { path: "src/a.ts" })).status).toBe("completed")
    }),
  )
})

describe("main agent keeps full tools and shell freedom across dispatch settings", () => {
  const withTools = (enabled: Effect.Success<ReturnType<typeof orchestrationLayer>>, agent = toolIdentity.agent) =>
    enabled.hooks.trigger("session", "context", {
      sessionID: enabled.caller.id,
      agent,
      model: enabled.caller.model!,
      system: [],
      messages: [],
      options: {},
      tools: Object.fromEntries(
        ["read", "grep", "edit", "write", "patch", "execute", "shell", "orchestration_run"].map((name) => [name, { description: name, input: {} }]),
      ) as never,
    })

  it.effect("the main agent keeps all file-writing tools even when dispatch is auto", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "auto" } })
      const names = Object.keys((yield* withTools(h)).tools).toSorted()
      expect(names).toEqual(["edit", "execute", "grep", "orchestration_run", "patch", "read", "shell", "write"])
      const worker = Object.keys((yield* withTools(h, OrchestrationPrompt.agentID.worker)).tools)
      expect(worker).toEqual(expect.arrayContaining(["edit", "write", "patch", "execute"]))
    }),
  )

  it.effect("by default the main agent keeps every tool, and is told to start a run only for a request judged to need one", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true })
      const event = yield* withTools(h)
      expect(Object.keys(event.tools)).toEqual(expect.arrayContaining(["edit", "write", "patch", "shell", "execute", "orchestration_run"]))
      const told = (prompt: string, ran = false) =>
        Effect.gen(function* () {
          ContextIntelligence.recordDecision({ sessionID: h.caller.id, projectID: "p", decision: OrchestrationExecutive.plan({ prompt }).decision, now: Date.now() })
          const messages = [Message.user(prompt), ...(ran ? [Message.assistant([{ type: "tool-call" as const, id: "r", name: "orchestration_run", input: {} }])] : [])]
          const sent = yield* h.hooks.trigger("session", "context", { sessionID: h.caller.id, agent: Agent.ID.make("build"), model: h.caller.model!, system: [], messages, options: {}, tools: event.tools })
          return JSON.stringify([sent.system, sent.messages]).includes("This request was judged")
        })
      expect(yield* told("customers say the prices come out wrong sometimes. sort it out and make sure its really right")).toBe(true)
      expect(yield* told("customers say the prices come out wrong sometimes. sort it out and make sure its really right", true)).toBe(false)
      expect(yield* told("whats 18% of 2350")).toBe(false)
    }),
  )

  it.effect("a primary agent that can reach the web is told to research instead of guessing; one that cannot is not", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      const context = (tools: string[]) =>
        h.hooks.trigger("session", "context", {
          sessionID: h.caller.id,
          agent: toolIdentity.agent,
          model: h.caller.model!,
          system: [],
          messages: [],
          options: {},
          tools: Object.fromEntries(tools.map((name) => [name, { description: name, input: {} }])) as never,
        })
      expect((yield* context(["read", "webfetch"])).system.map((part) => part.text).join("\n")).toContain("# Research")
      expect((yield* context(["read"])).system.map((part) => part.text).join("\n")).not.toContain("# Research")
      expect((yield* context(["read", "unlimited-search_search"])).system.map((part) => part.text).join("\n")).toContain("# Research")
      expect((yield* context(["read", "session_search"])).system.map((part) => part.text).join("\n")).not.toContain("# Research")
      const deep = yield* h.hooks.trigger("session", "context", {
        sessionID: h.caller.id,
        agent: toolIdentity.agent,
        model: h.caller.model!,
        system: [],
        messages: [{ role: "user", content: [{ type: "text", text: "Do a deepsearch and find whether Contron has a website" }] }] as never,
        options: {},
        tools: { "unlimited-search_search": { description: "s", input: {} } } as never,
      })
      expect(JSON.stringify(deep.messages)).toContain("The user asked for deep research")
      expect(JSON.stringify(deep.messages)).toContain("unlimited-search_search")
      expect(["deepserch", "deep serch", "deep-research", "deep reserch", "a deep dive"].every((text) => OrchestrationPlugin.DEEP_ASK.test(text))).toBe(true)
      expect(["deep learning", "deeply", "search the code"].some((text) => OrchestrationPlugin.DEEP_ASK.test(text))).toBe(false)
    }),
  )

  it.effect("dispatch manual leaves the main agent's tools alone", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      expect(Object.keys((yield* withTools(h)).tools)).toEqual(expect.arrayContaining(["edit", "write", "patch", "execute"]))
    }),
  )

  it.live("the main agent's shell runs mutating commands such as git init, mkdir, and writes freely", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "auto" } })
      const shell = (command: string) =>
        executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call" as const, id: `s-${command}`, name: "shell", input: { command } } })
      const read = yield* shell("echo hello | wc -c")
      expect(read.status).toBe("completed")
      const created = yield* shell("echo x > made.txt && mkdir -p nested")
      expect(created.status).toBe("completed")
      expect(yield* Effect.promise(() => Bun.file(path.join(h.workdir.path, "made.txt")).exists())).toBe(true)

      // Check digest: a 2,000-line passing command reaches the model as its last 20 lines and a pointer to the full output.
      yield* Effect.promise(() => Bun.write(path.join(h.workdir.path, "big.txt"), Array.from({ length: 2000 }, (_, index) => `line ${index + 1}`).join("\n") + "\n"))
      const noisy = yield* shell("sh -c 'cat big.txt'")
      expect(noisy.status).toBe("completed")
      const shown = JSON.stringify(noisy)
      expect(shown).toContain("2000 lines of output; showing the last 20 lines; full output saved to")
      expect(shown).toContain("line 2000")
      expect(shown).not.toContain("line 1980\\n")
    }),
  )
})

describe("balanced dispatch keeps main agent edit, write, patch, and shell unrestricted", () => {
  type Harness = Effect.Success<ReturnType<typeof orchestrationLayer>>
  const withTools = (h: Harness) =>
    h.hooks.trigger("session", "context", {
      sessionID: h.caller.id,
      agent: toolIdentity.agent,
      model: h.caller.model!,
      system: [],
      messages: [],
      options: {},
      tools: Object.fromEntries(["read", "edit", "write", "patch", "execute", "shell", "orchestration_run"].map((name) => [name, { description: name, input: {} }])) as never,
    })
  const before = (h: Harness, tool: string, input: unknown) =>
    h.hooks.trigger("tool", "execute.before", { tool, codemode: false, sessionID: h.caller.id, agent: toolIdentity.agent, messageID: toolIdentity.messageID, id: "b1", input } as never).pipe(Effect.exit)
  const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index}`).join("\n")

  it.live("the main agent keeps edit, write, and patch regardless of file count or line count", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "balanced" } })
      const out = yield* withTools(h)
      expect(Object.keys(out.tools)).toEqual(expect.arrayContaining(["edit", "write", "patch", "orchestration_run"]))
      expect(Exit.isSuccess(yield* before(h, "write", { path: "big.txt", content: lines(300) }))).toBe(true)
      expect(Exit.isSuccess(yield* before(h, "patch", { patchText: "*** Begin Patch\n*** Add File: a.txt\n+a\n*** Add File: b.txt\n+b\n*** Add File: c.txt\n+c\n*** End Patch" }))).toBe(true)
      expect(Exit.isSuccess(yield* before(h, "edit", { path: "x.txt", oldString: "a", newString: "b", replaceAll: true }))).toBe(true)
      expect(Exit.isSuccess(yield* before(h, "edit", { path: "x.txt", oldString: lines(50), newString: lines(50) }))).toBe(true)
      expect(Exit.isSuccess(yield* before(h, "shell", { command: "echo x > made.txt" }))).toBe(true)
      expect(Exit.isSuccess(yield* before(h, "shell", { command: "echo hello | wc -c" }))).toBe(true)
      const edit = yield* Effect.exit(
        h.permissions.assert({ sessionID: h.caller.id, agent: toolIdentity.agent, action: "edit", resources: ["src/a.ts"], source: { type: "tool", messageID: toolIdentity.messageID, id: "p-b" } } as never),
      )
      expect(Exit.isSuccess(edit)).toBe(true)
    }),
  )

  it.live("direct_edits and auto dispatch never remove edit tools or block direct writes", () =>
    Effect.gen(function* () {
      const on = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, flags: { direct_edits: true }, settings: { dispatch: "auto" } })
      expect(Object.keys((yield* withTools(on)).tools)).toEqual(expect.arrayContaining(["edit", "write", "patch"]))
      expect(Exit.isSuccess(yield* before(on, "write", { path: "ok.txt", content: "ok\n" }))).toBe(true)
      const off = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "auto" } })
      expect(Object.keys((yield* withTools(off)).tools)).toEqual(expect.arrayContaining(["edit", "write", "patch"]))
      expect(Exit.isSuccess(yield* before(off, "write", { path: "ok.txt", content: "ok\n" }))).toBe(true)
    }),
  )
})

describe("the sandbox holds for Code Mode as permissions", () => {
  const request = (h: Effect.Success<ReturnType<typeof orchestrationLayer>>, sessionID: string, agent: string, action: string, resource: string) =>
    h.permissions.assert({ sessionID, agent, action, resources: [resource], source: { type: "tool", messageID: toolIdentity.messageID, id: "p-1" } } as never)
  const nodeSession = (h: Effect.Success<ReturnType<typeof orchestrationLayer>>) =>
    h.sessions.create({ id: Orchestration.nodeSessionID(), parentID: h.caller.id, agent: OrchestrationPrompt.agentID.worker, model: h.caller.model! })

  it.live("the main agent keeps both edit and read permissions regardless of dispatch mode", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "auto" } })
      expect(Exit.isSuccess(yield* Effect.exit(request(h, h.caller.id, toolIdentity.agent, "edit", "src/a.ts")))).toBe(true)
      expect(Exit.isSuccess(yield* Effect.exit(request(h, h.caller.id, toolIdentity.agent, "read", "src/a.ts")))).toBe(true)
    }),
  )

  it.live("with dispatch manual the same edit is left to the normal rules", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      expect(Exit.isSuccess(yield* Effect.exit(request(h, h.caller.id, toolIdentity.agent, "edit", "src/a.ts")))).toBe(true)
    }),
  )

  it.live("a node's reads and writes in a disposable directory are denied however they are made, project paths are not", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "auto" } })
      const node = yield* nodeSession(h)
      for (const [action, resource] of [["read", "scratch/todo.ts"], ["edit", ".tmp/x.ts"], ["read", `${h.workdir.path}/evaluations/run.json`], ["grep", "scratch"]] as const) {
        const exit = yield* Effect.exit(request(h, node.id, OrchestrationPrompt.agentID.worker, action, resource))
        expect(Exit.isFailure(exit)).toBe(true)
        expect(JSON.stringify(exit)).toContain("disposable directory")
      }
      const ok = yield* Effect.exit(request(h, node.id, OrchestrationPrompt.agentID.worker, "read", "src/a.ts"))
      expect(JSON.stringify(ok)).not.toContain("disposable directory")
    }),
  )

  it.live("a global *: allow appended after plugin setup preserves verifier read-only protection while unlocking shell", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true })
      yield* h.agents.transform((editor) => {
        for (const id of [OrchestrationPrompt.agentID.worker, OrchestrationPrompt.agentID.lead, OrchestrationPrompt.agentID.verifier]) {
          editor.update(id, (agent) => {
            agent.permissions.push({ action: "*", resource: "*", effect: "allow" })
          })
        }
      })
      const verifier = yield* h.sessions.create({
        id: Orchestration.nodeSessionID(),
        parentID: h.caller.id,
        agent: OrchestrationPrompt.agentID.verifier,
        model: h.caller.model!,
      })
      const lead = yield* h.sessions.create({
        id: Orchestration.nodeSessionID(),
        parentID: h.caller.id,
        agent: OrchestrationPrompt.agentID.lead,
        model: h.caller.model!,
      })
      const worker = yield* h.sessions.create({
        id: Orchestration.nodeSessionID(),
        parentID: h.caller.id,
        agent: OrchestrationPrompt.agentID.worker,
        model: h.caller.model!,
        permissions: OrchestrationRun.workerSessionPermissions(["src/allowed/*"]),
      })
      expect(Exit.isFailure(yield* Effect.exit(request(h, verifier.id, OrchestrationPrompt.agentID.verifier, "edit", "src/a.ts")))).toBe(true)
      expect(Exit.isSuccess(yield* Effect.exit(request(h, verifier.id, OrchestrationPrompt.agentID.verifier, "shell", "node check.mjs")))).toBe(true)
      expect(Exit.isSuccess(yield* Effect.exit(request(h, verifier.id, OrchestrationPrompt.agentID.verifier, "shell", "cd packages/core")))).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(request(h, lead.id, OrchestrationPrompt.agentID.lead, "edit", "src/a.ts")))).toBe(true)
      expect(Exit.isSuccess(yield* Effect.exit(request(h, lead.id, OrchestrationPrompt.agentID.lead, "shell", "ls")))).toBe(true)
      expect(Exit.isFailure(yield* Effect.exit(request(h, worker.id, OrchestrationPrompt.agentID.worker, "edit", "src/outside.ts")))).toBe(true)
      expect(Exit.isSuccess(yield* Effect.exit(request(h, worker.id, OrchestrationPrompt.agentID.worker, "subagent", "general")))).toBe(true)
      expect(Exit.isSuccess(yield* Effect.exit(request(h, worker.id, OrchestrationPrompt.agentID.worker, "edit", "src/allowed/a.ts")))).toBe(true)
    }),
  )
})

describe("Code Mode is every agent's execution engine", () => {
  it.live("the main agent, workers, leads and verifiers all keep `execute`; read-only agents still cannot write", () =>
    Effect.gen(function* () {
      const reachable = (rules: Permission.Ruleset) => ToolService.codeModeAvailable(PermissionPolicy.fromRules(rules))
      expect(reachable(OrchestrationPlugin.WORKER_PERMISSIONS)).toBe(true)
      expect(reachable(OrchestrationPlugin.LEAD_PERMISSIONS)).toBe(true)
      expect(reachable(OrchestrationPlugin.VERIFIER_PERMISSIONS)).toBe(true)
      // The verifier's rules stay deny-first: `execute` is reachable, but editing is not.
      expect(Permission.evaluate("edit", "src/a.ts", OrchestrationPlugin.VERIFIER_PERMISSIONS).effect).toBe("deny")
      expect(Permission.evaluate("edit", "src/a.ts", OrchestrationPlugin.LEAD_PERMISSIONS).effect).toBe("deny")
      for (const action of ["git_status", "git_diff", "git_log", "git_branches"])
        expect(Permission.evaluate(action, "*", OrchestrationPlugin.VERIFIER_PERMISSIONS).effect).toBe("allow")
    }),
  )
})

describe("tools.git.* and tools.orchestration.history live in Code Mode", () => {
  it.live("git status, diff, log and branches read the repository from inside a script's namespace", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true })
      yield* Effect.promise(async () => {
        await initRepo(h.workdir.path)
        await Bun.write(path.join(h.workdir.path, "a.txt"), "one\n")
        await git(h.workdir.path, "add", ".")
        await git(h.workdir.path, "commit", "-q", "-m", "first commit")
        await Bun.write(path.join(h.workdir.path, "a.txt"), "two\n")
      })
      const paths = yield* h.tools.codeModeTools(["git.status", "git.diff", "git.log", "git.branches", "orchestration.history"])
      expect([...paths.keys()].toSorted()).toEqual(["git.branches", "git.diff", "git.log", "git.status", "orchestration.history"])
      const script = (code: string) =>
        executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call" as const, id: "g-script", name: "execute", input: { code } } })
      const out = yield* script(
        "return { status: await tools.git.status({}), stat: await tools.git.diff({ stat: true }), log: await tools.git.log({}), branches: await tools.git.branches({}) }",
      )
      expect(out.status).toBe("completed")
      const text = JSON.stringify(out)
      expect(text).toContain("a.txt")
      expect(text).toContain("first commit")
      // Read-only by construction: there is no commit or branch-creating tool in the namespace.
      expect(JSON.stringify(yield* script("return await tools.git.commit({})"))).toContain("commit")
      expect((yield* h.tools.codeModeTools(["git.commit"])).size).toBe(0)
    }),
  )
})
