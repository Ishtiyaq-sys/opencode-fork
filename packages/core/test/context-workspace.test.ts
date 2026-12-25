import { describe, expect } from "bun:test"
import path from "path"
import { Effect, Layer } from "effect"
import { Message, SystemPart } from "@opencode/ai/effect"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { Orchestration } from "@opencode/schema/orchestration"
import { SessionID } from "@opencode/schema/session-id"
import { ContextIntelligence } from "@opencode/core/session/context-intelligence"
import { ContextWorkspace } from "@opencode/core/session/context-workspace"
import { PromptAssembler } from "@opencode/core/session/prompt-assembler"
import { OrchestrationNodeTable, OrchestrationRunTable, TaskStateMachineTable, VerificationEvidenceTable } from "@opencode/core/orchestration/sql"
import { MissionRevisionTable } from "@opencode/core/session/sql"
import { OrchestrationApi } from "@opencode/core/orchestration/api"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "./lib/orchestration"
import { executeTool, toolIdentity } from "./lib/tool"

const it = testEffect(Layer.empty)

type Harness = Effect.Success<ReturnType<typeof orchestrationLayer>>

const FLAGS = { executive_kernel: true, context_files: true }
const open = () => orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" }, flags: FLAGS })
const services = (h: Harness) =>
  Effect.gen(function* () {
    const workspace = yield* ContextWorkspace.Service.pipe(Effect.provide(h.locationContext))
    const db = h.db
    return { workspace, db }
  })

const contract = (nodeID: string, goal: string, acceptance: ReadonlyArray<string>): Orchestration.Contract => ({
  version: 1,
  nodeID: Orchestration.NodeID.make(nodeID),
  mission: "Ship the invoicing feature",
  goal,
  acceptance: [...acceptance],
  writeScope: ["src/**"],
  forbidden: [],
  amendments: [],
})

/** A run of the caller with two tasks: A rests on the CSV export requirement, B on the PDF one; each has passing evidence. */
const seedRun = (h: Harness, db: Harness["db"]) =>
  Effect.gen(function* () {
    const runID = Orchestration.RunID.create()
    yield* db.insert(OrchestrationRunTable).values({ id: runID, caller_session_id: h.caller.id, mission: "Ship the invoicing feature", route: "hierarchy", time_created: 1_000, time_updated: 1_000 }).run()
    const task = (id: string, nodeID: string, goal: string, acceptance: ReadonlyArray<string>, state: Orchestration.TaskState) =>
      db
        .insert(TaskStateMachineTable)
        .values({
          id: Orchestration.TaskID.make(id),
          run_id: runID,
          node_id: Orchestration.NodeID.make(nodeID),
          state,
          mode: "orchestrated",
          revision: 1,
          contract_json: contract(nodeID, goal, acceptance),
          idempotency_key: Orchestration.IdempotencyKey.make(`${runID}/${nodeID}`),
          write_scope_json: ["src/**"],
          dependencies_json: [],
          evidence_ids_json: [],
          history_json: [],
          time_created: 1_000,
          time_updated: 1_000,
        })
        .run()
    yield* task("tsk_a", "01-0001.00", "Build the CSV export", ["Invoices export to CSV with a header row"], "verified_completion")
    yield* task("tsk_b", "01-0002.00", "Build the PDF view", ["Invoices render as PDF"], "executing")
    const evidence = (id: string, nodeID: string, criterion: string) =>
      db
        .insert(VerificationEvidenceTable)
        .values({
          id: Orchestration.VerificationEvidenceID.make(id),
          run_id: runID,
          node_id: Orchestration.NodeID.make(nodeID),
          task_id: Orchestration.TaskID.make(id === "evd_a" ? "tsk_a" : "tsk_b"),
          verifier_kind: "deterministic",
          method: "harness check",
          commands_json: [{ command: "bun test", exitCode: 0 }],
          verdict: "pass",
          passed: true,
          summary: `${criterion} holds`,
          evidence_json: {
            schemaVersion: Orchestration.SchemaVersion.make(1),
            id: Orchestration.VerificationEvidenceID.make(id),
            runID,
            nodeID: Orchestration.NodeID.make(nodeID),
            verifierKind: "deterministic",
            method: "harness check",
            acceptanceCriteria: [criterion],
            verdict: "pass",
            passed: true,
            summary: `${criterion} holds`,
            findings: [],
            timeCreated: 1_000,
          } as never,
          time_created: 1_000,
        })
        .run()
    yield* evidence("evd_a", "01-0001.00", "Invoices export to CSV with a header row")
    yield* evidence("evd_b", "01-0002.00", "Invoices render as PDF")
    return runID
  })

const prompt = (h: Harness, text: string) =>
  h.hooks.trigger("session", "prompt", { sessionID: h.caller.id, messageID: "msg_1", prompt: { text }, delivery: "steer" } as never)

const contextEvent = (h: Harness, text: string, model = h.caller.model!) =>
  ({
    sessionID: h.caller.id,
    agent: toolIdentity.agent,
    model,
    system: [],
    messages: [
      { role: "user", content: [{ type: "text", text: "earlier request" }] },
      { role: "assistant", content: [{ type: "text", text: "earlier answer" }] },
      { role: "user", content: [{ type: "text", text }] },
    ],
    options: {},
    tools: {} as never,
  }) as never

const systemText = (event: { readonly system: ReadonlyArray<{ readonly text: string }> }) => event.system.map((part) => part.text).join("\n")

describe("context files (§6.4)", () => {
  it.live("the mission contract starts from the prompt and a requirement change invalidates only what rests on it", () =>
    Effect.gen(function* () {
      const h = yield* open()
      const { workspace, db } = yield* services(h)
      const runID = yield* seedRun(h, db)
      const artifactFile = (name: string) => Effect.promise(() => Bun.write(path.join(h.workdir.path, name), `${name}\n`))
      yield* artifactFile("export.csv")
      yield* artifactFile("view.pdf")
      const projectID = (yield* h.sessions.get(h.caller.id)).projectID
      const register = (file: string, nodeID: string) =>
        h.artifactRegistry.register({ runID, projectID, nodeID: Orchestration.NodeID.make(nodeID), workspaceRoot: h.workdir.path, path: file, provenance: { source: "specialist", actor: nodeID } })
      const csv = yield* register("export.csv", "01-0001.00")
      const pdf = yield* register("view.pdf", "01-0002.00")

      yield* prompt(h, "Ship the invoicing feature")
      const first = yield* workspace.mission(h.caller.id)
      expect(first?.revision).toBe(1)
      expect(first?.actor).toBe("executive")
      yield* workspace.revise({ sessionID: h.caller.id, projectID, actor: "user", amendment: "state the two outputs", add: ["Invoices export to CSV with a header row", "Invoices render as PDF"] })
      const before = (yield* workspace.mission(h.caller.id))!
      const csvReq = before.requirements.find((item) => item.text.includes("CSV"))!
      const filesBefore = new Map((yield* workspace.list({ kind: "session", sessionID: h.caller.id }, { projectID, sessionID: h.caller.id })).map((file) => [file.name, file.version]))

      // A stale revision is refused and writes nothing.
      const stale = yield* workspace.revise({ sessionID: h.caller.id, projectID, actor: "user", amendment: "late", expectedRevision: before.revision - 1, change: [{ id: csvReq.id, text: "x" }] })
      expect(stale.ok).toBe(false)
      expect(stale.conflict).toContain("Stale mission revision")
      expect((yield* workspace.mission(h.caller.id))!.revision).toBe(before.revision)
      const unknown = yield* workspace.revise({ sessionID: h.caller.id, projectID, actor: "user", amendment: "?", expectedRevision: before.revision, remove: ["R99"] })
      expect(unknown.conflict).toContain("Unknown requirement R99")

      const changed = yield* workspace.revise({
        sessionID: h.caller.id,
        projectID,
        actor: "user",
        amendment: "CSV must be semicolon separated",
        expectedRevision: before.revision,
        change: [{ id: csvReq.id, text: "Invoices export to CSV separated by semicolons" }],
      })
      expect(changed.ok).toBe(true)
      const impact = changed.mission!.impact
      expect(impact.requirements).toEqual([csvReq.id])
      expect(impact.tasks).toEqual(["tsk_a"])
      expect(impact.evidence).toEqual(["evd_a"])
      expect(impact.artifacts).toEqual([csv.record.id])
      expect(impact.projections).toEqual(["mission.md", "requirements.md", "plan.json", "progress.md", "handoff.md", "verification.json", "artifacts.json", "checkpoint.json"])
      // The revision row is the record; the registry marked only the CSV artifact outdated.
      expect((yield* db.select().from(MissionRevisionTable).all()).map((row) => row.revision)).toEqual([1, 2, 3])
      const caller = { projectID, allowCrossRun: true, allowAllReaders: true }
      expect((yield* h.artifactRegistry.get(csv.record.id, caller)).valid).toBe(false)
      expect((yield* h.artifactRegistry.get(pdf.record.id, caller)).valid).toBe(true)

      const scope = { kind: "session" as const, sessionID: h.caller.id }
      const self = { projectID, sessionID: h.caller.id }
      const plan = yield* workspace.read({ scope, caller: self, file: "plan.json" })
      expect(plan.entries.find((entry) => entry.handle === "task:tsk_a")?.validity).toBe("invalidated")
      expect(plan.entries.find((entry) => entry.handle === "task:tsk_b")?.validity).toBe("current")
      const verification = yield* workspace.read({ scope, caller: self, file: "verification.json" })
      expect(verification.entries.find((entry) => entry.handle === "evidence:evd_a")?.validity).toBe("invalidated")
      expect(verification.entries.find((entry) => entry.handle === "evidence:evd_b")?.validity).toBe("verified")
      // Unaffected files keep their version; affected ones get a new one.
      const filesAfter = new Map((yield* workspace.list(scope, self)).map((file) => [file.name, file.version]))
      for (const name of ["findings.md", "research.md", "patterns.md", "failures.md", "decisions.md", "assumptions.md"] as const) expect([name, filesAfter.get(name)]).toEqual([name, filesBefore.get(name)])
      for (const name of changed.mission!.impact.projections) expect([name, filesAfter.get(name)]).not.toEqual([name, filesBefore.get(name)])
      // A reference to the old version reads as outdated, and the reconstruction tells the model to redo only task A.
      const old = yield* workspace.read({ scope, caller: self, file: "requirements.md", version: filesBefore.get("requirements.md")! })
      expect(old.outdated).toBe(true)
      expect(old.content).toContain("separated by semicolons")
      const rebuilt = yield* workspace.reconstruct(scope, self)
      expect(rebuilt.remaining).toContain("redo 01-0001.00: Build the CSV export (invalidated by a contract change)")
      expect(rebuilt.remaining.some((line) => line.includes("01-0002.00 executing"))).toBe(true)
      expect(rebuilt.evidence).toEqual(["evd_b (01-0002.00 pass)"])

      // A follow-up prompt is one instruction, not a standing requirement: it does not pile up in the contract.
      const requirements = (yield* workspace.mission(h.caller.id))!.requirements
      yield* prompt(h, "add a debug log to parse()")
      yield* prompt(h, "remove the debug log from parse()")
      expect((yield* workspace.mission(h.caller.id))!.requirements).toEqual(requirements)
    }),
    30_000,
  )

  it.live("steering writes the durable contract and reports only what it invalidated, not every artifact of the project", () =>
    Effect.gen(function* () {
      const h = yield* open()
      const { workspace, db } = yield* services(h)
      const api = yield* OrchestrationApi.Service.pipe(Effect.provide(h.locationContext))
      const runID = yield* seedRun(h, db)
      const callerSession = yield* h.sessions.get(h.caller.id)
      const projectID = callerSession.projectID
      // Another session's run in the same project, with an artifact this session's contract does not touch.
      const elsewhere = yield* h.sessions.create({ location: callerSession.location })
      const otherRun = Orchestration.RunID.create()
      yield* db.insert(OrchestrationRunTable).values({ id: otherRun, caller_session_id: elsewhere.id, mission: "Other work", route: "hierarchy", time_created: 1_000, time_updated: 1_000 }).run()
      const register = (run: Orchestration.RunID, file: string, nodeID: string) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => Bun.write(path.join(h.workdir.path, file), `${file}\n`))
          return (yield* h.artifactRegistry.register({ runID: run, projectID, nodeID: Orchestration.NodeID.make(nodeID), workspaceRoot: h.workdir.path, path: file, provenance: { source: "specialist", actor: nodeID } })).record.id
        })
      const csv = yield* register(runID, "export.csv", "01-0001.00")
      const pdf = yield* register(runID, "view.pdf", "01-0002.00")
      const unrelated = yield* register(otherRun, "other.txt", "01-0001.00")
      yield* prompt(h, "Ship the invoicing feature")
      const revision = () => ContextIntelligence.getSessionState(h.caller.id)!.revision

      // An added check touches no result.
      const added = yield* api.steer({ sessionID: h.caller.id, expectedRevision: revision(), amendment: "audit every export", extraChecks: ["Every export is audited"] })
      expect(added).toMatchObject({ ok: true })
      expect(added.impact.invalidatedArtifacts).toEqual([])
      expect((yield* workspace.mission(h.caller.id))!.requirements.map((item) => item.text)).toContain("Every export is audited")

      // A new objective touches this session's tasks and their artifacts; the response, /why and the registry agree.
      const changed = yield* api.steer({ sessionID: h.caller.id, expectedRevision: revision(), amendment: "new goal", objective: "Ship invoicing with an audit trail" })
      expect(changed.ok).toBe(true)
      expect(changed.impact.invalidatedArtifacts.toSorted()).toEqual([csv, pdf].toSorted())
      expect(changed.impact.affectedTasks.toSorted()).toEqual(["tsk_a", "tsk_b"])
      const why = ContextIntelligence.getSessionState(h.caller.id)!.revisions.find((record) => record.revision === changed.revision)!
      expect(why.invalidatedArtifacts.toSorted()).toEqual([csv, pdf].toSorted())
      const caller = { projectID, allowCrossRun: true, allowAllReaders: true }
      expect((yield* h.artifactRegistry.get(csv, caller)).valid).toBe(false)
      expect((yield* h.artifactRegistry.get(unrelated, caller)).valid).toBe(true)
    }),
    30_000,
  )

  it.live("compaction then reconstruction restores the mission and task state, and a model switch hands over from the records", () =>
    Effect.gen(function* () {
      const h = yield* open()
      const { db } = yield* services(h)
      yield* seedRun(h, db)
      yield* prompt(h, "Ship the invoicing feature")

      const compaction = contextEvent(h, "go on")
      yield* h.hooks.trigger("session", "compaction", compaction)
      const digest = systemText(compaction)
      expect(digest).toContain("<context_reconstruction")
      expect(digest).toMatch(/<context_reconstruction[^]*Objective: .*Ship the invoicing feature/)
      expect(digest).toContain("01-0002.00 executing attempt 1 contract v1: Build the PDF view")

      // The next request after the compaction carries the reconstruction, built from the stores alone.
      ContextIntelligence.clearSessionStates()
      const after = yield* h.hooks.trigger("session", "context", contextEvent(h, "go on"))
      const restored = systemText(after)
      expect(restored).toContain("<context_reconstruction")
      expect(restored).toMatch(/<context_reconstruction[^]*Objective: .*Ship the invoicing feature/)
      expect(restored).toContain("01-0001.00 verified_completion")

      // Same model again: nothing new to hand over.
      const steady = yield* h.hooks.trigger("session", "context", contextEvent(h, "go on"))
      expect(systemText(steady)).not.toContain("<context_reconstruction")

      // Another model takes over: it gets the same state, and says why.
      const other = Model.Ref.make({ id: Model.ID.make("other"), providerID: Provider.ID.make("test") })
      const switched = yield* h.hooks.trigger("session", "context", contextEvent(h, "go on", other))
      expect(systemText(switched)).toContain("Why now: the model changed from test/parent to test/other")
      expect(systemText(switched)).toContain("01-0002.00 executing attempt 1 contract v1: Build the PDF view")
    }),
    30_000,
  )

  it.live("a pinned item survives compaction and restart until unpinned; corrections go to the record, not the file", () =>
    Effect.gen(function* () {
      const h = yield* open()
      const { workspace } = yield* services(h)
      const projectID = (yield* h.sessions.get(h.caller.id)).projectID
      yield* prompt(h, "Ship the invoicing feature")
      const runID = ContextIntelligence.defaultArtifactRunID(h.caller.id)
      const finding = yield* h.blackboard.write({ runID, projectID, authorNodeID: Orchestration.NodeID.make("01-0001.00"), kind: "finding", scope: "orchestration", key: "tax", summary: "VAT is 20%", value: "VAT is 20%" })
      const self = { projectID, sessionID: h.caller.id }
      const scope = { kind: "session" as const, sessionID: h.caller.id }

      yield* executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call", id: "pin", name: "opencode_context_pin", input: { handle: finding.handle, note: "tax rate" } } })
      const compaction = contextEvent(h, "go on")
      yield* h.hooks.trigger("session", "compaction", compaction)
      expect(systemText(compaction)).toContain(`${finding.handle} — tax rate`)
      // A restart loses every in-memory state; the pin is in the store.
      ContextIntelligence.clearSessionStates()
      expect((yield* workspace.reconstruct(scope, self)).pins.map((pin) => pin.handle)).toEqual([finding.handle])
      const checkpoint = yield* workspace.read({ scope, caller: self, file: "checkpoint.json", section: "pins" })
      expect(checkpoint.entries.map((entry) => entry.handle)).toEqual([finding.handle])

      // Correcting the finding writes a new Blackboard revision by the person; the old entry is superseded.
      const corrected = yield* workspace.correct({ sessionID: h.caller.id, handle: finding.handle, text: "VAT is 21%", caller: self })
      expect(corrected.ok).toBe(true)
      const latest = yield* h.blackboard.resolveHandle(corrected.written!, { projectID, allowAllReaders: true, allowCrossRun: true })
      expect(latest.summary).toBe("VAT is 21%")
      expect(latest.provenance?.source).toBe("user")
      expect((yield* h.blackboard.get(finding.entry.id, { projectID, allowAllReaders: true, allowCrossRun: true })).status).toBe("superseded")
      const findings = yield* workspace.read({ scope, caller: self, file: "findings.md" })
      expect(findings.content).toContain("VAT is 21%")
      expect(findings.entries.find((entry) => entry.handle === finding.handle)?.validity).toBe("superseded")
      const searched = yield* executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call", id: "s", name: "opencode_context_search", input: { query: "VAT 21%" } } })
      expect(searched.output.entries.some((entry: { file: string; text: string }) => entry.file === "findings.md" && entry.text === "VAT is 21%")).toBe(true)
      // Correcting the objective writes the next mission revision; a record of what happened is refused.
      const objective = yield* workspace.correct({ sessionID: h.caller.id, handle: "mission:objective", text: "Ship invoicing with VAT", caller: self })
      expect(objective.written).toBe(`mission:revision/${objective.mission!.revision}`)
      expect((yield* workspace.mission(h.caller.id))!.objective).toBe("Ship invoicing with VAT")
      expect((yield* workspace.correct({ sessionID: h.caller.id, handle: "evidence:evd_x", text: "passed", caller: self })).ok).toBe(false)

      yield* workspace.pin({ sessionID: SessionID.make(h.caller.id), handle: finding.handle, pinned: false, caller: self, actor: "user" })
      expect((yield* workspace.reconstruct(scope, self)).pins).toEqual([])
    }),
    30_000,
  )

  it.live("scope is enforced between sessions, agents and projects, and the inspector says what is withheld", () =>
    Effect.gen(function* () {
      const h = yield* open()
      const { workspace, db } = yield* services(h)
      const projectID = (yield* h.sessions.get(h.caller.id)).projectID
      const runID = yield* seedRun(h, db)
      const agent = (nodeID: string) =>
        Effect.gen(function* () {
          const session = yield* h.sessions.create({ parentID: h.caller.id, agent: toolIdentity.agent })
          yield* db.insert(OrchestrationNodeTable).values({ session_id: session.id, run_id: runID, parent_session_id: h.caller.id, node_id: Orchestration.NodeID.make(nodeID), template: "worker", tier: "mid", hops: 1, skill: "csv-export" }).run()
          return session.id
        })
      const a = yield* agent("01-0001.00")
      const b = yield* agent("01-0002.00")
      // An entry only agent B may read.
      yield* h.blackboard.write({ runID, projectID, authorNodeID: Orchestration.NodeID.make("01-0002.00"), kind: "finding", scope: "orchestration", key: "pdf-lib", summary: "use pdfkit", value: "use pdfkit", authorizedReaders: ["01-0002.00"] })

      const own = yield* workspace.read({ scope: { kind: "agent", sessionID: a }, caller: { projectID, sessionID: a }, file: "requirements.md", section: "Acceptance" })
      expect(own.content).toContain("Invoices export to CSV with a header row")
      expect(own.content).not.toContain("Invoices render as PDF")
      // The session that runs the agents may read theirs; a sibling may not; neither may another project.
      expect((yield* workspace.reconstruct({ kind: "agent", sessionID: a }, { projectID, sessionID: h.caller.id })).agent?.nodeID).toBe("01-0001.00")
      const sibling = yield* workspace.read({ scope: { kind: "agent", sessionID: b }, caller: { projectID, sessionID: a }, file: "mission.md" }).pipe(Effect.flip)
      expect(sibling.message).toContain("may not read the context")
      const foreign = yield* workspace.list({ kind: "session", sessionID: h.caller.id }, { projectID: "prj_other" }).pipe(Effect.flip)
      expect(foreign.message).toContain("another project")
      const notAgent = yield* workspace.list({ kind: "agent", sessionID: h.caller.id }, { projectID }).pipe(Effect.flip)
      expect(notAgent.message).toContain("not a specialist agent session")

      // The tool refuses the same way.
      const viaTool = yield* executeTool(h.tools, { sessionID: a, ...toolIdentity, call: { type: "tool-call", id: "r", name: "opencode_context_read", input: { target: b, file: "mission.md" } } })
      expect(viaTool.status).toBe("error")
      // Agent A may read its parent's shared context, but still only the Blackboard entries its own reader rules allow.
      const parentFindings = yield* executeTool(h.tools, { sessionID: a, ...toolIdentity, call: { type: "tool-call", id: "p", name: "opencode_context_read", input: { target: h.caller.id, file: "findings.md" } } })
      expect(parentFindings.status).toBe("completed")
      expect(JSON.stringify(parentFindings.output)).not.toContain("use pdfkit")
      expect((yield* workspace.search({ kind: "session", sessionID: h.caller.id }, { projectID, sessionID: a }, "pdfkit")).length).toBe(0)
      expect((yield* workspace.read({ scope: { kind: "session", sessionID: h.caller.id }, caller: { projectID, sessionID: h.caller.id }, file: "findings.md" })).content).toContain("use pdfkit")

      const inspector = yield* workspace.inspect({ kind: "agent", sessionID: a }, { projectID, sessionID: a })
      expect(inspector.unauthorized.map((item) => item.title)).toContain("orchestration/pdf-lib")
      expect(inspector.unauthorized.some((item) => item.handle === `context://${b}`)).toBe(true)
      // requirements.md was read above, so it is loaded; plan.json is still only available.
      expect(inspector.loaded.some((item) => item.title === "requirements.md")).toBe(true)
      expect(inspector.available.some((item) => item.title.startsWith("plan.json"))).toBe(true)
      expect(inspector.fetch.length).toBeGreaterThan(0)
      // Reading a file marks it loaded at its version; once its sources change, the old version shows as outdated.
      yield* executeTool(h.tools, { sessionID: a, ...toolIdentity, call: { type: "tool-call", id: "r2", name: "opencode_context_read", input: { file: "findings.md" } } })
      expect((yield* workspace.inspect({ kind: "agent", sessionID: a }, { projectID, sessionID: a })).loaded.some((item) => item.title === "findings.md")).toBe(true)
      yield* h.blackboard.write({ runID, projectID, authorNodeID: Orchestration.NodeID.make("01-0001.00"), kind: "finding", scope: "orchestration", key: "csv", summary: "header uses ISO dates", value: "header uses ISO dates" })
      const later = yield* workspace.inspect({ kind: "agent", sessionID: a }, { projectID, sessionID: a })
      expect(later.outdated.some((item) => item.title === "findings.md")).toBe(true)
      // The agent's skill identity is part of what a restart rebuilds.
      expect((yield* workspace.reconstruct({ kind: "agent", sessionID: a }, { projectID, sessionID: a })).skills.map((skill) => skill.name)).toContain("csv-export")
    }),
    30_000,
  )

  it.live("essential skill text and mandatory requirements are never cut: over the limit they stay whole and reads page instead", () =>
    Effect.gen(function* () {
      const skill = `ESSENTIAL SKILL RULES\n${"Always validate the invoice total before export. ".repeat(400)}`
      const event = { system: [] as Array<SystemPart>, messages: [Message.user("x".repeat(40_000)), Message.user("y".repeat(40_000)), Message.user("now")] }
      PromptAssembler.system(event, "skill-restore", skill)
      PromptAssembler.system(event, "mission", "<active_mission>keep every requirement</active_mission>")
      PromptAssembler.system(event, "memory", "optional memory ".repeat(2_000))
      const result = PromptAssembler.reduceContext(event, { targetTokens: 500, maxInputTokens: 6_000, keepRecentMessages: 1 })
      expect(result.evictedOptionalCount + result.maskedObservationsCount).toBeGreaterThan(0)
      expect(event.system.map((part) => part.text)).toContain(skill)
      expect(event.system.map((part) => part.text)).toContain("<active_mission>keep every requirement</active_mission>")

      const h = yield* open()
      const { workspace } = yield* services(h)
      const projectID = (yield* h.sessions.get(h.caller.id)).projectID
      const long = `Every invoice line keeps its tax code ${"and its rounding rule ".repeat(300)}`
      yield* workspace.revise({ sessionID: h.caller.id, projectID, actor: "user", amendment: "start", objective: "Ship invoicing", add: [long, ...Array.from({ length: 40 }, (_, i) => `Requirement number ${i + 1}`)] })
      const scope = { kind: "session" as const, sessionID: h.caller.id }
      const self = { projectID, sessionID: h.caller.id }
      // The reconstruction carries the long requirement whole.
      expect(ContextWorkspace.renderReconstruction(yield* workspace.reconstruct(scope, self))).toContain(long)
      // A small budget pages the file line by line; nothing is lost and no line is cut.
      const full = (yield* workspace.read({ scope, caller: self, file: "requirements.md", maxTokens: 1_000_000 })).content
      const pages: Array<string> = []
      let cursor: string | undefined
      do {
        const part = yield* workspace.read({ scope, caller: self, file: "requirements.md", maxTokens: 64, ...(cursor ? { cursor } : {}) })
        pages.push(part.content)
        cursor = part.nextCursor
        expect(part.truncated).toBe(cursor !== undefined)
      } while (cursor)
      expect(pages.length).toBeGreaterThan(2)
      expect(pages.join("\n")).toBe(full)
      expect(pages.some((part) => part.includes(long))).toBe(true)
    }),
    30_000,
  )
})
