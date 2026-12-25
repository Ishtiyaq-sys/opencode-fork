import { describe, expect, test } from "bun:test"
import path from "path"
import { StreamEvent, type LLMRequest } from "@opencode/ai/effect"
import { TestLLM } from "@opencode/ai/testing"
import { OrchestrationContract } from "@opencode/core/orchestration/contract"
import { OrchestrationPrompt } from "@opencode/core/orchestration/prompt"
import { OrchestrationRun } from "@opencode/core/orchestration/run"
import { OrchestrationNodeTable } from "@opencode/core/orchestration/sql"
import { SessionInbox } from "@opencode/core/session/inbox"
import { Location } from "@opencode/core/location"
import { Permission } from "@opencode/core/permission"
import { AbsolutePath } from "@opencode/core/schema"
import { Context, Effect, Exit, Fiber, Layer, Stream } from "effect"
import fs from "fs/promises"
import { sql } from "drizzle-orm"
import { initRepo } from "./fixture/git"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { nodeSessions, orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"
import { toolDefinitions } from "./lib/tool"

const e2e = testEffect(Layer.empty)

const userTextOf = (request: LLMRequest, index = 0) => {
  const users = request.messages.filter((msg) => msg.role === "user")
  const target = users[index]
  if (!target) return ""
  return target.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")
}

const systemTextOf = (request: { readonly system: ReadonlyArray<{ readonly text: string }> }) =>
  request.system.map((part) => part.text).join("\n")

describe("OrchestrationRun stub-LLM end-to-end (E1-E17)", () => {
  e2e.effect("E1: fast path happy path runs 1 worker + 1 fresh verifier with 4 LLM requests", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w-done-1", "orchestration_done", { summary: "WORKER-SUMMARY-MARK" }),
        ],
        "orchestration-verifier": [TestLLM.toolCall("v-pass-1", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const res = yield* h.callRun("run-e1", { unverifiable: "test fixture",
        mission: "Install and repair household plumbing pipes and fixtures",
        writeScope: ["src/plumbing/*"],
      })

      expect(res.status).toBe("completed")
      expect(res.output.outcome).toBe("passed")
      expect(res.output.route).toBe("fast")
      expect(res.output.hops).toBe(1)
      expect(res.output.results.length).toBe(1)
      expect(String(res.output.results[0].nodeID)).toBe("47-2152.00")
      expect(res.output.results[0].attempts).toBe(1)
      expect(res.output.results[0].contractVersion).toBe(1)

      const children = yield* nodeSessions(h.store, h.caller.id)
      expect(children.map((c) => String(c.agent))).toEqual(["orchestration-worker", "orchestration-verifier"])

      const requests = yield* scripted.llm.requests()
      expect(requests.length).toBe(4)
    }),
  )

  e2e.effect("a run told to continue goes on as the stopped specialist, with the request it goes on with", () =>
    Effect.gen(function* () {
      const passes = (id: string) => TestLLM.toolCall(id, "orchestration_verdict", { pass: true, findings: [] })
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.text("HALFWAY-MARK the pipe is in, the valve is not", "w-half"),
          TestLLM.toolCall("w-done-1", "orchestration_done", { summary: "first" }),
          TestLLM.toolCall("w-done-2", "orchestration_done", { summary: "second" }),
          TestLLM.toolCall("w-done-3", "orchestration_done", { summary: "third" }),
        ],
        "orchestration-verifier": [passes("v-1"), passes("v-2"), passes("v-3")],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const input = { unverifiable: "test fixture", mission: "Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] }
      const prompt = (text: string) => h.sessions
          .prompt({ sessionID: h.caller.id, text, resume: false })
          .pipe(Effect.andThen(SessionInbox.promote(h.db, h.bus, h.caller.id, "steer")), Effect.provide(Layer.mock(SessionInbox.Service, { serialized: (_id, effect) => effect })))
      yield* prompt("ORIGINAL-WORDS fit the new valve")
      yield* h.callRun("run-stopped", input)
      const first = (yield* h.ledger.records(h.caller.id))[0]!
      // The person stops it: the run and its worker end without a result.
      yield* h.ledger.endRun({ runID: first.run.id, outcome: "failed", reason: "interrupted" })
      yield* h.db.update(OrchestrationNodeTable).set({ outcome: "failed" }).run()

      yield* prompt("ok continue")
      const before = (yield* scripted.llm.requests()).length
      yield* h.callRun("run-again", input)
      const request = (yield* scripted.llm.requests())[before]!
      const text = userTextOf(request, request.messages.filter((message) => message.role === "user").length - 1)
      expect(text).toContain("ORIGINAL-WORDS fit the new valve")
      expect(text).toContain("ok continue")
      expect(text).toContain("You were stopped before you finished")
      // The same worker goes on: its own words are in its conversation, in a session that has a record of its own.
      expect(JSON.stringify(request.messages.filter((message) => message.role === "assistant"))).toContain("HALFWAY-MARK")
      const [again, stopped] = (yield* h.ledger.records(h.caller.id)).map((item) => item.nodes.find((node) => node.template === "worker")!)
      expect(again!.sessionID).not.toBe(stopped!.sessionID)
      expect([again!.outcome, stopped!.outcome]).toEqual(["passed", "failed"])
      const session = yield* h.sessions.get(again!.sessionID)
      expect(session.parentID).toBe(h.caller.id)
      expect(session.title).toBe((yield* h.sessions.get(stopped!.sessionID)).title)
      expect(Permission.evaluate("edit", "src/plumbing/a.ts", session.permissions ?? []).effect).toBe("allow")
      expect(Permission.evaluate("edit", "src/other.ts", session.permissions ?? []).effect).toBe("deny")

      // A request of its own is new work: a fresh specialist, with notes only.
      yield* h.ledger.endRun({ runID: (yield* h.ledger.records(h.caller.id))[0]!.run.id, outcome: "failed", reason: "interrupted" })
      yield* h.db.update(OrchestrationNodeTable).set({ outcome: "failed" }).run()
      yield* prompt("Install a second sink in the laundry room")
      const later = (yield* scripted.llm.requests()).length
      yield* h.callRun("run-new", input)
      const fresh = (yield* scripted.llm.requests())[later]!
      expect(JSON.stringify(fresh.messages.filter((message) => message.role === "assistant"))).not.toContain("HALFWAY-MARK")
      expect(userTextOf(fresh)).toContain("Stopped before it finished")
    }),
  )

  for (const [when, column, outcome, says] of [
    ["starts", "queued", "failed", "The Kernel did not let attempt 1 start"],
    ["completes", "verifying", "escalated", "the Kernel did not record completion"],
  ] as const)
    e2e.effect(`a node ${when} only when the Kernel says yes`, () =>
      Effect.gen(function* () {
        const scripted = yield* scriptedLLM({
          "orchestration-worker": [TestLLM.toolCall("w-done", "orchestration_done", { summary: "done" })],
          "orchestration-verifier": [TestLLM.toolCall("v-pass", "orchestration_verdict", { pass: true, findings: [] })],
        })
        const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags: { executive_kernel: true } })
        // Someone else ends the task at this point, as a second process or a person's cancel would.
        yield* h.db.run(sql.raw(`CREATE TRIGGER ended AFTER ${column === "queued" ? "INSERT" : "UPDATE OF state"} ON task_state_machine WHEN new.state = '${column}' BEGIN UPDATE task_state_machine SET state = 'cancelled' WHERE id = new.id; END`))
        const res = yield* h.callRun("run-kernel", { unverifiable: "test fixture", mission: "Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] })
        expect(res.output.outcome).toBe(outcome)
        expect(res.output.results[0].summary).toContain(says)
        expect((yield* h.ledger.records(h.caller.id))[0]!.nodes.find((node) => node.template === "worker")!.outcome).toBe(outcome)
        if (when === "starts") expect(yield* scripted.llm.requests()).toHaveLength(0)
      }),
    )

  e2e.effect("E2: fresh verifier sees claim and contract but zero worker transcript and restricted tools", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w-done-1", "orchestration_done", { summary: "WORKER-SUMMARY-MARK" }),
          TestLLM.text("TRANSCRIPT-MARK wrap-up", "w-wrap-1"),
        ],
        "orchestration-verifier": [TestLLM.toolCall("v-pass-1", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const res = yield* h.callRun("run-e2", { unverifiable: "test fixture",
        mission: "Install and repair household plumbing pipes and fixtures",
        writeScope: ["src/plumbing/*"],
      })
      expect(res.status).toBe("completed")
      expect(res.output.outcome).toBe("passed")

      const requests = yield* scripted.llm.requests()
      const verifierReqs = requests.filter((req) => req.model.id === "orchestration-verifier")
      expect(verifierReqs.length).toBeGreaterThan(0)

      verifierReqs.forEach((req) => {
        const serialized = JSON.stringify(req.messages)
        expect(serialized).toContain("WORKER-SUMMARY-MARK")
        expect(serialized).toContain("# CONTRACT v1")
        expect(serialized).not.toContain("TRANSCRIPT-MARK")

        const allowed = new Set(["read", "grep", "glob", "shell", "execute", "skill", "orchestration_verdict"])
        req.tools.forEach((tool) => {
          if ("name" in tool) {
            expect(allowed.has(tool.name)).toBe(true)
          }
        })
      })

      const children = yield* nodeSessions(h.store, h.caller.id)
      const verifierSession = children.find((c) => String(c.agent) === "orchestration-verifier")!
      expect(verifierSession.parentID).toBe(h.caller.id)
      const verifierMessages = yield* h.sessions.messages({ sessionID: verifierSession.id })
      expect(JSON.stringify(verifierMessages)).not.toContain("TRANSCRIPT-MARK")
    }),
  )

  e2e.effect("2.0B: critical work gets parallel acceptance and security verifiers; a disagreement fails and retries", () =>
    Effect.gen(function* () {
      const fail = (id: string) => TestLLM.toolCall(id, "orchestration_verdict", { pass: false, findings: ["SECRET-LOGGED"] })
      const pass = (id: string) => TestLLM.toolCall(id, "orchestration_verdict", { pass: true, findings: [] })
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w-done-1", "orchestration_done", { summary: "First attempt" }),
          TestLLM.toolCall("w-done-2", "orchestration_done", { summary: "Fixed attempt" }),
        ],
        "orchestration-verifier": [pass("v1"), fail("v2"), pass("v3"), pass("v4")],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const res = yield* h.callRun("run-critical", { unverifiable: "test fixture",
        mission: "Install and repair household plumbing pipes and fixtures",
        writeScope: ["src/auth/*"],
      })
      expect(res.output.outcome).toBe("passed")
      expect(res.output.results[0].attempts).toBe(2)
      const children = yield* nodeSessions(h.store, h.caller.id)
      expect(children.filter((c) => String(c.agent) === "orchestration-verifier")).toHaveLength(4)
      const requests = yield* scripted.llm.requests()
      const verifierText = requests.filter((req) => req.model.id === "orchestration-verifier").map((req) => JSON.stringify(req.messages)).join()
      expect(verifierText).toContain("Verification focus: acceptance")
      expect(verifierText).toContain("Verification focus: security")
      const retry = JSON.stringify(requests.filter((req) => req.model.id === "orchestration-worker").at(-1)!.messages)
      expect(retry).toContain("SECRET-LOGGED")
      expect(retry).toContain("verifiers disagreed")
    }),
  )

  e2e.effect("E3: one failed verification retries once in the same worker session with findings", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w-done-1", "orchestration_done", { summary: "First attempt" }),
          TestLLM.toolCall("w-done-2", "orchestration_done", { summary: "Fixed attempt" }),
        ],
        "orchestration-verifier": [
          TestLLM.toolCall("v-fail-1", "orchestration_verdict", {
            pass: false,
            findings: ["FINDING-ONE"],
          }),
          TestLLM.toolCall("v-pass-2", "orchestration_verdict", { pass: true, findings: [] }),
        ],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const res = yield* h.callRun("run-e3", { writeScope: [],
        mission: "Install and repair household plumbing pipes and fixtures",
      })
      expect(res.status).toBe("completed")
      expect(res.output.outcome).toBe("passed")
      expect(res.output.results[0].attempts).toBe(2)

      const children = yield* nodeSessions(h.store, h.caller.id)
      const workers = children.filter((c) => String(c.agent) === "orchestration-worker")
      const verifiers = children.filter((c) => String(c.agent) === "orchestration-verifier")
      expect(workers.length).toBe(1)
      expect(verifiers.length).toBe(2)

      const workerMessages = yield* h.sessions.messages({
        sessionID: workers[0]!.id,
        type: "user",
        order: "asc",
      })
      expect(workerMessages.length).toBe(2)
      expect(JSON.stringify(workerMessages[1])).toContain("FINDING-ONE")
    }),
  )

  e2e.effect("E4: two consecutive verification failures stop at attempts=2 with failed outcome", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w-done-1", "orchestration_done", { summary: "Attempt 1" }),
          TestLLM.toolCall("w-done-2", "orchestration_done", { summary: "Attempt 2" }),
        ],
        "orchestration-verifier": [
          TestLLM.toolCall("v-fail-1", "orchestration_verdict", {
            pass: false,
            findings: ["Defect 1"],
          }),
          TestLLM.toolCall("v-fail-2", "orchestration_verdict", {
            pass: false,
            findings: ["Defect 2 final"],
          }),
        ],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const res = yield* h.callRun("run-e4", { writeScope: [],
        mission: "Install and repair household plumbing pipes and fixtures",
      })
      expect(res.status).toBe("completed")
      expect(res.output.outcome).toBe("failed")
      expect(res.output.results[0].attempts).toBe(2)
      expect(res.output.results[0].verdict).toEqual({
        pass: false,
        findings: ["Defect 2 final"],
      })

      const requests = yield* scripted.llm.requests()
      const workerReqs = requests.filter((req) => req.model.id === "orchestration-worker")
      expect(workerReqs.length).toBe(4)
    }),
  )

  e2e.effect("E5: worker escalation skips verifier, and second run with amendment passes as CONTRACT v2", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w-esc-1", "orchestration_escalate", {
            blocker: "LIB-LACKS-X",
            proposedChange: "Use Y",
          }),
          TestLLM.toolCall("w-done-2", "orchestration_done", { summary: "Implemented with Y" }),
        ],
        "orchestration-verifier": [TestLLM.toolCall("v-pass-2", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const run1 = yield* h.callRun("run-e5-1", { writeScope: [],
        mission: "Install and repair household plumbing pipes and fixtures",
      })
      expect(run1.status).toBe("completed")
      expect(run1.output.outcome).toBe("escalated")
      expect(run1.output.results[0].contractVersion).toBe(1)
      expect(run1.output.results[0].escalation).toEqual({
        blocker: "LIB-LACKS-X",
        proposedChange: "Use Y",
      })

      const afterRun1 = yield* nodeSessions(h.store, h.caller.id)
      expect(afterRun1.filter((c) => String(c.agent) === "orchestration-verifier").length).toBe(0)

      const run2 = yield* h.callRun("run-e5-2", { writeScope: [],
        mission: "Install and repair household plumbing pipes and fixtures",
        amendments: ["Use Y"],
      })
      expect(run2.status).toBe("completed")
      expect(run2.output.outcome).toBe("passed")
      expect(run2.output.results[0].contractVersion).toBe(2)

      const requests = yield* scripted.llm.requests()
      const workerInitialReqs = requests.filter(
        (req) => req.model.id === "orchestration-worker" && req.messages.at(-1)?.role === "user",
      )
      const secondWorkerPrompt = userTextOf(workerInitialReqs[1]!)
      expect(secondWorkerPrompt).toContain("# CONTRACT v2")
      expect(secondWorkerPrompt).toContain("## Amendments\n- Use Y")
    }),
  )

  e2e.effect("E6: worker exiting without exit tool uses last assistant text as implicit claim", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.text("IMPLICIT-CLAIM-MARK", "w-text-1")],
        "orchestration-verifier": [TestLLM.toolCall("v-pass-1", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const res = yield* h.callRun("run-e6", { writeScope: [],
        mission: "Install and repair household plumbing pipes and fixtures",
      })
      expect(res.status).toBe("completed")
      expect(res.output.outcome).toBe("passed")

      const requests = yield* scripted.llm.requests()
      const verifierReq = requests.find((req) => req.model.id === "orchestration-verifier")!
      expect(userTextOf(verifierReq)).toContain("IMPLICIT-CLAIM-MARK")
    }),
  )

  e2e.effect("E7: verifier omitting orchestration_verdict fails closed, retries once, then fails", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w-done-1", "orchestration_done", { summary: "Claim 1" }),
          TestLLM.toolCall("w-done-2", "orchestration_done", { summary: "Claim 2" }),
          TestLLM.toolCall("w-done-3", "orchestration_done", { summary: "Claim 3" }),
        ],
        // Each attempt's verifier is asked once more for a verdict; it never gives one, so the run still fails closed.
        // The repeated finding is no progress: one reframed attempt runs (2.0B recovery), then recovery stops.
        "orchestration-verifier": [
          TestLLM.text("Looks good to me", "v-text-1"),
          TestLLM.text("Looks good, no verdict", "v-text-1b"),
          TestLLM.text("Still looks good", "v-text-2"),
          TestLLM.text("Still no verdict", "v-text-2b"),
          TestLLM.text("Again looks good", "v-text-3"),
          TestLLM.text("Again no verdict", "v-text-3b"),
        ],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const res = yield* h.callRun("run-e7", { writeScope: [],
        mission: "Install and repair household plumbing pipes and fixtures",
      })
      expect(res.status).toBe("completed")
      expect(res.output.outcome).toBe("failed")
      expect(res.output.results[0].attempts).toBe(3)
      expect(res.output.results[0].verdict).toEqual({
        pass: false,
        findings: ["Verifier produced no verdict"],
      })
    }),
  )

  e2e.effect("E7b: a verifier that stops without a verdict is asked once to record it, and the work is not failed for want of one", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.toolCall("w-done-1", "orchestration_done", { summary: "Claim 1" })],
        "orchestration-verifier": [
          TestLLM.text("Verification is incomplete because this agent reached its maximum steps.", "v-out"),
          TestLLM.toolCall("v-pass", "orchestration_verdict", { pass: true, findings: [] }),
        ],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const res = yield* h.callRun("run-e7b", { writeScope: [], mission: "Install and repair household plumbing pipes and fixtures" })
      expect(res.output.outcome).toBe("passed")
      expect(res.output.results[0].attempts).toBe(1)
      const verifierRequests = (yield* scripted.llm.requests()).filter((req) => req.model.id === "orchestration-verifier")
      expect(JSON.stringify(verifierRequests.at(-1)?.messages)).toContain("You stopped without recording a verdict")
    }),
  )

  e2e.effect("2.0B: a specialist starts from a Mission Capsule carrying the parent mission and its delegated requirements", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-lead": [
          TestLLM.toolCall("l-del", "orchestration_delegate", {
            nodeID: "47-2152.00",
            task: "Fix the kitchen pipes",
            writeScope: ["src/plumbing/*"],
            acceptance: ["No leaks under the sink"],
          }),
          TestLLM.toolCall("l-done", "orchestration_done", { summary: "delegated" }),
        ],
        "orchestration-worker": [TestLLM.toolCall("w-done", "orchestration_done", { summary: "Pipes fixed" })],
        "orchestration-verifier": [1, 2].map((n) => TestLLM.toolCall(`v-${n}`, "orchestration_verdict", { pass: true, findings: [] })),
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      yield* h.callRun("run-capsule", { unverifiable: "test fixture", mission: "Renovate building plumbing", target: "47-0000", writeScope: ["src/plumbing/*"] })
      const worker = JSON.stringify((yield* scripted.llm.requests()).find((req) => req.model.id === "orchestration-worker")!.messages)
      expect(worker).toContain("<mission_capsule")
      expect(worker).toContain("Objective: Renovate building plumbing")
      expect(worker).toContain("Delegated task: Fix the kitchen pipes")
      expect(worker).toContain("No leaks under the sink")
    }),
  )

  e2e.effect("E8: hierarchy via explicit lead delegates to descendant worker and verifies both", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-lead": [
          TestLLM.toolCall("l-del-1", "orchestration_delegate", {
            nodeID: "47-2152.00",
            task: "Fix pipes",
            writeScope: ["src/plumbing/*"],
          }),
          TestLLM.toolCall("l-done-1", "orchestration_done", { summary: "Plumbing delegated and verified" }),
        ],
        "orchestration-worker": [TestLLM.toolCall("w-done-1", "orchestration_done", { summary: "Pipes fixed" })],
        "orchestration-verifier": [
          TestLLM.toolCall("v-pass-worker", "orchestration_verdict", { pass: true, findings: [] }),
          TestLLM.toolCall("v-pass-lead", "orchestration_verdict", { pass: true, findings: [] }),
        ],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const res = yield* h.callRun("run-e8", { unverifiable: "test fixture",
        mission: "Renovate building plumbing",
        target: "47-0000",
        writeScope: ["src/plumbing/*"],
      })
      expect(res.status).toBe("completed")
      expect(res.output.route).toBe("hierarchy")
      expect(res.output.outcome).toBe("passed")
      expect(res.output.hops).toBe(2)

      const sessions = yield* nodeSessions(h.store, h.caller.id)
      expect(sessions.map((s) => String(s.agent))).toEqual([
        "orchestration-lead",
        "orchestration-worker",
        "orchestration-verifier",
        // 2.0B: the lead combined one child result, so one acceptance verifier judges it (no consistency lens).
        "orchestration-verifier",
      ])
      const leadSession = sessions[0]!
      const workerSession = sessions[1]!
      expect(workerSession.parentID).toBe(leadSession.id)

      const requests = yield* scripted.llm.requests()
      const workerReq = requests.find((req) => req.model.id === "orchestration-worker")!
      expect(systemTextOf(workerReq)).toContain(OrchestrationPrompt.base.worker)

      const leadReq = requests.find((req) => req.model.id === "orchestration-lead")!
      const leadToolNames = leadReq.tools.flatMap((t) => ("name" in t ? [t.name] : []))
      expect(leadToolNames).not.toContain("edit")
    }),
  )

  e2e.effect(
    "E9: delegation guards reject non-descendants, self, wrong templates, unknown IDs, and out-of-scope globs",
    () =>
      Effect.gen(function* () {
        const scripted = yield* scriptedLLM({
          "orchestration-lead": [
            TestLLM.toolCall("d1", "orchestration_delegate", {
              nodeID: "13-2011.00",
              task: "Outside subtree",
            }),
            TestLLM.toolCall("d2", "orchestration_delegate", {
              nodeID: "47-0000",
              task: "Self delegation",
            }),
            TestLLM.toolCall("d3", "orchestration_delegate", {
              nodeID: "VERIFIER",
              task: "Wrong template",
            }),
            TestLLM.toolCall("d4", "orchestration_delegate", {
              nodeID: "H1",
              task: "Unknown in fixture",
            }),
            TestLLM.toolCall("d5", "orchestration_delegate", {
              nodeID: "47-2152.00",
              task: "Out of write scope",
              writeScope: ["src/other/*"],
            }),
            TestLLM.toolCall("l-done", "orchestration_done", { summary: "Guarded calls handled" }),
          ],
          "orchestration-verifier": [TestLLM.toolCall("v-pass", "orchestration_verdict", { pass: true, findings: [] }), TestLLM.toolCall("v-lens-0", "orchestration_verdict", { pass: true, findings: [] })],
        })
        const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

        const res = yield* h.callRun("run-e9", { unverifiable: "test fixture",
          mission: "Check lead delegation boundaries",
          target: "47-0000",
          writeScope: ["src/plumbing/*"],
        })
        expect(res.status).toBe("completed")
        expect(res.output.outcome).toBe("passed")

        const sessions = yield* nodeSessions(h.store, h.caller.id)
        expect(sessions.map((s) => String(s.agent))).toEqual(["orchestration-lead", "orchestration-verifier"])

        const requests = yield* scripted.llm.requests()
        const lastLeadReq = requests.filter((r) => r.model.id === "orchestration-lead").at(-1)!
        const toolText = JSON.stringify(lastLeadReq.messages)
        expect(toolText).toContain("13-2011.00 is not a descendant of 47-0000")
        expect(toolText).toContain("47-0000 is not a descendant of 47-0000")
        expect(toolText).toContain("VERIFIER")
        expect(toolText).toContain("Unknown orchestration node: H1")
        expect(toolText).toContain("src/other/*")
      }),
  )

  e2e.effect("E10: a rejected delegation costs nothing, but a lead that keeps sending bad ones is stopped", () =>
    Effect.gen(function* () {
      const invalid = Array.from({ length: OrchestrationRun.MAX_REJECTED_PER_LEAD + 1 }, (_, i) =>
        TestLLM.toolCall(`d-${i + 1}`, "orchestration_delegate", {
          nodeID: "13-2011.00",
          task: `Attempt ${i + 1}`,
        }),
      )
      const scripted = yield* scriptedLLM({
        "orchestration-lead": [...invalid, TestLLM.toolCall("l-done", "orchestration_done", { summary: "Hit limit" })],
        "orchestration-verifier": [TestLLM.toolCall("v-pass", "orchestration_verdict", { pass: true, findings: [] }), TestLLM.toolCall("v-lens-0", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const res = yield* h.callRun("run-e10", { writeScope: [], mission: "Test delegation cap", target: "47-0000" })
      expect(res.status).toBe("completed")

      const leadReqs = (yield* scripted.llm.requests()).filter((r) => r.model.id === "orchestration-lead")
      // Well past the eight-delegation budget, each bad call still gets its real reason, never "limit reached".
      expect(JSON.stringify(leadReqs[9]!.messages.at(-1))).toContain("is not a descendant of 47-0000")
      expect(JSON.stringify(leadReqs.map((r) => r.messages.at(-1)))).not.toContain("Delegation limit reached")
      expect(JSON.stringify(leadReqs[OrchestrationRun.MAX_REJECTED_PER_LEAD + 1]!.messages.at(-1))).toContain("Too many rejected delegations")
    }),
  )

  e2e.effect("E11 & E12: residual route includes synthesized DWA checklist when matched and omits it when empty", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w-done-1", "orchestration_done", { summary: "Synthesized 1" }),
          TestLLM.toolCall("w-done-2", "orchestration_done", { summary: "Synthesized 2" }),
        ],
        "orchestration-verifier": [
          TestLLM.toolCall("v-pass-1", "orchestration_verdict", { pass: true, findings: [] }),
          TestLLM.toolCall("v-pass-2", "orchestration_verdict", { pass: true, findings: [] }),
        ],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const resWithDwa = yield* h.callRun("run-e11", { writeScope: [],
        mission: "Costume makeup scripts musical compositions",
      })
      expect(resWithDwa.status).toBe("completed")
      expect(resWithDwa.output.route).toBe("residual")
      expect(String(resWithDwa.output.results[0].nodeID)).toBe("EXT-C4-16")
      expect(resWithDwa.output.hops).toBe(1)

      const resNoDwa = yield* h.callRun("run-e12", { writeScope: [],
        mission: "Reorganize my sock drawer by color",
      })
      expect(resNoDwa.status).toBe("completed")
      expect(resNoDwa.output.route).toBe("residual")

      const requests = yield* scripted.llm.requests()
      const workerInitialReqs = requests.filter(
        (req) => req.model.id === "orchestration-worker" && req.messages.at(-1)?.role === "user",
      )
      const prompt1 = userTextOf(workerInitialReqs[0]!)
      expect(prompt1).toContain("## Synthesized checklist")
      expect(prompt1).toContain("Study details of musical compositions.")
      expect(prompt1).toContain("Review production information to determine costume or makeup requirements.")

      const prompt2 = userTextOf(workerInitialReqs[1]!)
      expect(prompt2).not.toContain("## Synthesized checklist")
    }),
  )

  e2e.effect("E13: hierarchy via scoring dispatches multiple domain leads in order and stops on first failure", () =>
    Effect.gen(function* () {
      const scriptedPass = yield* scriptedLLM({
        "orchestration-lead": [
          TestLLM.toolCall("l1-del", "orchestration_delegate", {
            nodeID: "47-2152.00",
            task: "Repair household plumbing pipes",
          }),
          TestLLM.toolCall("l1-done", "orchestration_done", { summary: "Domain 47 done" }),
          TestLLM.toolCall("l2-del", "orchestration_delegate", {
            nodeID: "13-2011.00",
            task: "Audit company financial statements",
          }),
          TestLLM.toolCall("l2-done", "orchestration_done", { summary: "Domain 13 done" }),
        ],
        "orchestration-worker": [
          TestLLM.toolCall("w1-done", "orchestration_done", { summary: "Pipes repaired" }),
          TestLLM.toolCall("w2-done", "orchestration_done", { summary: "Audit completed" }),
        ],
        "orchestration-verifier": [
          TestLLM.toolCall("v1", "orchestration_verdict", { pass: true, findings: [] }),
          TestLLM.toolCall("v2", "orchestration_verdict", { pass: true, findings: [] }),
          TestLLM.toolCall("v3", "orchestration_verdict", { pass: true, findings: [] }),
          TestLLM.toolCall("v4", "orchestration_verdict", { pass: true, findings: [] }),
          TestLLM.toolCall("v-lens-0", "orchestration_verdict", { pass: true, findings: [] }),
          TestLLM.toolCall("v-lens-1", "orchestration_verdict", { pass: true, findings: [] }),
        ],
      })
      const hPass = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scriptedPass.llmContext })

      const resPass = yield* hPass.callRun("run-e13-pass", { writeScope: [],
        mission: "Audit the company financial statements and repair the household plumbing pipes",
      })
      expect(resPass.status).toBe("completed")
      expect(resPass.output.route).toBe("hierarchy")
      expect(resPass.output.outcome).toBe("passed")
      expect(resPass.output.hops).toBe(2)
      expect(resPass.output.results.map((r: { nodeID: string }) => String(r.nodeID))).toEqual(["47-0000", "13-0000"])

      const scriptedFailFirst = yield* scriptedLLM({
        "orchestration-lead": [TestLLM.toolCall("l1-done-only", "orchestration_done", { summary: "Unverified claim" })],
        "orchestration-verifier": [
          TestLLM.toolCall("v1-fail", "orchestration_verdict", {
            pass: false,
            findings: ["No plumbing work delegated"],
          }),
          TestLLM.toolCall("v-lens-0", "orchestration_verdict", { pass: true, findings: [] }),
        ],
      })
      const hFail = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
        llm: scriptedFailFirst.llmContext,
      })

      const resFail = yield* hFail.callRun("run-e13-fail", { writeScope: [],
        mission: "Audit the company financial statements and repair the household plumbing pipes",
      })
      expect(resFail.status).toBe("completed")
      expect(resFail.output.outcome).toBe("failed")
      expect(resFail.output.results.map((r: { nodeID: string }) => String(r.nodeID))).toEqual(["47-0000"])
    }),
  )

  e2e.effect("E14: prefix identity (H1.2.1) keeps system prompt byte-identical across distinct occupations", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w1", "orchestration_done", { summary: "Plumbing done" }),
          TestLLM.toolCall("w2", "orchestration_done", { summary: "Accounting done" }),
        ],
        "orchestration-verifier": [
          TestLLM.toolCall("v1", "orchestration_verdict", { pass: true, findings: [] }),
          TestLLM.toolCall("v2", "orchestration_verdict", { pass: true, findings: [] }),
        ],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      yield* h.callRun("run-e14-1", { writeScope: [], mission: "Plumbing work", target: "47-2152.00" })
      yield* h.callRun("run-e14-2", { writeScope: [], mission: "Accounting work", target: "13-2011.00" })

      const requests = yield* scripted.llm.requests()
      const workerInitialReqs = requests.filter(
        (req) => req.model.id === "orchestration-worker" && req.messages.at(-1)?.role === "user",
      )
      expect(workerInitialReqs.length).toBe(2)

      const sys1 = systemTextOf(workerInitialReqs[0]!)
      const sys2 = systemTextOf(workerInitialReqs[1]!)
      expect(sys1).toContain(OrchestrationPrompt.base.worker)
      expect(sys2).toContain(OrchestrationPrompt.base.worker)
      expect(sys1).toBe(sys2)

      const user1 = userTextOf(workerInitialReqs[0]!)
      const user2 = userTextOf(workerInitialReqs[1]!)
      expect(user1).not.toBe(user2)
      expect(user1).toContain("47-2152.00")
      expect(user2).toContain("13-2011.00")
    }),
  )

  e2e.effect("E15: writeScope permits edit inside scope, denies edit outside scope, and reaches verifier", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("e-in", "edit", {
            path: "src/plumbing/pipe.ts",
            oldString: "const flow = 0",
            newString: "const flow = 1",
          }),
          TestLLM.toolCall("e-out", "edit", {
            path: "src/other/secret.ts",
            oldString: "const locked = true",
            newString: "const locked = false",
          }),
          TestLLM.toolCall("w-done", "orchestration_done", { summary: "Edited plumbing only" }),
        ],
        "orchestration-verifier": [TestLLM.toolCall("v-pass", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const inPath = path.join(h.workdir.path, "src/plumbing/pipe.ts")
      const outPath = path.join(h.workdir.path, "src/other/secret.ts")
      yield* Effect.promise(() => Bun.write(inPath, "const flow = 0\n"))
      yield* Effect.promise(() => Bun.write(outPath, "const locked = true\n"))

      const res = yield* h.callRun("run-e15", { unverifiable: "test fixture",
        mission: "Install and repair household plumbing pipes and fixtures",
        writeScope: ["src/plumbing/*"],
      })
      expect(res.status).toBe("completed")
      expect(res.output.outcome).toBe("passed")

      const updatedIn = yield* Effect.promise(() => Bun.file(inPath).text())
      const untouchedOut = yield* Effect.promise(() => Bun.file(outPath).text())
      expect(updatedIn).toBe("const flow = 1\n")
      expect(untouchedOut).toBe("const locked = true\n")
    }),
  )

  e2e.effect("E16: interrupting orchestration_run interrupts active worker session and skips verifier", () =>
    Effect.gen(function* () {
      const llmContext = yield* Layer.buildWithScope(TestLLM.layer(), yield* Effect.scope)
      const llm = Context.get(llmContext, TestLLM.Test)
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: llmContext })

      yield* llm.push(TestLLM.text("held", "held-e16"))
      const gate = yield* llm.gate()
      const fiber = yield* h
        .callRun("run-e16", { writeScope: [],
          mission: "Install and repair household plumbing pipes and fixtures",
        })
        .pipe(Effect.forkScoped({ startImmediately: true }))

      yield* gate.started
      yield* Fiber.interrupt(fiber)
      const exit = yield* Fiber.await(fiber)
      expect(Exit.hasInterrupts(exit)).toBe(true)

      const activeSet = yield* h.sessions.active
      const children = yield* nodeSessions(h.store, h.caller.id)
      const workerSession = children.find((c) => String(c.agent) === "orchestration-worker")!
      expect(activeSet.has(workerSession.id)).toBe(false)
      expect(children.filter((c) => String(c.agent) === "orchestration-verifier")).toEqual([])
    }),
  )

  e2e.effect("E17 & edge cases: flag-off hides tool and fails service; invalid missions and targets fail cleanly", () =>
    Effect.gen(function* () {
      const hOff = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: false })
      const offTools = yield* toolDefinitions(hOff.tools)
      expect(offTools.some((t) => t.name === "orchestration_run")).toBe(false)

      const offDirect = yield* Effect.exit(
        hOff.orchestrationRun.run({ mission: "Install pipes" }, { sessionID: hOff.caller.id }),
      )
      expect(Exit.isFailure(offDirect)).toBe(true)
      if (Exit.isFailure(offDirect)) {
        const first = Array.from(offDirect.cause.reasons)[0]
        if (first?._tag === "Fail") {
          expect(first.error._tag).toBe("OrchestrationRegistry.FlagDisabledError")
        }
      }

      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w-notask", "orchestration_done", { summary: "Ran taskless worker" }),
        ],
        "orchestration-verifier": [TestLLM.toolCall("v-notask", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const hOn = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const emptyRes = yield* hOn.callRun("run-empty", { writeScope: [], mission: "   " })
      expect(emptyRes.status).toBe("error")

      const hugeRes = yield* hOn.callRun("run-huge", { writeScope: [], mission: "x".repeat(200_001) })
      expect(hugeRes.status).toBe("error")

      const unknownTarget = yield* hOn.callRun("run-unknown", { writeScope: [],
        mission: "Valid mission",
        target: "DOES-NOT-EXIST",
      })
      expect(unknownTarget.status).toBe("error")

      const rootTarget = yield* hOn.callRun("run-root", { writeScope: [],
        mission: "Valid mission",
        target: "ROOT",
      })
      expect(rootTarget.status).toBe("error")

      const verifierTarget = yield* hOn.callRun("run-verifier", { writeScope: [],
        mission: "Valid mission",
        target: "VERIFIER",
      })
      expect(verifierTarget.status).toBe("error")

      const tasklessWorker = yield* hOn.callRun("run-dwa-worker", { writeScope: [],
        mission: "Review art materials",
        target: "4.A.1.a.1.I01.D01",
      })
      expect(tasklessWorker.status).toBe("completed")
      expect(tasklessWorker.output.outcome).toBe("passed")
      const requests = yield* scripted.llm.requests()
      const workerReq = requests.find((r) => r.model.id === "orchestration-worker")!
      expect(userTextOf(workerReq)).not.toContain("## Relevant tasks")
    }),
  )

  e2e.effect("A2: three parallel delegate calls run in order and each is counted", () =>
    Effect.gen(function* () {
      const delegate = (id: string, task: string) =>
        StreamEvent.toolCall({
          id,
          name: "orchestration_delegate",
          input: { nodeID: "47-2152.00", task, writeScope: ["src/plumbing/*"] },
        })
      const scripted = yield* scriptedLLM({
        "orchestration-lead": [
          TestLLM.toolCalls(delegate("d1", "T1"), delegate("d2", "T2"), delegate("d3", "T3")),
          TestLLM.toolCall("l-done", "orchestration_done", { summary: "all three" }),
        ],
        "orchestration-worker": ["W1", "W2", "W3"].map((summary) =>
          TestLLM.toolCall(`w-${summary}`, "orchestration_done", { summary }),
        ),
        "orchestration-verifier": [1, 2, 3, 4, TestLLM.toolCall("v-lens-0", "orchestration_verdict", { pass: true, findings: [] })].map((n) =>
          TestLLM.toolCall(`v-${n}`, "orchestration_verdict", { pass: true, findings: [] }),
        ),
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })

      const res = yield* h.callRun("a2", { unverifiable: "test fixture",
        mission: "Renovate building plumbing",
        target: "47-0000",
        writeScope: ["src/plumbing/*"],
      })
      expect(res.output.outcome).toBe("passed")

      const requests = yield* scripted.llm.requests()
      const lead = requests.filter((request) => request.model.id === "orchestration-lead").at(-1)!
      const results = lead.messages
        .filter((message) => message.role === "tool")
        .flatMap((message) => message.content.map((part) => JSON.stringify(part.result)))
      // Three delegation results, then the acknowledgement of the lead's own orchestration_done.
      expect(results.length).toBe(4)
      expect(results[0]).toContain("W1")
      expect(results[1]).toContain("W2")
      expect(results[2]).toContain("W3")
      expect(results.slice(0, 3).join("")).not.toContain("Delegation limit reached")
    }),
  )
})

describe("write-scope narrowing", () => {
  test("a narrower glob inside the lead's scope is covered; a wider or sideways one is not", () => {
    const covers = OrchestrationRun.globCovers
    expect(covers("src/*", "src/*")).toBe(true)
    expect(covers("src/*", "src/invoice.ts")).toBe(true)
    expect(covers("src/*", "src/*.ts")).toBe(true)
    expect(covers("src/**", "src/billing/*")).toBe(true)
    expect(covers("src/**", "src/**/*.ts")).toBe(true)
    expect(covers("src/*", "src/billing/*")).toBe(false)
    expect(covers("src/*", "src/**")).toBe(false)
    expect(covers("src/*", "tests/*")).toBe(false)
    expect(covers("src/*", "*")).toBe(false)
  })
})

describe("disposable write scopes", () => {
  e2e.effect("a run whose write scope is a scratch, evaluations or .tmp directory is refused before any node starts", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({})
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const res = yield* h.callRun("run-scratch", {
        unverifiable: "test fixture",
        mission: "Install and repair household plumbing pipes and fixtures",
        writeScope: ["src/plumbing/*", "scratch/*"],
      })
      expect(res.status).toBe("error")
      expect(JSON.stringify(res)).toContain("disposable directory")
      expect(yield* scripted.llm.requests()).toEqual([])
    }),
  )
})

describe("subdirectory caller resolves to git repository root", () => {
  e2e.live("a caller inside packages/cli edits packages/core/* and runs repo-root checks cleanly", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("e-sub", "edit", {
            path: "packages/core/src/pipe.ts",
            oldString: "export const flow = 0",
            newString: "export const flow = 42",
          }),
          TestLLM.toolCall("w-sub", "orchestration_done", { summary: "Updated pipe in packages/core" }),
        ],
        "orchestration-verifier": [TestLLM.toolCall("v-sub", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const cliDir = path.join(h.workdir.path, "packages/cli")
      const targetFile = path.join(h.workdir.path, "packages/core/src/pipe.ts")
      yield* Effect.promise(async () => {
        await initRepo(h.workdir.path)
        await fs.mkdir(cliDir, { recursive: true })
        await Bun.write(targetFile, "export const flow = 0\n")
      })
      const subCaller = yield* h.sessions.create({
        location: Location.Ref.make({ directory: AbsolutePath.make(cliDir) }),
        model: h.caller.model!,
      })
      const out = yield* h.orchestrationRun.run(
        {
          mission: "Install and repair household plumbing pipes and fixtures",
          writeScope: ["packages/core/src/*"],
          checks: ["grep -q 'flow = 42' packages/core/src/pipe.ts"],
        },
        { sessionID: subCaller.id },
      )
      expect(out.outcome).toBe("passed")
      expect(yield* Effect.promise(() => Bun.file(targetFile).text())).toBe("export const flow = 42\n")
    }),
  )
})

describe("a run in another repository", () => {
  const pipeRepo = (dir: string) =>
    Effect.promise(async () => {
      const { git, initRepo } = await import("./fixture/git")
      await initRepo(dir)
      await Bun.write(path.join(dir, "src", "pipe.ts"), "export const flow = 0\n")
      await git(dir, "add", ".")
      await git(dir, "commit", "-q", "-m", "base")
    })

  e2e.live("edits, checks and records the other repository and leaves the caller's untouched", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("e-other", "edit", { path: "src/pipe.ts", oldString: "flow = 0", newString: "flow = 42" }),
          TestLLM.toolCall("w-other", "orchestration_done", { summary: "Updated pipe in the other repository" }),
        ],
        "orchestration-verifier": [TestLLM.toolCall("v-other", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const other = yield* tmpdirScoped()
      yield* pipeRepo(h.workdir.path)
      yield* pipeRepo(other.path)
      const res = yield* h.callRun("run-other", {
        mission: "Install and repair household plumbing pipes and fixtures",
        writeScope: ["src/*"],
        checks: ["grep -q 'flow = 42' src/pipe.ts"],
        repository: path.join(other.path, "src"),
      })
      expect(res.status).toBe("completed")
      expect(res.output.outcome).toBe("passed")
      expect(yield* Effect.promise(() => Bun.file(path.join(other.path, "src/pipe.ts")).text())).toBe("export const flow = 42\n")
      expect(yield* Effect.promise(() => Bun.file(path.join(h.workdir.path, "src/pipe.ts")).text())).toBe("export const flow = 0\n")
      // Nodes placed in another Location have no Session parent, so they are found by agent.
      const nodes = (yield* h.store.list()).filter((item) => String(item.agent).startsWith("orchestration-"))
      expect(nodes.map((item) => String(item.agent)).toSorted()).toEqual(["orchestration-verifier", "orchestration-worker"])
      expect(nodes.every((item) => item.location.directory === other.path)).toBe(true)
      // The run is recorded under the caller with the repository it worked in, which the sidebar shows.
      const recorded = yield* h.ledger.records(h.caller.id)
      expect(recorded.map((item) => item.run.directory)).toEqual([other.path])
    }),
  )

  e2e.live("two runs started at once from one session in two repositories both pass, each in its own repository", () =>
    Effect.gen(function* () {
      const sh = TestLLM.toolCall("w-sh", "shell", { command: "sed -i 's/flow = 0/flow = 42/' src/pipe.ts" })
      // Both workers' requests interleave, so each step is keyed by what came before it rather than by worker.
      const scripted = yield* scriptedLLM(
        {
          "orchestration-worker": [sh, sh],
          "after-shell": [
            TestLLM.toolCall("w-d1", "orchestration_done", { summary: "flow is 42" }),
            TestLLM.toolCall("w-d2", "orchestration_done", { summary: "flow is 42" }),
          ],
          "orchestration-verifier": [
            TestLLM.toolCall("v-1", "orchestration_verdict", { pass: true, findings: [] }),
            TestLLM.toolCall("v-2", "orchestration_verdict", { pass: true, findings: [] }),
          ],
        },
        {
          route: (request) => {
            const last = request.messages.at(-1)
            if (last?.role === "tool" && last.content.some((part) => part.name === "shell")) return "after-shell"
            return request.model.id
          },
        },
      )
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const first = yield* tmpdirScoped()
      const second = yield* tmpdirScoped()
      yield* pipeRepo(first.path)
      yield* pipeRepo(second.path)
      const input = (directory: string) => ({
        mission: "Install and repair household plumbing pipes and fixtures",
        writeScope: ["src/*"],
        checks: ["grep -q 'flow = 42' src/pipe.ts"],
        directory,
      })
      const results = yield* Effect.all(
        [first.path, second.path].map((directory) => h.orchestrationRun.run(input(directory), { sessionID: h.caller.id })),
        { concurrency: "unbounded" },
      )
      expect(results.map((result) => result.outcome)).toEqual(["passed", "passed"])
      for (const directory of [first.path, second.path])
        expect(yield* Effect.promise(() => Bun.file(path.join(directory, "src/pipe.ts")).text())).toBe("export const flow = 42\n")
      const recorded = yield* h.ledger.records(h.caller.id)
      expect(recorded.map((item) => item.run.directory).toSorted()).toEqual([first.path, second.path].toSorted())
    }),
  )

  e2e.live("refuses a relative name that is no reference, while supporting non-git directories via repository", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.toolCall("w-plain", "orchestration_done", { summary: "built in plain folder" })],
        "orchestration-verifier": [TestLLM.toolCall("v-plain", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const plain = yield* tmpdirScoped()
      const input = { mission: "Install plumbing pipes", writeScope: [] }
      const relative = yield* h.callRun("rel", { ...input, repository: "sibling" })
      expect(relative.status).toBe("error")
      expect(JSON.stringify(relative.error)).toContain("neither a project reference nor an absolute path")
      const outside = yield* h.callRun("plain", { ...input, repository: plain.path })
      expect(outside.status).toBe("completed")
      expect(outside.output.outcome).toBe("passed")
    }),
  )
})

describe("write scope is judged on the worker's own delta", () => {
  const sh = (id: string, command: string) => TestLLM.toolCall(id, "shell", { command })
  const done = (id: string) => TestLLM.toolCall(id, "orchestration_done", { summary: "done" })
  const repo = (dir: string) =>
    Effect.promise(async () => {
      const { git, initRepo } = await import("./fixture/git")
      await initRepo(dir)
      await Bun.write(path.join(dir, "src", "plumbing", "keep.ts"), "export const keep = 1\n")
      await git(dir, "add", ".")
      await git(dir, "commit", "-q", "-m", "base")
      // The developer's own state before the run: an untracked note and an edited tracked file, both outside the scope.
      await Bun.write(path.join(dir, "developer-note.txt"), "mine\n")
    })

  e2e.live("pre-existing untracked files never count against the worker, and the verifier is told exactly what it changed", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [sh("w1", "printf 'export const a = 1\\n' > src/plumbing/a.ts"), done("w2")],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("delta-pass", { unverifiable: "test fixture", mission: "Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] })
      expect(res.output.outcome).toBe("passed")
      const verifier = (yield* scripted.llm.requests()).find((request) => request.model.id === "orchestration-verifier")!
      const text = userTextOf(verifier)
      expect(text).toContain("harness diff: the worker changed src/plumbing/a.ts")
      expect(text).not.toContain("developer-note.txt")
    }),
  )

  e2e.live("a file another program changes while the worker runs no tool is not the worker's work and does not fail it", () =>
    Effect.gen(function* () {
      const h0 = { dir: "" }
      // The second reply is computed while no worker tool runs: a person's editor saves a file outside the scope then.
      const elsewhere = Stream.unwrap(
        Effect.promise(async () => {
          await Bun.write(path.join(h0.dir, "docs", "elsewhere.md"), "edited by a person\n")
          return Stream.fromIterable(done("w2"))
        }),
      )
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [sh("w1", "printf 'export const a = 1\\n' > src/plumbing/a.ts"), elsewhere],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      h0.dir = h.workdir.path
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("delta-concurrent", { unverifiable: "test fixture", mission: "Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] })
      expect(res.output.outcome).toBe("passed")
      const verifier = (yield* scripted.llm.requests()).find((request) => request.model.id === "orchestration-verifier")!
      const text = userTextOf(verifier)
      expect(text).toContain("harness diff: the worker changed src/plumbing/a.ts (")
      expect(text).toContain("docs/elsewhere.md changed during the run by another program")
    }),
  )

  e2e.live("two runs at once in one folder are not blamed for each other's files and cannot remove them", () =>
    Effect.gen(function* () {
      const pass = (id: string) => TestLLM.toolCall(id, "orchestration_verdict", { pass: true, findings: [] })
      const route = (request: { readonly model: { readonly id: unknown }; readonly messages: unknown }) => {
        const id = String(request.model.id)
        const task = /## Goal\\n(TASK-[AB])/.exec(JSON.stringify(request.messages))?.[1]
        return id === "orchestration-worker" && task ? `${id}#${task}` : id
      }
      const scripted = yield* scriptedLLM({
        "orchestration-worker#TASK-A": [
          sh("a1", "i=0; while [ ! -f docs/b.md ] && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done; printf 'export const a = 1\\n' > src/plumbing/a.ts"),
          sh("a2", "rm -f docs/b.md; rm -f src/plumbing/keep.ts; true"),
          done("a3"),
        ],
        "orchestration-worker#TASK-B": [sh("b1", "mkdir -p docs; printf 'b\\n' > docs/b.md; sleep 0.5"), done("b2")],
        "orchestration-verifier": [pass("v1"), pass("v2")],
     }, { route })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      yield* repo(h.workdir.path)
      const results = yield* Effect.all(
        [
          h.callRun("beside-a", { unverifiable: "test fixture", mission: "TASK-A Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] }),
          h.callRun("beside-b", { unverifiable: "test fixture", mission: "TASK-B Install and repair household plumbing pipes and fixtures", writeScope: ["docs/*"] }),
        ],
        { concurrency: 2 },
      )
      expect(results.map((res) => res.output.outcome)).toEqual(["passed", "passed"])
      const exists = (...parts: string[]) => Effect.promise(() => Bun.file(path.join(h.workdir.path, ...parts)).exists())
      expect(yield* exists("src", "plumbing", "a.ts")).toBe(true)
      expect(yield* exists("docs", "b.md")).toBe(true)
      expect(yield* exists("src", "plumbing", "keep.ts")).toBe(false)
      const told = (yield* scripted.llm.requests()).filter((request) => route(request) === "orchestration-worker#TASK-A").at(-1)!
      expect(JSON.stringify(told.messages)).toContain("Other agents work in this folder at the same time, on `docs/*`")
    }),
  )

  e2e.live("a worker reads what another run of its conversation found, and writes only in its own", () =>
    Effect.gen(function* () {
      const seen = { first: "" }
      const later = (make: (runID: string) => ReturnType<typeof TestLLM.toolCall>) => Stream.unwrap(Effect.sync(() => Stream.fromIterable(make(seen.first))))
      const pass = (id: string) => TestLLM.toolCall(id, "orchestration_verdict", { pass: true, findings: [] })
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("w1", "blackboard_write", { kind: "finding", key: "codes", summary: "The code is SAVE10", value: "SAVE10" }),
          done("w2"),
          later((runID) => TestLLM.toolCall("r1", "blackboard_read", { runID, mode: "list" })),
          TestLLM.toolCall("r2", "blackboard_read", { runID: "orn_unknown", mode: "list" }),
          later((runID) => TestLLM.toolCall("r3", "blackboard_write", { runID, kind: "finding", key: "codes", summary: "changed", value: "x" })),
          done("r4"),
        ],
        "orchestration-verifier": [pass("v1"), pass("v2")],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags: { executive_kernel: true } })
      yield* repo(h.workdir.path)
      const mission = "Install and repair household plumbing pipes and fixtures"
      const first = yield* h.callRun("read-a", { unverifiable: "test fixture", mission, writeScope: ["src/plumbing/*"] })
      seen.first = String((yield* h.ledger.node(first.output.results[0]!.sessionID))!.run_id)
      yield* h.callRun("read-b", { unverifiable: "test fixture", mission, writeScope: ["docs/*"] })
      const last = (yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-worker").at(-1)!
      const text = JSON.stringify(last.messages)
      expect(text).toContain("The code is SAVE10")
      expect(text.match(/Cross-run access denied/g)?.length).toBe(2)
    }),
  )

  e2e.live("outside a git repository the verifier is told what changed inside the scope, and that the rest cannot be measured", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [sh("w1", "printf 'export const a = 1\\n' > src/plumbing/a.ts"), done("w2")],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      yield* Effect.promise(() => Bun.write(path.join(h.workdir.path, "src", "plumbing", "keep.ts"), "export const keep = 1\n"))
      const res = yield* h.callRun("delta-plain", { unverifiable: "test fixture", mission: "Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] })
      expect(res.output.outcome).toBe("passed")
      const verifier = (yield* scripted.llm.requests()).find((request) => request.model.id === "orchestration-verifier")!
      const text = userTextOf(verifier)
      expect(text).toContain("harness diff: inside the write scope the worker changed src/plumbing/a.ts.")
      expect(text).toContain("not a git repository")
      expect(text).not.toContain("keep.ts")
    }),
  )

  e2e.live("a file the worker wrote outside its scope (even by shell) fails the attempt as a fact, without a verifier", () =>
    Effect.gen(function* () {
      const attempt = (n: number) => [sh(`o${n}`, "printf 'x\\n' > outside.txt"), done(`d${n}`)]
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [1, 2, 3, 4, 5, 6].flatMap(attempt),
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      yield* repo(h.workdir.path)
      const res = yield* h.callRun("delta-fail", { unverifiable: "test fixture", mission: "Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] })
      expect(res.output.outcome).not.toBe("passed")
      expect(JSON.stringify(res.output)).toContain("outside the write scope")
      expect((yield* scripted.llm.requests()).some((request) => request.model.id === "orchestration-verifier")).toBe(false)
      // The developer's note is untouched by the rollback of the worker's failed work.
      expect(yield* Effect.promise(() => Bun.file(path.join(h.workdir.path, "developer-note.txt")).exists())).toBe(true)
    }),
  )
})

describe("meta-dispatch wording never reaches a worker", () => {
  const META = "Execute this via orchestration_run so it routes to a specialist, runs in an isolated worktree, and records into INDEX.json upon independent verification."
  const mission = `Install and repair household plumbing pipes and fixtures. ${META}`

  test("only the routing sentence is stripped; the deliverable and the text without it are kept", () => {
    const strip = OrchestrationContract.stripMetaDispatch
    expect(strip(mission)).toBe("Install and repair household plumbing pipes and fixtures.")
    expect(strip("Run this through orchestration_run\nAdd a slugify helper in src/slug.ts")).toBe("Add a slugify helper in src/slug.ts")
    expect(strip("Fix the bug in how orchestration_run reports budget breaches")).toBe("Fix the bug in how orchestration_run reports budget breaches")
    expect(strip(META)).toBe(META)
  })

  test("a blocker that says orchestration is missing is recognised; real blockers are not", () => {
    const claims = OrchestrationContract.claimsOrchestrationMissing
    expect(claims("The requested orchestration_run mechanism is not available in the tool catalog; only orchestration history is exposed.")).toBe(true)
    expect(claims("orchestration_run is unavailable")).toBe(true)
    expect(claims("The library has no slugify export, so the helper cannot be built as written")).toBe(false)
    expect(claims("The write scope excludes the file the goal names")).toBe(false)
  })

  e2e.effect("a mission carrying the routing sentence gives the worker a clean contract and it is not told to look for orchestration_run", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.toolCall("w", "orchestration_done", { summary: "done" })],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const res = yield* h.callRun("meta", { unverifiable: "test fixture", mission, writeScope: ["src/plumbing/*"] })
      expect(res.output.outcome).toBe("passed")
      const worker = (yield* scripted.llm.requests()).find((request) => request.model.id === "orchestration-worker")!
      expect(userTextOf(worker)).toContain("household plumbing")
      expect(userTextOf(worker)).not.toContain("orchestration_run")
      expect(systemTextOf(worker)).toContain("ALREADY the routed specialist")
    }),
  )

  e2e.effect("a worker that escalates because orchestration_run is missing is refused, keeps working and finishes", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [
          TestLLM.toolCall("e", "orchestration_escalate", {
            blocker: "The requested orchestration_run mechanism is not available in the tool catalog.",
            proposedChange: "Provide orchestration_run.",
          }),
          TestLLM.toolCall("d", "orchestration_done", { summary: "done" }),
        ],
        "orchestration-verifier": [TestLLM.toolCall("v", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      const res = yield* h.callRun("self", { unverifiable: "test fixture", mission: "Install and repair household plumbing pipes and fixtures", writeScope: ["src/plumbing/*"] })
      expect(res.output.outcome).toBe("passed")
      expect(JSON.stringify(yield* scripted.llm.requests())).toContain("Escalation refused")
    }),
  )
})
