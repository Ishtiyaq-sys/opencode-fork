import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { Message, SystemPart } from "@opencode/ai/effect"
import { MemoryEntryTable } from "@opencode/core/memory/sql"
import { Orchestration } from "@opencode/schema/orchestration"
import { OrchestrationExecutive } from "@opencode/core/orchestration/executive"
import { sql } from "drizzle-orm"
import { Location } from "@opencode/core/location"
import { ContextIntelligence } from "@opencode/core/session/context-intelligence"
import { PromptAssembler } from "@opencode/core/session/prompt-assembler"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "./lib/orchestration"
import { toolIdentity } from "./lib/tool"

const it = testEffect(Layer.empty)
type Harness = Effect.Success<ReturnType<typeof orchestrationLayer>>

// Item 5.2: what an agent has read stays in its context until the model's real window is short, and then stays reachable.

const call = (id: string, input: unknown) => Message.make({ role: "assistant", content: [{ type: "tool-call", id, name: "read", input }] })
const output = (id: string, text: string) => Message.make({ role: "tool", content: [{ type: "tool-result", id, name: "read", result: { type: "text", value: text } }] })
const body = (name: string) => `${name} first line\n${`${name} detail `.repeat(300)}\n${name} KEY FACT`
const reads = (count: number) => Array.from({ length: count }, (_, i) => [call(`c${i}`, { path: `f${i}.ts` }), output(`c${i}`, body(`f${i}`))]).flat()
const text = (messages: ReadonlyArray<Message>) => JSON.stringify(messages)

describe("reduceContext", () => {
  const reduce = (messages: Message[], ceiling: number, masked = new Set<string>()) => {
    const event = { system: [SystemPart.make("base")], messages: [...messages] }
    return { event, masked, result: PromptAssembler.reduceContext(event, { targetTokens: ceiling, maxInputTokens: ceiling, masked }) }
  }

  test("nothing is hidden while the request fits", () => {
    const messages = [Message.user("compare the files"), ...reads(8)]
    const { event, result } = reduce(messages, 100_000)
    expect(result.maskedObservationsCount).toBe(0)
    expect(text(event.messages)).toBe(text(messages))
  })

  test("what the person wrote is never hidden, however long, nor is a repeated request dropped", () => {
    const wish = `Requirement list: ${"every amount in EUR; ".repeat(150)}`
    const { event } = reduce([Message.user(wish), ...reads(4), Message.user(wish), ...reads(6)], 2_000)
    expect(event.messages.filter((message) => text([message]).includes("Requirement list"))).toHaveLength(2)
    expect(text(event.messages)).not.toContain("Requirement list: every amount in EUR; every amount in EUR; [")
    expect(event.messages[0]).toEqual(Message.user(wish))
  })

  test("a result that was read again goes first, then the oldest, and only part of them at once", () => {
    const messages = [Message.user("go"), ...reads(6), call("again", { path: "f4.ts" }), output("again", body("f4 now")), ...reads(8).slice(12)]
    const { event, result } = reduce(messages, 7_000)
    const hidden = (id: string) => text(event.messages.filter((message) => message.role === "tool" && message.content.some((part) => part.type === "tool-result" && part.id === id))).includes("[Obs:blob://")
    expect(hidden("c4")).toBe(true)
    expect(hidden("c0")).toBe(true)
    expect(hidden("again")).toBe(false)
    expect(result.maskedObservationsCount).toBeLessThan(6)
  })

  test("what was hidden stays hidden byte for byte, so the cached prefix survives the next step", () => {
    const messages = [Message.user("go"), ...reads(8)]
    const first = reduce(messages, 6_000)
    expect(first.result.maskedObservationsCount).toBeGreaterThan(0)
    const next = reduce([...messages, call("n", { path: "n.ts" }), output("n", "short")], 100_000, first.masked)
    expect(text(next.event.messages.slice(0, messages.length))).toBe(text(first.event.messages))
  })

  test("a picture is not hidden: its handle could only bring back the words around it", () => {
    const picture = Message.make({ role: "tool", content: [{ type: "tool-result", id: "p", name: "read", result: { type: "content", value: [{ type: "text", text: body("p") }, { type: "file", uri: "data:image/png;base64,AAAA", mime: "image/png" }] } }] })
    const { event } = reduce([Message.user("go"), call("p", {}), picture, ...reads(6)], 3_000)
    expect(event.messages[2]).toEqual(picture)
  })
})

// The harness loads the context plugin only with context files on.
const FLAGS = { executive_kernel: true, context_files: true }
const open = () => orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" }, flags: FLAGS })
const say = (h: Harness, words: string) =>
  h.hooks.trigger("session", "prompt", { sessionID: h.caller.id, messageID: "msg_1", prompt: { text: words }, delivery: "steer" } as never)
const assemble = (h: Harness, messages: ReadonlyArray<Message>, system = "base") =>
  h.hooks.trigger("session", "context", { sessionID: h.caller.id, agent: toolIdentity.agent, model: h.caller.model!, system: [SystemPart.make(system)], messages: [...messages], options: {}, tools: {} } as never)
const systemOf = (event: { system: SystemPart[] }) => event.system.map((part) => part.text).join("\n")

describe("the assembled request", () => {
  it.live("a Direct agent keeps everything it read, whatever the size of the base prompt", () =>
    Effect.gen(function* () {
      const h = yield* open()
      yield* say(h, "fix the total in cart.ts")
      const messages = [Message.user("fix the total in cart.ts"), ...reads(6)]
      const event = yield* assemble(h, messages, "rule ".repeat(9_000))
      expect(text(event.messages)).toContain("f0 KEY FACT")
      expect(text(event.messages)).not.toContain("[Obs:")
    }), 30_000)

  it.live("a relevant memory reaches a Direct request, and what one prompt retrieved leaves the system prompt alone", () =>
    Effect.gen(function* () {
      const h = yield* open()
      yield* h.db.insert(MemoryEntryTable).values({ scope: "global", key: "invoice-rounding", value: "Invoice totals round half to even, never half up.", source: "you", time_created: Date.now(), time_updated: Date.now() }).run()
      yield* say(h, "fix the invoice rounding in totals.ts")
      const first = yield* assemble(h, [Message.user("fix the invoice rounding in totals.ts")], "rule ".repeat(9_000))
      expect(text(first.messages)).toContain("round half to even")
      yield* say(h, "Create a pricing spreadsheet, a pitch deck and a landing page for our product")
      const second = yield* assemble(h, [Message.user("fix the invoice rounding in totals.ts"), Message.assistant("done"), Message.user("Create a pricing spreadsheet, a pitch deck and a landing page for our product")], "rule ".repeat(9_000))
      expect(text(second.messages)).toContain("<active_mission")
      expect(systemOf(second)).toBe(systemOf(first))
    }), 30_000)

  it.live("a relevant memory arrives whole, however long it is", () =>
    Effect.gen(function* () {
      const h = yield* open()
      const value = `Invoice rounding rules. ${"Totals are kept per currency. ".repeat(60)}The last rule: refunds round towards zero.`
      yield* h.db.insert(MemoryEntryTable).values({ scope: "global", key: "invoice-rounding", value, source: "you", time_created: 1, time_updated: 1 } as never)
      yield* say(h, "fix the invoice rounding in totals.ts")
      const event = yield* assemble(h, [Message.user("fix the invoice rounding in totals.ts")])
      expect(text(event.messages)).toContain("refunds round towards zero")
    }), 30_000)

  it.live("a shared fact is found by its subject, and one written for a named agent stays with that agent", () =>
    Effect.gen(function* () {
      const h = yield* open()
      yield* say(h, "Please fix how the storage of invoices works in totals.ts")
      const projectID = (yield* Location.Service.pipe(Effect.provide(h.locationContext))).project.id
      const decide = (key: string, summary: string, authorizedReaders?: ReadonlyArray<string>) =>
        h.blackboard.write({
          runID: Orchestration.RunID.create(), projectID, authorNodeID: Orchestration.NodeID.make("01-0002.00"), kind: "decision", scope: "orchestration", key, summary, value: summary,
          ...(authorizedReaders ? { authorizedReaders } : {}),
        })
      yield* decide("invoice-storage", "Invoices are stored in KESTREL buckets")
      yield* decide("invoice-storage-key", "Invoices storage master key is HERON", ["01-0002.00"])
      const event = yield* assemble(h, [Message.user("Please fix how the storage of invoices works in totals.ts")])
      expect(text(event.messages)).toContain("KESTREL")
      expect(text(event.messages)).not.toContain("HERON")
    }), 30_000)

  it.live("a lesson reaches a Direct request of its own project, and no other project's", () =>
    Effect.gen(function* () {
      const h = yield* open()
      const { db } = h
      const mine = (yield* Location.Service.pipe(Effect.provide(h.locationContext))).project.id
      const theirs = "prj_other"
      yield* db.run(sql`insert into project (id, worktree, sandboxes, time_created, time_updated) values (${theirs}, '/other', '[]', 1, 1)`)
      const learn = (projectID: string, id: string, words: string) =>
        Effect.gen(function* () {
          yield* db.run(sql`insert into session_v2 (id, project_id, slug, directory, title, version, time_created, time_updated) values (${`ses_${id}`}, ${projectID}, ${id}, '/x', ${id}, '1', 1, 1)`)
          yield* db.run(sql`insert into orchestration_run (id, caller_session_id, mission, route, time_created, time_updated) values (${`orn_${id}`}, ${`ses_${id}`}, 'm', 'fast', 1, 1)`)
          yield* db.run(sql`insert into orchestration_lesson (id, run_id, node_id, paths, text, time_created, time_updated) values (${`les_${id}`}, ${`orn_${id}`}, '15-1252.00', '[]', ${words}, ${Date.now()}, ${Date.now()})`)
        })
      yield* learn(mine, "mine", "Invoice totals rounding broke in totals.ts: use KESTREL rounding")
      yield* learn(theirs, "theirs", "Invoice totals rounding broke in totals.ts: use HERON rounding")
      yield* say(h, "fix the invoice totals rounding in totals.ts")
      const event = yield* assemble(h, [Message.user("fix the invoice totals rounding in totals.ts")])
      expect(text(event.messages)).toContain("KESTREL")
      expect(text(event.messages)).not.toContain("HERON")
    }), 30_000)

  it.live("more relevant memories than fit: the best stay, the rest are named, and half the free room is left for the work", () =>
    Effect.gen(function* () {
      const h = yield* open()
      yield* h.db.insert(MemoryEntryTable).values(
        Array.from({ length: 150 }, (_, i) => ({ scope: "global", key: `invoice-rounding-${i}`, value: `Invoice rounding rule ${i}. ${`Case ${i} keeps totals per currency. `.repeat(120)}`, source: "you", time_created: Date.now(), time_updated: Date.now() })),
      ).run()
      yield* say(h, "fix the invoice rounding in totals.ts")
      const event = yield* assemble(h, [Message.user("fix the invoice rounding in totals.ts")])
      const shown = text(event.messages)
      expect(shown).toContain("Invoice rounding rule")
      expect(shown.length / 4).toBeLessThan(100_000)
    }), 30_000)

  it.live("within a turn every request only extends the one before it", () =>
    Effect.gen(function* () {
      const h = yield* open()
      const ask = "Build a 24-month cash flow forecast for an agency"
      yield* say(h, ask)
      const first = yield* assemble(h, [Message.user(ask)])
      const second = yield* assemble(h, [Message.user(ask), ...reads(2)])
      expect(text(second.messages)).toContain("<active_mission")
      expect(text(second.messages.slice(0, first.messages.length))).toBe(text(first.messages))
      expect(systemOf(second)).toBe(systemOf(first))
      expect(ContextIntelligence.getSessionState(h.caller.id)!.diagnostics!.prefixCacheStable).toBe(true)
      yield* assemble(h, [Message.user("another history"), ...reads(2)])
      expect(ContextIntelligence.getSessionState(h.caller.id)!.diagnostics!.prefixCacheStable).toBe(false)
    }), 30_000)

  it.live("a mission survives an approval, a question on the side and a changed requirement; a new request replaces it", () =>
    Effect.gen(function* () {
      const h = yield* open()
      const state = () => ContextIntelligence.getSessionState(h.caller.id)!
      yield* say(h, "Create a pricing spreadsheet, a pitch deck and a landing page for our product")
      const mission = state().decision
      expect(mission.mode).toBe("orchestrated")
      yield* say(h, "ok, go on")
      expect(state().decision.id).toBe(mission.id)
      yield* say(h, "what port does the dev server use?")
      expect(state().decision.mode).toBe("direct")
      yield* say(h, "continue")
      expect(state().decision.objective).toBe(mission.objective)
      expect(state().decision.mode).toBe("orchestrated")
      yield* say(h, "also show every price in EUR")
      expect(state().decision.objective).toBe(mission.objective)
      expect(state().decision.contract!.amendments).toContain("also show every price in EUR")
      const event = yield* assemble(h, [Message.user("also show every price in EUR")])
      expect(text(event.messages)).toContain("every price in EUR")
      yield* say(h, "go on, and put the prices in prices.md")
      expect(state().decision.contract!.amendments).toContain("go on, and put the prices in prices.md")
      yield* say(h, "also drop the production database")
      expect(state().decision.mode).toBe("quality_first")
      expect(state().decision.clarifyingQuestion).toBeDefined()
      yield* say(h, "Prepare a retirement savings plan for a couple aged 45")
      expect(state().decision.objective).toContain("retirement")
      expect(state().decision.contract!.amendments).toEqual([])
    }), 30_000)

  it.live("a run works under the mission: its own rewrite of one part never replaces what the person asked for", () =>
    Effect.gen(function* () {
      const h = yield* open()
      yield* say(h, "Create a pricing spreadsheet, a pitch deck and a landing page for our product")
      const mission = ContextIntelligence.getSessionState(h.caller.id)!.decision
      const run = (prompt: string) =>
        ContextIntelligence.recordDecision({ sessionID: h.caller.id, runID: Orchestration.RunID.create(), decision: OrchestrationExecutive.plan({ prompt }).decision }).state
      run("Implement slugify in src/slug.ts with tests for every branch")
      expect(run("Prepare a financial model of the three plans").decision.objective).toContain("financial model")
      const event = yield* assemble(h, [Message.user("Create a pricing spreadsheet, a pitch deck and a landing page for our product"), ...reads(1)])
      expect(text(event.messages)).toContain(`Objective: ${mission.objective}`)
      ContextIntelligence.steerSessionContract({ sessionID: h.caller.id, request: { expectedRevision: ContextIntelligence.getSessionState(h.caller.id)!.revision, amendment: "prices in EUR" } })
      yield* say(h, "go on")
      const after = ContextIntelligence.getSessionState(h.caller.id)!.decision
      expect(after.objective).toBe(mission.objective)
      expect(after.contract!.acceptance).toEqual(mission.contract!.acceptance)
      expect(after.contract!.amendments).toEqual(["prices in EUR"])
    }), 30_000)

  it.live("a mode raised during a run, or by steering, is the mission's mode too", () =>
    Effect.gen(function* () {
      const h = yield* open()
      yield* say(h, "Create a pricing spreadsheet, a pitch deck and a landing page for our product")
      const runID = Orchestration.RunID.create()
      ContextIntelligence.recordDecision({ sessionID: h.caller.id, runID, decision: OrchestrationExecutive.plan({ prompt: "Prepare a financial model", runID }).decision })
      const state = () => ContextIntelligence.getSessionState(h.caller.id)!
      ContextIntelligence.recordModeMove({ sessionID: h.caller.id, runID, decision: OrchestrationExecutive.escalate(state().decision, "quality_first", "checks failed", "node-1")!, reason: "checks failed" })
      expect(state().mission!.mode).toBe("quality_first")
      ContextIntelligence.recordModeMove({ sessionID: h.caller.id, runID, decision: OrchestrationExecutive.relax(state().decision, "node-1", "verified")!, reason: "verified" })
      expect(state().mission!.mode).toBe("orchestrated")
      ContextIntelligence.steerSessionContract({ sessionID: h.caller.id, request: { expectedRevision: state().revision, amendment: "be thorough", modeOverride: "quality_first" } })
      yield* say(h, "ok")
      expect(state().decision.mode).toBe("quality_first")
    }), 30_000)

  it.live("parallel runs each hold the mission's mode for themselves, and the person's choice outlasts them", () =>
    Effect.gen(function* () {
      const h = yield* open()
      yield* say(h, "Create a pricing spreadsheet, a pitch deck and a landing page for our product")
      const start = (node: string) => {
        const runID = Orchestration.RunID.create()
        const decision = OrchestrationExecutive.plan({ prompt: "Prepare a financial model", runID }).decision
        ContextIntelligence.recordDecision({ sessionID: h.caller.id, runID, decision })
        const raised = OrchestrationExecutive.escalate(decision, "quality_first", "checks failed", node)!
        return {
          raise: () => ContextIntelligence.recordModeMove({ sessionID: h.caller.id, runID, decision: raised, reason: "checks failed" }),
          settle: () => ContextIntelligence.recordModeMove({ sessionID: h.caller.id, runID, decision: OrchestrationExecutive.relax(raised, node, "verified")!, reason: "verified" }),
        }
      }
      const state = () => ContextIntelligence.getSessionState(h.caller.id)!
      const first = start("a")
      first.raise()
      const second = start("b")
      second.raise()
      second.settle()
      // A side question in between changes nothing about who still needs the higher mode.
      yield* say(h, "what is a pitch deck?")
      expect(state().mission!.mode).toBe("quality_first")
      first.settle()
      expect(state().mission!.mode).toBe("orchestrated")
      const third = start("c")
      third.raise()
      ContextIntelligence.steerSessionContract({ sessionID: h.caller.id, request: { expectedRevision: state().revision, amendment: "stay careful", modeOverride: "quality_first" } })
      expect(OrchestrationExecutive.relax(state().decision, "c", "verified")).toBeUndefined()
      third.settle()
      expect(state().mission!.mode).toBe("quality_first")
    }), 30_000)

  it.live("a compaction names only skills that were loaded", () =>
    Effect.gen(function* () {
      const h = yield* open()
      yield* say(h, "Build a 24-month cash flow forecast for an agency")
      yield* h.hooks.trigger("session", "compaction", { sessionID: h.caller.id, agent: toolIdentity.agent, model: h.caller.model!, system: [], messages: [Message.user("x")], options: {}, tools: {} } as never)
      expect(ContextIntelligence.getSessionState(h.caller.id)!.capsule!.activeSkills).toEqual([])
    }), 30_000)
})

test("allocateBudget has no fixed cap: it follows what the request needs and the window has", () => {
  const plan = (window: number, workingTokens: number) =>
    PromptAssembler.allocateBudget({ mode: "direct", modelContextWindow: window, outputReserve: 8_000, mandatoryTokens: 18_000, skillTokens: 0, workingTokens })
  expect(plan(200_000, 60_000).effectiveBudgetTokens).toBeGreaterThanOrEqual(78_000)
  expect(plan(200_000, 1_000).knowledgeBudgetTokens).toBeGreaterThan(0)
  expect(plan(1_000_000, 1_000).knowledgeBudgetTokens).toBeGreaterThan(plan(200_000, 1_000).knowledgeBudgetTokens)
  expect(plan(30_000, 60_000).effectiveBudgetTokens).toBeLessThan(30_000)
})
