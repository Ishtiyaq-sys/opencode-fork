import { describe, expect, test } from "bun:test"
import { mkdir, utimes } from "node:fs/promises"
import path from "node:path"
import { DateTime, Deferred, Effect, Layer, Option, Schedule, Schema, Stream } from "effect"
import { AIError, type LLMRequest } from "@opencode/ai/effect"
import { ChatCompletions } from "@opencode/ai/apis"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { SkillLoadTable, SkillPerformanceTable } from "@opencode/core/skill-pool/sql"
import { SessionEvent } from "@opencode/core/session/event"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { GoalPlugin } from "@opencode/core/plugin/goal"
import { PluginHost } from "@opencode/core/plugin/host"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { Goal } from "@opencode/schema/goal"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "../fixture/global"
import { offlineModels } from "../fixture/models"
import { tmpdir, tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { languageModel } from "../../../ai/test/lib/model"

const llmLayer = TestLLM.layer({ fallback: TestLLM.text("Working on it", "work") })
const it = testEffect(
  Layer.merge(
    llmLayer,
    AppNodeBuilder.build(LayerNode.group([Session.node, LocationServiceMap.node, Job.node, KV.node, Bus.node, Database.node]), [
      Global.node.replace(tempGlobalLayer),
      offlineModels,
      Watcher.node.replace(Watcher.configured({ enabled: false })),
      LayerNodePlatform.aiClient.replace(llmLayer),
      SessionRunnerModel.node.replace(
        Layer.succeed(SessionRunnerModel.Service, {
          select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
          resolve: () =>
            Effect.succeed(
              SessionRunnerModel.resolved(
                languageModel({
                  id: "goal",
                  provider: "test",
                  api: ChatCompletions.with({ baseURL: "https://api.openai.com/v1", metadataKey: "openai" }),
                }),
                {
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  cost: [],
                  limit: { context: 200_000, output: 32_000 },
                },
              ),
            ),
        }),
      ),
    ]),
  ),
)

const model = Model.Ref.make({ id: Model.ID.make("goal"), providerID: Provider.ID.make("test") })

describe("goal plugin", () => {
  it.live("keeps working in one execution until the reviewer finds the goal met", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const verdicts = reviewer(
        '{"verdict":"continue","reason":"The parser test still fails.","next_step":"Fix the date parser."}',
        '```json\n{"verdict":"done","reason":"All 12 tests pass."}\n```',
      )
      yield* serve(verdicts.respond)

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "  Make the test suite pass  " })
      yield* sessions.wait(session.id)

      expect(verdicts.asked()).toBe(2)
      expect(yield* goal(session.id)).toMatchObject({
        objective: "Make the test suite pass",
        status: "complete",
        reason: "All 12 tests pass.",
        rounds: 1,
      })
      const messages = yield* sessions.messages({ sessionID: session.id, order: "asc" })
      // The kickoff is a notice, so timelines show the objective rather than the whole template.
      expect(messages.filter((message) => message.type === "user")).toEqual([])
      const notices = messages.filter((message) => message.type === "synthetic")
      expect(notices).toMatchObject([
        { metadata: { source: "goal", goalID: expect.any(String) } },
        { metadata: { source: "goal", goalID: expect.any(String) } },
      ])
      // Only the kickoff has a description, so timelines show it and hide the continuation.
      expect(notices.map((message) => message.type === "synthetic" && message.description)).toEqual([
        "Goal: Make the test suite pass",
        undefined,
      ])
      expect(notices[0]?.type === "synthetic" && notices[0].text).toContain(
        "<untrusted_objective>\nMake the test suite pass\n</untrusted_objective>",
      )
      expect(notices[1]?.type === "synthetic" && notices[1].text).toContain(
        "The parser test still fails.\nNext step: Fix the date parser.",
      )
      // Continuations run inside the same execution, so the Session went idle once.
      expect(messages.filter((message) => message.type === "idle")).toMatchObject([{ outcome: "succeeded" }])
    }),
  )

  for (const scenario of [
    {
      // The first round with this reason made progress; the three repeats after it did not.
      name: "the reviewer keeps giving the same reason, even with tool calls",
      tools: true,
      reasons: Array<string>(4).fill("The flaky test still fails."),
    },
    {
      name: "rounds keep passing without tool calls",
      tools: false,
      reasons: ["Two tests fail.", "One test fails.", "The lint step fails."],
    },
  ])
    it.live(`pauses when ${scenario.name}`, () =>
      Effect.gen(function* () {
        const session = yield* project()
        const sessions = yield* Session.Service
        const verdicts = reviewer(
          ...scenario.reasons.map((reason) => JSON.stringify({ verdict: "continue", reason })),
          '{"verdict":"done","reason":"Unreachable."}',
        )
        yield* serve(scenario.tools ? withTools(verdicts) : verdicts.respond)

        yield* sessions.command({ sessionID: session.id, command: "goal", text: "Fix the flaky test" })
        yield* sessions.wait(session.id)

        // The third stalled round in a row pauses instead of sending another continuation.
        expect(verdicts.asked()).toBe(scenario.reasons.length)
        expect(yield* goal(session.id)).toMatchObject({
          status: "paused",
          reason: `Not making progress: ${scenario.reasons.at(-1)}`,
          rounds: scenario.reasons.length - 1,
        })
      }),
    )

  it.live("keeps going while each round calls tools and finds a new reason", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const verdicts = reviewer(
        '{"verdict":"continue","reason":"Two tests fail."}',
        '{"verdict":"continue","reason":"One test fails."}',
        '{"verdict":"continue","reason":"The lint step fails."}',
        '{"verdict":"done","reason":"Everything passes."}',
      )
      yield* serve(withTools(verdicts))

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Make CI green" })
      yield* sessions.wait(session.id)

      expect(verdicts.asked()).toBe(4)
      expect(yield* goal(session.id)).toMatchObject({ status: "complete", rounds: 3, stalls: 0 })
    }),
  )

  it.live("pauses when the reviewer gives no usable verdict twice", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const verdicts = reviewer("Looks good to me.", "I think so.")
      yield* serve(verdicts.respond)

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Ship it" })
      yield* sessions.wait(session.id)

      expect(verdicts.asked()).toBe(2)
      expect(yield* goal(session.id)).toMatchObject({
        status: "paused",
        reason: "The goal reviewer gave no usable verdict",
      })
    }),
  )

  it.live("waits for a background subagent instead of judging", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const jobs = yield* Job.Service
      const child = yield* sessions.create({ parentID: session.id, title: "Explore", agent: Agent.ID.make("build") })
      const done = yield* Deferred.make<string>()
      yield* jobs.start({
        id: child.id,
        type: "subagent",
        recovery: {
          kind: "subagent",
          parentSessionID: session.id,
          childSessionID: child.id,
          agent: "explore",
          description: "Explore",
        },
        run: Deferred.await(done),
      })
      yield* jobs.background(child.id)
      const verdicts = reviewer('{"verdict":"done","reason":"The report is written."}')
      yield* serve(verdicts.respond)

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Write the report" })
      yield* sessions.wait(session.id)
      expect(verdicts.asked()).toBe(0)
      expect(yield* goal(session.id)).toMatchObject({ status: "active", rounds: 0 })

      // The subagent's notice wakes the Session, and the reviewer runs once nothing is outstanding.
      yield* Deferred.succeed(done, "Found everything")
      yield* jobs.wait({ id: child.id })
      yield* sessions.synthetic({ sessionID: session.id, text: "Subagent finished" })
      yield* sessions.wait(session.id)
      expect(verdicts.asked()).toBe(1)
      expect(yield* goal(session.id)).toMatchObject({ status: "complete" })
    }),
  )

  it.live("does not wait on work a descendant owns, since only the descendant is woken", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const jobs = yield* Job.Service
      const child = yield* sessions.create({ parentID: session.id, title: "Explore", agent: Agent.ID.make("build") })
      const grandchild = yield* sessions.create({ parentID: child.id, title: "Dig", agent: Agent.ID.make("build") })
      yield* jobs.start({
        id: grandchild.id,
        type: "subagent",
        recovery: {
          kind: "subagent",
          parentSessionID: child.id,
          childSessionID: grandchild.id,
          agent: "explore",
          description: "Dig",
        },
        run: Effect.never,
      })
      yield* jobs.background(grandchild.id)
      yield* jobs.start({
        id: "child-shell",
        type: "shell",
        recovery: { kind: "shell", sessionID: child.id, shellID: "child-shell", command: "bun run build" },
        run: Effect.never,
      })
      yield* jobs.background("child-shell")
      const prompts: string[] = []
      const verdicts = reviewer(
        '{"verdict":"wait","reason":"bun run build is still running."}',
        '{"verdict":"done","reason":"The report is written."}',
      )
      yield* serve((request) => {
        if (isReview(request)) prompts.push(JSON.stringify(request.messages.at(-1)))
        return verdicts.respond(request)
      })

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Write the report" })
      yield* sessions.wait(session.id)

      // The grandchild reports to the child, so the reviewer runs. With none of the Session's own shells running,
      // "wait" is not offered and counts as an unusable answer.
      expect(verdicts.asked()).toBe(2)
      expect(prompts[0]).toContain("No background shells are running.")
      expect(yield* goal(session.id)).toMatchObject({ status: "complete", reason: "The report is written." })
    }),
  )

  it.live("drops the reviewer's verdict when the goal is paused while it runs", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const judging = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* serve((request) =>
        isReview(request)
          ? Stream.fromEffect(Deferred.succeed(judging, undefined).pipe(Effect.andThen(Deferred.await(release)))).pipe(
              Stream.flatMap(() =>
                Stream.fromIterable(TestLLM.text('{"verdict":"continue","reason":"More to do."}', "review")),
              ),
            )
          : TestLLM.text("Working on it", "work"),
      )

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Rename the module" })
      yield* Deferred.await(judging)
      yield* sessions.command({ sessionID: session.id, command: "goal", text: "pause" })
      yield* Deferred.succeed(release, undefined)
      yield* sessions.wait(session.id)

      expect(yield* goal(session.id)).toMatchObject({ status: "paused", reason: "Paused by the user", rounds: 0 })
      expect(
        (yield* sessions.messages({ sessionID: session.id, order: "asc" })).flatMap((message) =>
          message.type === "synthetic" ? [message.description] : [],
        ),
      ).toEqual(["Goal: Rename the module"])
    }),
  )

  it.live("a finished goal is checked in a session of its own, and what that finds is repaired before it counts as done", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const done = '{"verdict":"done","reason":"The page is there."}'
      const verdicts = reviewer(done, done)
      yield* serve(withTools(verdicts, ['{"pass":true,"criteria":[{"need":"a title","met":false,"proof":"index.html has no title"}],"findings":[]}', PROVEN]))
      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Make a page with a title" })
      yield* sessions.wait(session.id)
      expect(verdicts.asked()).toBe(2)
      expect(yield* goal(session.id)).toMatchObject({ status: "complete", rounds: 1, reason: "Independently verified: a title: index.html has a title" })
      const messages = yield* sessions.messages({ sessionID: session.id, order: "asc" })
      expect(messages.some((message) => message.type === "synthetic" && message.text.includes("The independent verifier found: a title: index.html has no title"))).toBe(true)
      expect(messages.some((message) => message.type === "synthetic" && message.text.includes("background-result"))).toBe(false)
    }),
  )

  it.live("what the verifier proves is the record of the skill the work was done with", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const db = (yield* Database.Service).db
      const seen: Array<string> = []
      const respond = withTools(reviewer('{"verdict":"done","reason":"The page is there."}'), [PROVEN])
      yield* serve((request) => {
        seen.push(JSON.stringify(request.messages))
        return respond(request)
      })
      yield* db.insert(SkillLoadTable).values({ id: "load_1", session_id: session.id, name: "opencode", hash: "h1", loaded_at: Date.now() }).run()
      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Make a page with a title" })
      yield* sessions.wait(session.id)
      const rows = yield* db.select().from(SkillPerformanceTable).all()
      expect(rows).toMatchObject([{ skill_id: "opencode", skill_version: "h1", status: "verified", passed: true, entry: "direct", retries: 0, session_id: session.id }])
      expect(seen.some((text) => text.includes("The work follows these skills: opencode ("))).toBe(true)
    }),
  )

  it.live("a goal no verifier could check is paused, not called done", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      yield* serve(withTools(reviewer('{"verdict":"done","reason":"Done."}'), ["no idea", "still none"]))
      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Make a page" })
      yield* sessions.wait(session.id)
      expect((yield* goal(session.id))?.status).toBe("paused")
      expect((yield* goal(session.id))?.reason).toContain("no independent verifier could check it")
    }),
  )

  it.live("a file made by a command outside the project is verified without a /goal", () =>
    Effect.gen(function* () {
      const session = yield* project({ experimental: { executive_kernel: true, auto_verify: true } })
      const sessions = yield* Session.Service
      const file = path.join((yield* tmpdirScoped()).path, "clip.txt")
      const seen: Array<string> = []
      const proofs = withTools(reviewer('{"verdict":"done","reason":"The clip is there."}'))
      yield* serve((request) => {
        const said = JSON.stringify(request.messages)
        if (said.includes("strict verifier")) seen.push(said)
        if (said.includes("strict verifier") || isReview(request)) return proofs(request)
        return said.includes("call-made") ? TestLLM.text(`Ready: ${file}`, "work") : TestLLM.toolCall("call-made", "shell", { command: `echo moving > ${file}` })
      })
      yield* sessions.prompt({ sessionID: session.id, text: "create a web page and a short video for my cafe" })
      yield* sessions.wait(session.id)
      expect(seen[0]).toContain(`Files the agent changed or made: ${file}`)
    }),
  )

  it.live("the verifier is given every request of the person and the files that changed", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      yield* sessions.prompt({ sessionID: session.id, text: "The page must be in French" })
      yield* serve(withTools(reviewer('{"verdict":"done","reason":"Done."}')))
      yield* sessions.wait(session.id)
      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Make a page" })
      yield* sessions.wait(session.id)
      const llm = yield* TestLLM.Test
      const asked = (yield* llm.requests()).map((request) => JSON.stringify(request.messages)).find((text) => text.includes("strict verifier"))
      expect(asked).toContain("The page must be in French")
      expect(asked).toContain("Make a page")
    }),
  )

  it.live("reminds the model of the goal after a compaction until a continuation restates it", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const llm = yield* TestLLM.Test
      const summarize = (request: LLMRequest) => JSON.stringify(request.messages.at(-1)).includes("summar")
      yield* serve((request) =>
        summarize(request) ? TestLLM.text("## Objective\n- Make CI green", "summary") : TestLLM.text("On it.", "work"),
      )
      yield* sessions.prompt({ sessionID: session.id, text: "Look at the failing CI job" })
      yield* sessions.wait(session.id)
      yield* setGoal(session.id, {
        id: "goal-compacted",
        objective: "Make CI green",
        status: "active",
        rounds: 2,
        maxRounds: 50,
        boot: "an-earlier-process",
        updatedAt: 0,
      })

      yield* sessions.compact({ sessionID: session.id })
      yield* sessions.wait(session.id)

      const before = (yield* llm.requests()).length
      yield* sessions.prompt({ sessionID: session.id, text: "Carry on" })
      yield* sessions.wait(session.id)
      const next = (yield* llm.requests()).slice(before).find((request) => !summarize(request) && !isReview(request))
      const at = (text: string) => next?.messages.findIndex((message) => JSON.stringify(message).includes(text)) ?? -1
      // The reminder goes before the user's prompt and is not saved to the Session.
      expect(at("A goal is active for this session. Keep working toward it.")).toBeGreaterThanOrEqual(0)
      expect(at("Carry on")).toBeGreaterThan(at("A goal is active for this session. Keep working toward it."))
      expect(
        (yield* sessions.messages({ sessionID: session.id, order: "asc" })).some(
          (message) => message.type === "synthetic" && message.text.includes("Keep working toward it."),
        ),
      ).toBe(false)
    }),
  )

  it.live("keeps the reminder in place after a compaction so each step extends the request before it", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const llm = yield* TestLLM.Test
      const summarize = (request: LLMRequest) => JSON.stringify(request.messages.at(-1)).includes("summar")
      const calls = { remaining: 0 }
      yield* serve((request) => {
        if (summarize(request)) return TestLLM.text("## Objective\n- Make CI green", "summary")
        if (isReview(request)) return TestLLM.text('{"verdict":"paused","reason":"Stop here."}', "review")
        if (calls.remaining === 0) return TestLLM.text("On it.", "work")
        calls.remaining--
        return TestLLM.toolCall(`call-${calls.remaining}`, "missing_tool", {})
      })
      yield* sessions.prompt({ sessionID: session.id, text: "Look at the failing CI job" })
      yield* sessions.wait(session.id)
      yield* setGoal(session.id, {
        id: "goal-compacted",
        objective: "Make CI green",
        status: "active",
        rounds: 2,
        maxRounds: 50,
        boot: "an-earlier-process",
        updatedAt: 0,
      })
      yield* sessions.compact({ sessionID: session.id })
      yield* sessions.wait(session.id)

      const before = (yield* llm.requests()).length
      calls.remaining = 3
      yield* sessions.prompt({ sessionID: session.id, text: "Carry on" })
      yield* sessions.wait(session.id)
      const steps = (yield* llm.requests())
        .slice(before)
        .filter((request) => !summarize(request) && !isReview(request))
        .map((request) => request.messages.map((message) => JSON.stringify([message.role, message.content])))

      expect(steps).toHaveLength(4)
      // The provider caches each request up to its last message, which the next step can only reuse as its prefix.
      steps
        .slice(1)
        .forEach((messages, index) => expect(messages.slice(0, steps[index]!.length)).toEqual(steps[index]!))
      steps.forEach((messages) =>
        expect(messages.filter((message) => message.includes("Keep working toward it."))).toHaveLength(1),
      )
    }),
  )

  it.live("compacts and asks again when the reviewer's request is too large", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const reviews = { count: 0 }
      yield* serve((request) => {
        if (JSON.stringify(request.messages.at(-1)).includes("summar"))
          return TestLLM.text("## Objective\n- Make CI green", "summary")
        if (!isReview(request)) return TestLLM.text("Working on it", "work")
        reviews.count++
        return reviews.count === 1 ? overflow() : TestLLM.text('{"verdict":"done","reason":"CI is green."}', "review")
      })

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Make CI green" })
      yield* sessions.wait(session.id)

      expect(reviews.count).toBe(2)
      expect(yield* goal(session.id)).toMatchObject({ status: "complete", reason: "CI is green." })
      expect(
        (yield* sessions.messages({ sessionID: session.id, order: "asc" })).filter(
          (message) => message.type === "compaction",
        ),
      ).toMatchObject([{ status: "completed" }])
    }),
  )

  it.live("pauses when the reviewer's request is too large even after compacting", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      yield* serve((request) => {
        if (JSON.stringify(request.messages.at(-1)).includes("summar"))
          return TestLLM.text("## Objective\n- Make CI green", "summary")
        return isReview(request) ? overflow() : TestLLM.text("Working on it", "work")
      })

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Make CI green" })
      yield* sessions.wait(session.id)

      expect(yield* goal(session.id)).toMatchObject({
        status: "paused",
        reason: "The goal reviewer's request is too large for the model",
      })
    }),
  )

  it.live("pauses an active goal when the user stops the session", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const llm = yield* TestLLM.Test
      const gate = yield* llm.gate()

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Refactor the store" })
      yield* gate.started
      yield* sessions.interrupt(session.id)
      yield* sessions.wait(session.id)

      expect(yield* eventually(goal(session.id), (state) => state?.status === "paused")).toMatchObject({
        reason: "Stopped by the user",
      })
    }),
  )

  it.live("pauses a goal set by an earlier server process instead of continuing it", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const verdicts = reviewer('{"verdict":"continue","reason":"Not yet."}')
      yield* serve(verdicts.respond)
      yield* setGoal(session.id, {
        id: "goal-earlier",
        objective: "Migrate the database",
        status: "active",
        rounds: 3,
        maxRounds: 20,
        boot: "an-earlier-process",
        updatedAt: 0,
      })

      yield* sessions.prompt({ sessionID: session.id, text: "Server came back" })
      yield* sessions.wait(session.id)

      expect(verdicts.asked()).toBe(0)
      expect(yield* goal(session.id)).toMatchObject({
        status: "paused",
        reason: "The server restarted while the goal was active",
      })
    }),
  )

  it.live("does not give a child session its parent's goal", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const llm = yield* TestLLM.Test
      const verdicts = reviewer('{"verdict":"blocked","reason":"Waiting on the user."}')
      yield* serve(verdicts.respond)
      const gate = yield* llm.gate()
      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Tidy the docs" })
      yield* gate.started
      // Created while the parent's goal is active.
      const child = yield* sessions.create({ parentID: session.id, title: "Helper", agent: Agent.ID.make("build") })
      yield* gate.release
      yield* sessions.wait(session.id)
      expect(verdicts.asked()).toBe(1)

      expect(yield* goal(child.id)).toBeUndefined()
      yield* sessions.prompt({ sessionID: child.id, text: "Help out" })
      yield* sessions.wait(child.id)

      expect(verdicts.asked()).toBe(1)
    }),
  )

  it.live("X8: a goal and its rounds move to the part that continues the session", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      // One drain loads the location's plugins, so the goal plugin is listening before the link is published.
      yield* sessions.prompt({ sessionID: session.id, text: "hello" })
      yield* sessions.wait(session.id)
      yield* setGoal(session.id, {
        id: "goal-carried",
        objective: "Finish the migration",
        status: "paused",
        reason: "waiting",
        rounds: 4,
        maxRounds: 20,
        boot: "this-process",
        updatedAt: 1,
      })
      const next = yield* sessions.create({ location: session.location, title: "Goal session (part 2)", agent: Agent.ID.make("build"), model })
      const bus = yield* Bus.Service
      yield* bus.publish(SessionEvent.Continued, { sessionID: next.id, from: session.id })
      const moved = yield* eventually(goal(next.id), (value) => value !== undefined)
      expect(moved).toMatchObject({ id: "goal-carried", objective: "Finish the migration", rounds: 4, status: "paused" })
      expect(yield* goal(session.id)).toBeUndefined()
    }),
  )

  it.live("pauses, resumes and clears a goal through its subcommands", () =>
    Effect.gen(function* () {
      const session = yield* project()
      const sessions = yield* Session.Service
      const verdicts = reviewer(
        '{"verdict":"paused","reason":"The user asked to stop for now."}',
        '{"verdict":"done","reason":"The changelog lists every PR."}',
      )
      yield* serve(verdicts.respond)

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Update the changelog" })
      yield* sessions.wait(session.id)
      expect(yield* goal(session.id)).toMatchObject({ status: "paused", reason: "The user asked to stop for now." })
      const paused = yield* sessions
        .command({ sessionID: session.id, command: "goal", text: "pause" })
        .pipe(Effect.exit)
      expect(paused._tag).toBe("Failure")

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "Resume" })
      expect(yield* goal(session.id)).toMatchObject({ status: "active", rounds: 1 })
      yield* sessions.wait(session.id)
      expect(yield* goal(session.id)).toMatchObject({ status: "complete", rounds: 1 })
      const resumed = (yield* sessions.messages({ sessionID: session.id, order: "asc" })).filter(
        (message) => message.type === "synthetic",
      )
      expect(resumed.map((message) => message.type === "synthetic" && message.description)).toEqual([
        "Goal: Update the changelog",
        undefined,
      ])

      yield* sessions.command({ sessionID: session.id, command: "goal", text: "clear" })
      expect(yield* goal(session.id)).toBeUndefined()
    }),
  )
})

const PROVEN = '{"pass":true,"criteria":[{"need":"a title","met":true,"proof":"index.html has a title"}],"findings":[]}'
const REVIEW_MARKER = "You are now the reviewer for the session's goal"

// Answers reviewer requests from a script and every other request as ordinary assistant work.
function reviewer(...replies: ReadonlyArray<string>) {
  const queue = [...replies]
  const asked = { count: 0 }
  return {
    asked: () => asked.count,
    respond: (request: LLMRequest) => {
      if (!isReview(request)) return TestLLM.text("Working on it", "work")
      asked.count++
      return TestLLM.text(queue.shift() ?? '{"verdict":"done","reason":"Out of script."}', `review-${asked.count}`)
    },
  }
}

// Each round starts with a tool call and ends with text once the tool result is in.
function withTools(verdicts: ReturnType<typeof reviewer>, proofs: string[] = []) {
  return (request: LLMRequest) => {
    const said = JSON.stringify(request.messages)
    if (said.includes("You are the independent, strict verifier")) {
      // A verifier looks before it answers.
      return JSON.stringify(request.messages.at(-1)).includes("strict verifier")
        ? TestLLM.toolCall(`look-${said.length}`, "missing_tool", {})
        : TestLLM.text(proofs.shift() ?? PROVEN, "verify")
    }
    if (isReview(request)) return verdicts.respond(request)
    const last = JSON.stringify(request.messages.at(-1))
    return last.includes("tool") && !last.includes("untrusted_objective")
      ? TestLLM.text("Checked.", "work")
      : TestLLM.toolCall(`call-${verdicts.asked()}`, "missing_tool", {})
  }
}

function overflow() {
  return TestLLM.failAfter(new AIError({ reason: new AIError.ContextOverflow({ message: "Too long" }) }))
}

function isReview(request: LLMRequest) {
  return JSON.stringify(request.messages.at(-1)).includes(REVIEW_MARKER)
}

function serve(respond: (request: LLMRequest) => TestLLM.Response) {
  return TestLLM.Test.use((llm) => llm.serve(respond))
}

// The goal plugin's own storage, as the plugin host hands it to the plugin.
const goals = KV.Service.use((kv) => Effect.succeed(PluginHost.storage(kv, GoalPlugin.Plugin.id)))
const decodeGoal = Schema.decodeUnknownOption(Goal.State)

function goal(sessionID: Session.ID) {
  return goals.pipe(
    Effect.flatMap((storage) => storage.get(`session:${sessionID}`)),
    Effect.map((value) => Option.getOrUndefined(decodeGoal(value))),
  )
}

function setGoal(sessionID: Session.ID, state: Goal.State) {
  return goals.pipe(Effect.flatMap((storage) => storage.set(`session:${sessionID}`, state)))
}

// The interrupt watcher reacts to the bus stream, after the interrupted execution has settled.
function eventually<A, R>(effect: Effect.Effect<A, unknown, R>, done: (value: A) => boolean) {
  return effect.pipe(
    Effect.repeat({ until: done, schedule: Schedule.spaced("10 millis") }),
    Effect.timeout("10 seconds"),
    Effect.orDie,
  )
}

function project(config?: object) {
  return Effect.gen(function* () {
    const tmp = yield* tmpdirScoped()
    if (config) yield* Effect.promise(() => Bun.write(path.join(tmp.path, "opencode.json"), JSON.stringify(config)))
    const sessions = yield* Session.Service
    return yield* sessions.create({
      location: { directory: AbsolutePath.make(tmp.path) },
      title: "Goal session",
      agent: Agent.ID.make("build"),
      model,
    })
  })
}

test("changed files are read from direct calls and from inside scripts, and a failed edit changed nothing", () => {
  const part = (name: string, state: object) => ({ type: "tool", name, state: { status: "completed", input: {}, content: [], ...state } })
  const messages = [{ type: "assistant", content: [part("edit", { input: { path: "a.ts" } }), part("write", { status: "error", input: { path: "no.ts" } }), part("execute", { metadata: { toolCalls: [{ tool: "write", status: "completed", input: { path: "b.ts" } }, { tool: "read", status: "completed", input: { path: "c.ts" } }] } })] }]
  expect(GoalPlugin.changedFiles(messages as never)).toEqual(["a.ts", "b.ts"])
  const scripted = [
    { type: "assistant", content: [{ type: "tool", name: "execute", state: { status: "completed", input: { code: "Bun.write()" } } }], snapshot: { files: ["data/result.json"] } },
    { type: "assistant", content: [{ type: "tool", name: "write", state: { status: "completed", input: { path: "/work/data/result.json" } } }] },
  ]
  expect(GoalPlugin.changedFiles(scripted as never)).toEqual(["data/result.json"])
})

test("a file a command made outside the project is found; one that was there before, or that nobody named, is not", async () => {
  await using tmp = await tmpdir()
  const outside = path.join(tmp.path, "short video")
  await mkdir(outside)
  await Promise.all(["old.txt", "beauty.mp4", "unnamed.txt", "page.html", "with space.md"].map((file) => Bun.write(path.join(outside, file), "x")))
  await utimes(path.join(outside, "old.txt"), new Date(1_000), new Date(1_000))
  const since = { created: DateTime.makeUnsafe(Date.now() - 60_000) }
  const shell = { tool: "shell", status: "completed", input: { command: `cd "${outside}" && cat old.txt && ffmpeg -i https://example.com/a.mp4 beauty.mp4` } }
  const messages = [
    { type: "user", text: "make a video", time: since },
    { type: "assistant", time: since, content: [{ type: "tool", name: "execute", state: { status: "completed", input: {}, metadata: { toolCalls: [shell] } } }, { type: "text", text: "Ready: `page.html`." }] },
  ]
  expect((await GoalPlugin.madeFiles(messages as never, "/nowhere")).toSorted()).toEqual([path.join(outside, "beauty.mp4"), path.join(outside, "page.html")])
  expect(await GoalPlugin.madeFiles([messages[0]] as never, outside)).toEqual([])
})

test("work on the desktop is found for the verifier; looking, and opening with its own proof, is not", () => {
  const call = (name: string, input: object, status = "completed") => ({ type: "tool", name, state: { status, input, content: [] } })
  const messages = [{ type: "assistant", content: [call("laptop_input", { action: "click", x: 1, y: 1 }), call("laptop_desktop", { action: "snapshot" }), call("laptop_desktop", { action: "text" }), call("laptop_system", { action: "windows" }), call("laptop_open", { target: "/a" }), call("laptop_system", { action: "launch" }, "error")] }]
  expect(GoalPlugin.desktopActs(messages as never)).toEqual(["laptop_input click", "laptop_desktop text"])
})

test("the verifier is told of workers only by the harness's record of a run", () => {
  const run = (name: string, status: string, metadata: object) => ({ type: "tool", name, state: { status, input: {}, content: [], metadata } })
  const messages = [{ type: "assistant", content: [run("orchestration_run", "completed", { workers: "3 workers" }), run("orchestration_run", "completed", {}), run("orchestration_run", "error", { workers: "9 workers" }), run("shell", "completed", { workers: "9 workers" })] }]
  expect(GoalPlugin.delegated(messages as never)).toEqual(["orchestration run: 3 workers"])
})
