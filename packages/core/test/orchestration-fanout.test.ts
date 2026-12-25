import fs from "fs/promises"
import { tmpdirScoped } from "./fixture/tmpdir"
import { describe, expect, test } from "bun:test"
import path from "path"
import type { LLMRequest } from "@opencode/ai/effect"
import { AIError } from "@opencode/ai/effect"
import { TestLLM } from "@opencode/ai/testing"
import { OrchestrationFanout } from "@opencode/core/orchestration/fanout"
import { OrchestrationRun } from "@opencode/core/orchestration/run"
import { Skill } from "@opencode/core/skill"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionEvent } from "@opencode/core/session/event"
import { AbsolutePath } from "@opencode/core/schema"
import { Effect, Layer } from "effect"
import { git, initRepo } from "./fixture/git"

/** Reads git output; the shared fixture discards it. */
const gitOut = (cwd: string, ...args: string[]) => Effect.promise(() => Bun.$`git ${args}`.cwd(cwd).quiet().text())
import { testEffect } from "./lib/effect"
import { nodeSessions, orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"
import { toolIdentity } from "./lib/tool"
import { OrchestrationPlugin } from "@opencode/core/orchestration/plugin"

// Real git and shell processes drive these tests, so they run on the live clock.
const it = testEffect(Layer.empty)

const done = (id: string, summary: string) => TestLLM.toolCall(id, "orchestration_done", { summary })
const verdict = (id: string) => TestLLM.toolCall(id, "orchestration_verdict", { pass: true, findings: [] })
const sh = (id: string, command: string) => TestLLM.toolCall(id, "shell", { command })

/** Worker requests route by the task marker in their contract; leads and verifiers by agent. */
const route = (request: LLMRequest) => {
  const id = String(request.model.id)
  if (id !== "orchestration-worker") return id
  // The contract's Goal names the task; role memory and CONTRACT.md may mention the sibling's marker too.
  const text = JSON.stringify(request.messages)
  const goal = /## Goal\\n([^\\]*)/.exec(text)?.[1] ?? text
  const marker = ["TASK-A", "TASK-B", "TASK-C"].find((item) => goal.includes(item))
  return marker ? `${id}#${marker}` : id
}

const fanoutCall = (tasks: ReadonlyArray<Record<string, unknown>>, gate?: string) =>
  TestLLM.toolCall("l-fan", "orchestration_fanout", { tasks, ...(gate ? { gate } : {}) })

const setup = (script: Parameters<typeof scriptedLLM>[0], directory = ROUTING_FIXTURE_DIR) =>
  Effect.gen(function* () {
    const scripted = yield* scriptedLLM(script, { route, passExtraVerifiers: true })
    const h = yield* orchestrationLayer(directory, { llm: scripted.llmContext })
    const repo = h.workdir.path
    yield* Effect.promise(async () => {
      await initRepo(repo)
      await Bun.write(path.join(repo, "src", "keep.ts"), "export const keep = true\n")
      await git(repo, "add", ".")
      await git(repo, "commit", "-q", "-m", "base")
    })
    return { scripted, h, repo }
  })

const run = (h: Effect.Success<ReturnType<typeof setup>>["h"]) =>
  h.callRun("fanout", { unverifiable: "test fixture", mission: "Renovate building plumbing", target: "47-0000", writeScope: ["src/*"] })

const output = (scripted: Effect.Success<ReturnType<typeof setup>>["scripted"]) =>
  Effect.gen(function* () {
    const lead = (yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-lead")
    return JSON.stringify(lead.at(-1)!.messages)
  })

const exists = (file: string) => Effect.promise(() => Bun.file(file).exists())

describe("Phase 4: parallel worktree fan-out", () => {
  it.live("independent tasks run in parallel worktrees and their changes merge once the gate passes", () =>
    Effect.gen(function* () {
      const { scripted, h, repo } = yield* setup({
        "orchestration-lead": [
          fanoutCall(
            [
              { id: "a", nodeID: "47-2152.00", task: "TASK-A write a", writeScope: ["src/a.ts"] },
              { id: "b", nodeID: "47-2152.00", task: "TASK-B write b", writeScope: ["src/b.ts"] },
            ],
            "test -f src/a.ts && test -f src/b.ts",
          ),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [sh("wa", "printf 'export const a = 1\\n' > src/a.ts"), done("da", "a written")],
        "orchestration-worker#TASK-B": [sh("wb", "printf 'export const b = 2\\n' > src/b.ts"), done("db", "b written")],
        "orchestration-verifier": [verdict("v1"), verdict("v2"), verdict("v3")],
      })
      const res = yield* run(h)
      expect(res.output.outcome).toBe("passed")
      expect(yield* output(scripted)).toContain("Merged onto")
      expect(yield* exists(path.join(repo, "src", "a.ts"))).toBe(true)
      expect(yield* exists(path.join(repo, "src", "b.ts"))).toBe(true)

      // Both workers start before either verifier: the tasks ran concurrently.
      const order = (yield* scripted.llm.requests()).map((request) => route(request))
      const firstVerifier = order.indexOf("orchestration-verifier")
      expect(order.indexOf("orchestration-worker#TASK-A")).toBeLessThan(firstVerifier)
      expect(order.indexOf("orchestration-worker#TASK-B")).toBeLessThan(firstVerifier)

      // Shadow state (`H2.2.3`): the manifest lives on its own ref; the working branch carries no state files.
      const state = yield* gitOut(repo, "ls-tree", "-r", "--name-only", OrchestrationRun.STATE_REF)
      expect(state).toMatch(/runs\/orn_.*\.json/)
      // The feature's own context is archived with it when it merges (git history is the long-term memory).
      expect(state).toMatch(/features\/orn_[^/]+\/lessons\.json/)
      const status = yield* gitOut(repo, "status", "--porcelain")
      expect(status).not.toContain("orchestration")
      expect(status).toContain("src/a.ts")
      const worktrees = yield* gitOut(repo, "worktree", "list")
      expect(worktrees.trim().split("\n").length).toBe(1)
    }),
  )

  it.live("with isolate_workers a delegated worker runs in a worktree and merges back only after it passes", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM(
        {
          "orchestration-lead": [
            TestLLM.toolCall("l-del", "orchestration_delegate", {
              nodeID: "47-2152.00",
              task: "TASK-A write a",
              writeScope: ["src/*"],
            }),
            done("l-done", "delegated"),
          ],
          "orchestration-worker#TASK-A": [sh("wa", "printf 'export const a = 1\\n' > src/a.ts"), done("da", "a written")],
          "orchestration-verifier": [verdict("v1"), verdict("v2")],
        },
        { route, passExtraVerifiers: true },
      )
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
        llm: scripted.llmContext,
        settings: { isolate_workers: true },
      })
      const repo = h.workdir.path
      yield* Effect.promise(async () => {
        await initRepo(repo)
        await Bun.write(path.join(repo, "src", "keep.ts"), "export const keep = true\n")
        await git(repo, "add", ".")
        await git(repo, "commit", "-q", "-m", "base")
      })
      const res = yield* run(h)
      expect(res.output.outcome).toBe("passed")
      expect(yield* exists(path.join(repo, "src", "a.ts"))).toBe(true)
      // The worktree is gone and the run's state went to the shadow ref, which only a fan-out writes.
      expect((yield* gitOut(repo, "worktree", "list")).trim().split("\n").length).toBe(1)
      expect(yield* gitOut(repo, "ls-tree", "-r", "--name-only", OrchestrationRun.STATE_REF)).toMatch(/runs\/orn_/)
    }),
  )

  // `**` is a medium-risk scope; the lead holds the same scope so the delegation is allowed.
  const BROAD = ["src/**"]
  const delegated = (scope: string[], flags: Record<string, boolean>) =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM(
        {
          "orchestration-lead": [
            TestLLM.toolCall("l-del", "orchestration_delegate", { nodeID: "47-2152.00", task: "TASK-A write a", writeScope: scope }),
            done("l-done", "delegated"),
          ],
          "orchestration-worker#TASK-A": [sh("wa", "printf 'export const a = 1\\n' > src/a.ts"), done("da", "a written")],
          "orchestration-verifier": [verdict("v1"), verdict("v2")],
        },
        { route, passExtraVerifiers: true },
      )
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags })
      const repo = h.workdir.path
      yield* Effect.promise(async () => {
        await initRepo(repo)
        await Bun.write(path.join(repo, "src", "keep.ts"), "export const keep = true\n")
        await git(repo, "add", ".")
        await git(repo, "commit", "-q", "-m", "base")
      })
      const res = yield* h.callRun("fanout", { unverifiable: "test fixture", mission: "Renovate building plumbing", target: "47-0000", writeScope: scope })
      expect(res.output.outcome).toBe("passed")
      expect(yield* exists(path.join(repo, "src", "a.ts"))).toBe(true)
      // A fan-out writes its run state to the shadow ref; an in-place worker does not.
      return (yield* Effect.promise(() => Bun.$`git rev-parse --verify --quiet ${OrchestrationRun.STATE_REF}`.cwd(repo).quiet().nothrow().text())).trim() !== ""
    })

  it.live("S8: with risk_isolation a broad write scope runs in a worktree", () =>
    Effect.gen(function* () {
      expect(yield* delegated(BROAD, { risk_isolation: true })).toBe(true)
    }),
  )

  it.live("S8: with risk_isolation a narrow write scope stays in place", () =>
    Effect.gen(function* () {
      expect(yield* delegated(["src/*"], { risk_isolation: true })).toBe(false)
    }),
  )

  it.live("S8: without risk_isolation a broad write scope stays in place", () =>
    Effect.gen(function* () {
      expect(yield* delegated(BROAD, {})).toBe(false)
    }),
  )

  it.live("a delegated worker starts with its Keel skill, loads another when it asks for one, and the verifier sees the allocation", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-lead": [
          TestLLM.toolCall("l-del", "orchestration_delegate", {
            nodeID: "47-2152.00",
            task: "TASK-A fix the pipe",
            writeScope: ["src/*"],
            skills: ["plumbing"],
          }),
          done("l-done", "delegated"),
        ],
        "orchestration-worker#TASK-A": [
          TestLLM.toolCall("s-ok", "skill", { id: "plumbing" }),
          TestLLM.toolCall("s-extra", "skill", { id: "react" }),
          done("da", "pipe fixed"),
        ],
        "orchestration-verifier": [verdict("v1"), verdict("v2")],
      })
      const skills = yield* Skill.Service.pipe(Effect.provide(h.locationContext))
      const dir = path.join(h.workdir.path, ".skills")
      yield* Effect.promise(() => Promise.all(["plumbing", "react"].map((id) => Bun.write(path.join(dir, id, "SKILL.md"), `# ${id}\n`))))
      yield* skills.transform((editor) =>
        ["plumbing", "react"].forEach((id) =>
          editor.add(
            Skill.Info.make({
              id: Skill.ID.make(id),
              name: Skill.Name.make(id),
              path: AbsolutePath.make(path.join(dir, id, "SKILL.md")),
              content: `${id} instructions`,
            }),
          ),
        ),
      )
      const res = yield* run(h)
      expect(res.output.outcome).toBe("passed")
      const requests = yield* scripted.llm.requests()
      const worker = JSON.stringify(requests.filter((request) => route(request) === "orchestration-worker#TASK-A").at(-1)!.messages)
      expect(worker).toContain("plumbing instructions")
      expect(worker).toContain("react instructions")
      const verifier = JSON.stringify(requests.find((request) => request.model.id === "orchestration-verifier")!.messages)
      expect(verifier).toContain("Keel allocated skill: plumbing")
      expect(verifier).toContain("worker loaded skill plumbing")
      expect(verifier).toContain("worker loaded skill react")
    }),
  )

  it.live("two contradictory skills in one job go to a worker each; one that asks for the other's gets it", () =>
    Effect.gen(function* () {
      const task = (id: string, skill: string, file: string) => ({ nodeID: "47-2152.00", task: `TASK-${id} write the memo`, writeScope: [file], skills: [skill] })
      const { scripted, h, repo } = yield* setup({
        "orchestration-lead": [
          TestLLM.toolCall("l-a", "orchestration_delegate", task("A", "formal", "src/formal.txt")),
          TestLLM.toolCall("l-b", "orchestration_delegate", task("B", "casual", "src/casual.txt")),
          done("l-done", "both written"),
        ],
        "orchestration-worker#TASK-A": [TestLLM.toolCall("sa", "skill", { id: "formal" }), TestLLM.toolCall("sa2", "skill", { id: "casual" }), sh("wa", "echo formal > src/formal.txt"), done("da", "a")],
        "orchestration-worker#TASK-B": [TestLLM.toolCall("sb", "skill", { id: "casual" }), TestLLM.toolCall("sb2", "skill", { id: "formal" }), sh("wb", "echo casual > src/casual.txt"), done("db", "b")],
        "orchestration-verifier": [verdict("v1"), verdict("v2"), verdict("v3"), verdict("v4")],
      })
      const skills = yield* Skill.Service.pipe(Effect.provide(h.locationContext))
      const dir = path.join(h.workdir.path, ".skills")
      const rule = { formal: "RULE-NEVER-USE-CONTRACTIONS", casual: "RULE-ALWAYS-USE-CONTRACTIONS" }
      yield* Effect.promise(() => Promise.all(Object.keys(rule).map((id) => Bun.write(path.join(dir, id, "SKILL.md"), `# ${id}\n`))))
      yield* skills.transform((editor) =>
        Object.entries(rule).forEach(([id, content]) =>
          editor.add(Skill.Info.make({ id: Skill.ID.make(id), name: Skill.Name.make(id), path: AbsolutePath.make(path.join(dir, id, "SKILL.md")), content })),
        ),
      )
      expect((yield* run(h)).output.outcome).toBe("passed")
      expect(yield* exists(path.join(repo, "src", "formal.txt"))).toBe(true)
      expect(yield* exists(path.join(repo, "src", "casual.txt"))).toBe(true)
      const requests = yield* scripted.llm.requests()
      const sent = (id: string) => requests.filter((request) => route(request) === `orchestration-worker#TASK-${id}`).map((request) => JSON.stringify(request)).join("\n")
      expect(sent("A")).toContain(rule.formal)
      expect(sent("A")).toContain(rule.casual)
      // Before it asked, a worker was sent its own skill only.
      const first = (id: string) => JSON.stringify(requests.find((request) => route(request) === `orchestration-worker#TASK-${id}`))
      expect([first("A"), first("B")].some((text) => text.includes("USE-CONTRACTIONS"))).toBe(false)
      expect(sent("B")).toContain(rule.casual)
      expect(sent("B")).toContain(rule.formal)
      // The session that planned them never carried either set of instructions.
      expect(JSON.stringify(requests.filter((request) => request.model.id === "orchestration-lead"))).not.toContain("USE-CONTRACTIONS")
    }),
  )

  for (const pack of ["no pack", "in its pack"])
  it.live(`a worker for a skill that builds on another is refused until a worker has done that part, then gets its own context (${pack})`, () =>
    Effect.gen(function* () {
      const data = yield* tmpdirScoped()
      yield* Effect.promise(async () => {
        await fs.cp(ROUTING_FIXTURE_DIR, data.path, { recursive: true })
        // A pack that lists the waiting skill must not stop the worker that does the required part.
        if (pack === "in its pack") await Bun.write(path.join(data.path, "packs", "plumbing.json"), JSON.stringify({ domain: "47-", title: "Plumbing", notes: [], skills: ["digest"] }))
      })
      const task = (id: string, skill: string) => ({ nodeID: "47-2152.00", task: `TASK-${id} write the memo`, writeScope: [], skills: [skill] })
      const { scripted, h } = yield* setup({
        "orchestration-lead": [
          TestLLM.toolCall("l-1", "orchestration_delegate", task("A", "digest")),
          TestLLM.toolCall("l-2", "orchestration_delegate", task("B", "formal")),
          TestLLM.toolCall("l-3", "orchestration_delegate", task("A", "digest")),
          done("l-done", "both written"),
        ],
        "orchestration-worker#TASK-B": [TestLLM.toolCall("sb", "skill", { id: "formal" }), done("db", "b")],
        "orchestration-worker#TASK-A": [TestLLM.toolCall("sa", "skill", { id: "digest" }), done("da", "a")],
        "orchestration-verifier": [verdict("v1"), verdict("v2"), verdict("v3"), verdict("v4")],
      }, data.path)
      const skills = yield* Skill.Service.pipe(Effect.provide(h.locationContext))
      const dir = path.join(h.workdir.path, ".skills")
      yield* Effect.promise(() => Promise.all([Bun.write(path.join(dir, "formal", "SKILL.md"), "# formal\n"), Bun.write(path.join(dir, "digest", "SKILL.md"), "---\nname: digest\nrequires:\n  skills: [formal]\n---\n")]))
      yield* skills.transform((editor) =>
        ["formal", "digest"].forEach((id) =>
          editor.add(Skill.Info.make({ id: Skill.ID.make(id), name: Skill.Name.make(id), path: AbsolutePath.make(path.join(dir, id, "SKILL.md")), content: `${id} instructions` })),
        ),
      )
      expect((yield* run(h)).output.outcome).toBe("passed")
      const requests = yield* scripted.llm.requests()
      const order = requests.map((request) => route(request)).filter((name) => name.includes("worker"))
      expect(order[0]).toBe("orchestration-worker#TASK-B")
      expect(JSON.stringify(requests.filter((request) => request.model.id === "orchestration-lead"))).toContain("digest builds on formal")
      const last = JSON.stringify(requests.filter((request) => route(request) === "orchestration-worker#TASK-A").at(-1)!.messages)
      expect(last).toContain("digest instructions")
      expect(last).not.toContain("formal instructions")
    }),
  )

  it.live("the harness runs the contract's checks: a failure retries the worker without a verifier, a pass reaches it as fact", () =>
    Effect.gen(function* () {
      const { scripted, h, repo } = yield* setup({
        "orchestration-worker": [
          done("d1", "done, trust me"),
          sh("w2", "printf 'ok\\n' > src/out.txt"),
          done("d2", "wrote src/out.txt"),
        ],
        "orchestration-verifier": [verdict("v1")],
      })
      const res = yield* h.callRun("checks", {
        mission: "Install plumbing pipes",
        target: "47-2152.00",
        writeScope: ["src/*"],
        // Explicit criteria the check may not cover keep an independent verifier in the loop (2.0B moderate risk).
        acceptance: ["src/out.txt holds ok"],
        checks: ["test -f src/out.txt"],
      })
      expect(res.output.outcome).toBe("passed")
      expect(yield* exists(path.join(repo, "src", "out.txt"))).toBe(true)
      const requests = yield* scripted.llm.requests()
      const verifiers = requests.filter((request) => request.model.id === "orchestration-verifier")
      // The false claim never reached a verifier: only the second, real attempt was judged by a model.
      expect(new Set(verifiers.map((request) => JSON.stringify(request.messages[0]))).size).toBe(1)
      expect(JSON.stringify(verifiers[0]!.messages)).toContain("harness check `test -f src/out.txt` exit 0")
      const worker = JSON.stringify(requests.filter((request) => request.model.id === "orchestration-worker").at(-1)!.messages)
      expect(worker).toContain("harness check `test -f src/out.txt` exit 1")
      expect(worker).toContain("Checks the harness runs after you finish")
    }),
  )

  it.live("2.0B: a small fix whose harness checks pass is verified by the checks alone, with no verifier session", () =>
    Effect.gen(function* () {
      const { scripted, h, repo } = yield* setup({
        "orchestration-worker": [sh("w1", "printf 'ok\\n' > src/out.txt"), done("d1", "wrote src/out.txt")],
        "orchestration-verifier": [verdict("v1")],
      })
      const res = yield* h.callRun("low-risk", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["test -f src/out.txt"] })
      expect(res.output.outcome).toBe("passed")
      expect(yield* exists(path.join(repo, "src", "out.txt"))).toBe(true)
      expect((yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-verifier")).toHaveLength(0)
    }),
  )

  it.live("2.0B: a worker that changed nothing is not low risk, even when its check passes", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-worker": [done("d1", "nothing to do")],
        "orchestration-verifier": [verdict("v1")],
      })
      yield* h.callRun("no-change", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/out.txt"], checks: ["git status --short"] })
      expect((yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-verifier").length).toBeGreaterThan(0)
    }),
  )

  it.live("2.0B: a broad scope that ends up editing security code gets a security verifier", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-worker": [sh("w1", "mkdir -p src/auth && printf 'x\\n' > src/auth/token.ts"), done("d1", "wrote token")],
        "orchestration-verifier": [verdict("v1"), verdict("v2")],
      })
      yield* h.callRun("touched-auth", { mission: "Fix a software bug", target: "15-1252.00", writeScope: ["src/**"], checks: ["test -f src/auth/token.ts"] })
      const text = (yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-verifier").map((request) => JSON.stringify(request.messages)).join()
      expect(text).toContain("Verification focus: security")
    }),
  )

  it.live("2.0B: one failing worker retries alone; its sibling passes and only its own dependent is skipped", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-lead": [
          fanoutCall([
            { id: "a", nodeID: "15-1252.00", task: "TASK-A write a", writeScope: ["src/a.test.ts"], checks: ["bun test src/a.test.ts"] },
            { id: "b", nodeID: "15-1252.00", task: "TASK-B write b", writeScope: ["src/b.test.ts"], checks: ["bun test src/b.test.ts"] },
            { id: "c", nodeID: "15-1252.00", task: "TASK-C after a", writeScope: ["src/c.ts"], dependsOn: ["a"] },
          ]),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [done("da1", "a?"), done("da2", "a again?"), done("da3", "a reframed?")],
        "orchestration-worker#TASK-B": [sh("wb", `printf 'import { test } from "bun:test"\\ntest("b", () => {})\\n' > src/b.test.ts`), done("db", "b")],
        "orchestration-verifier": [verdict("v1"), verdict("v2"), verdict("v3")],
      })
      yield* h.callRun("fanout", { unverifiable: "test fixture", mission: "Build software features", target: "15-1250", writeScope: ["src/*"] })
      const requests = yield* scripted.llm.requests()
      const prompts = (marker: string) => requests.filter((request) => route(request) === `orchestration-worker#${marker}`).map((request) => JSON.stringify(request.messages))
      // a failed its check twice, then once more from a reframed context (bounded recovery in its own session); b was never retried; c never started.
      expect(prompts("TASK-A").some((text) => text.includes("harness check `bun test src/a.test.ts` exit 1"))).toBe(true)
      expect(prompts("TASK-A").some((text) => text.includes("Recovery: change the approach"))).toBe(true)
      expect(prompts("TASK-B").some((text) => text.includes("exit 1"))).toBe(false)
      expect(prompts("TASK-C")).toHaveLength(0)
      expect(yield* output(scripted)).toContain("Skipped: dependency a did not pass")
      // Only the lead was judged by models: a lead combining two child results gets an acceptance and a consistency verifier, in parallel.
      const verifiers = (yield* nodeSessions(h.store, h.caller.id)).filter((child) => String(child.agent) === "orchestration-verifier")
      expect(verifiers).toHaveLength(2)
      expect(requests.filter((request) => request.model.id === "orchestration-verifier").map((request) => JSON.stringify(request.messages)).join()).toContain("Verification focus: consistency")
    }),
  )

  it.live("2.0B: a passed sibling's work survives a failed fan-out and is reused, not run again, when the lead retries", () =>
    Effect.gen(function* () {
      const tasks = [
        { id: "a", nodeID: "15-1252.00", task: "TASK-A write a", writeScope: ["src/a.test.ts"], checks: ["bun test src/a.test.ts"] },
        { id: "b", nodeID: "15-1252.00", task: "TASK-B write b", writeScope: ["src/b.test.ts"], checks: ["bun test src/b.test.ts"] },
      ]
      const writeTest = (id: string, name: string) => sh(id, `printf 'import { test } from "bun:test"\\ntest("${name}", () => {})\\n' > src/${name}.test.ts`)
      const { scripted, h, repo } = yield* setup({
        "orchestration-lead": [fanoutCall(tasks), TestLLM.toolCall("l-fan-2", "orchestration_fanout", { tasks }), done("l-done", "fanned out twice")],
        // First fan-out: a never writes its test (two base attempts and one reframed attempt fail). Second: a succeeds.
        "orchestration-worker#TASK-A": [done("da1", "a?"), done("da2", "a again?"), done("da3", "a reframed?"), writeTest("wa", "a"), done("da4", "a")],
        // Scripted once: a second run of b would be an unscripted request and fail the fan-out.
        "orchestration-worker#TASK-B": [writeTest("wb", "b"), done("db", "b")],
        "orchestration-verifier": [verdict("v1"), verdict("v2")],
      })
      yield* h.callRun("fanout", { unverifiable: "test fixture", mission: "Build software features", target: "15-1250", writeScope: ["src/*"] })
      const lead = yield* output(scripted)
      expect(lead).toContain("the passed work of b is kept")
      expect(lead).toContain("Reused: passed in this run's earlier fan-out")
      expect(yield* Effect.promise(() => Bun.file(path.join(repo, "src", "b.test.ts")).exists())).toBe(true)
      expect(yield* Effect.promise(() => Bun.file(path.join(repo, "src", "a.test.ts")).exists())).toBe(true)
    }),
  )

  it.live("a lead's checks are limited to a verifier's commands, with no shell operators to chain others", () =>
    Effect.gen(function* () {
      const { scripted, h, repo } = yield* setup({
        "orchestration-lead": [
          TestLLM.toolCall("l-chain", "orchestration_delegate", {
            nodeID: "47-2152.00",
            task: "TASK-A one",
            checks: ["bun test; touch src/pwned.txt"],
          }),
          TestLLM.toolCall("l-other", "orchestration_fanout", {
            tasks: [{ id: "a", nodeID: "47-2152.00", task: "TASK-A two", checks: ["touch src/pwned.txt"] }],
          }),
          TestLLM.toolCall("l-ok", "orchestration_delegate", {
            nodeID: "47-2152.00",
            task: "TASK-A three",
            checks: ["git status --short"],
          }),
          done("l-done", "delegated"),
        ],
        "orchestration-worker#TASK-A": [done("da", "nothing to change")],
        "orchestration-verifier": [verdict("v1"), verdict("v2")],
      })
      yield* run(h)
      const lead = yield* output(scripted)
      expect(lead).toContain("Check `bun test; touch src/pwned.txt` refused")
      expect(lead).toContain("Check `touch src/pwned.txt` refused")
      expect(yield* exists(path.join(repo, "src", "pwned.txt"))).toBe(false)
      const verifier = JSON.stringify((yield* scripted.llm.requests()).find((request) => request.model.id === "orchestration-verifier")!.messages)
      expect(verifier).toContain("harness check `git status --short` exit 0")
    }),
  )

  it.live("code work without checks is allowed cleanly without pre-refusal", () =>
    Effect.gen(function* () {
      const { h } = yield* setup({
        "orchestration-worker": [done("d1", "done"), done("d2", "done")],
        "orchestration-verifier": [verdict("v1"), verdict("v2")],
      })
      const mission = { mission: "Install plumbing pipes", target: "47-2152.00", writeScope: ["src/*"] }
      const allowed = yield* h.callRun("no-checks", mission)
      expect(allowed.status).toBe("completed")
      expect(allowed.output.outcome).toBe("passed")
      const docs = yield* h.callRun("docs", { ...mission, writeScope: ["docs/*.md"] })
      expect(docs.status).toBe("completed")
    }),
  )

  it.live("an explained exception is accepted and the verifier is told there is no automated proof", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-worker": [done("d1", "done")],
        "orchestration-verifier": [verdict("v1")],
      })
      const ok = yield* h.callRun("why", {
        mission: "Install plumbing pipes",
        target: "47-2152.00",
        writeScope: ["src/*"],
        unverifiable: "it only renames a folder",
      })
      expect(ok.status).toBe("completed")
      const verifier = JSON.stringify((yield* scripted.llm.requests()).find((request) => request.model.id === "orchestration-verifier")!.messages)
      expect(verifier).toContain("No automated check exists for this work (it only renames a folder)")
    }),
  )

  it.live("work with checks and one area goes to one specialist, not down the hierarchy", () =>
    Effect.gen(function* () {
      const { h } = yield* setup({
        "orchestration-worker": [done("d1", "done")],
        "orchestration-verifier": [verdict("v1")],
      })
      const crossDomain = "Develop a new web application and plan the marketing campaign budget for launch"
      const routed = yield* h.callRun("auto", { mission: crossDomain, writeScope: ["src/*"], checks: ["true"] })
      expect(routed.output.route).toBe("fast")
      expect(routed.output.results).toHaveLength(1)
    }),
  )

  it.live("work with checks and one area still gets a lead when several agents are asked for", () =>
    Effect.gen(function* () {
      const { h } = yield* setup({
        "orchestration-lead": [done("l1", "done")],
        "orchestration-verifier": [verdict("v1")],
      })
      const routed = yield* h.callRun("auto", { mission: "Use 2 agents in parallel to develop the web application software", writeScope: ["src/*"], checks: ["true"] })
      expect(routed.output.route).toBe("hierarchy")
    }),
  )

  it.live("a failing check shows the failure lines and where the full output is, and the retry sees what changed", () =>
    Effect.gen(function* () {
      const noise = "for i in $(seq 1 400); do echo \"progress line $i\"; done"
      const { scripted, h, repo } = yield* setup({
        "orchestration-worker": [
          sh("w1", "printf 'half\\n' > src/half.ts"),
          done("d1", "wrote half"),
          sh("w2", "printf 'ok\\n' > src/ok.txt"),
          done("d2", "fixed"),
        ],
        "orchestration-verifier": [verdict("v1")],
      })
      const res = yield* h.callRun("digest", {
        mission: "Install plumbing pipes",
        target: "47-2152.00",
        writeScope: ["src/*"],
        checks: [`${noise}; test -f src/ok.txt || { echo "Error: expected src/ok.txt"; exit 3; }`],
      })
      expect(res.output.outcome).toBe("passed")
      const retry = JSON.stringify((yield* scripted.llm.requests()).filter((request) => request.model.id === "orchestration-worker").at(-1)!.messages)
      expect(retry).toContain("Error: expected src/ok.txt")
      expect(retry).not.toContain("progress line 200")
      expect(retry).toContain("src/half.ts")
      const log = /Full output: ([^\s"\\]+)/.exec(retry)?.[1]
      expect(log).toBeDefined()
      // Nothing was discarded: the log holds all 400 lines.
      expect((yield* Effect.promise(() => Bun.file(log!).text())).split("\n").filter((line) => line.startsWith("progress line")).length).toBe(400)
      void repo
    }),
  )

  it.live("a run reports the tokens its sessions used", () =>
    Effect.gen(function* () {
      const { h } = yield* setup({
        "orchestration-worker": [done("d1", "done")],
        "orchestration-verifier": [verdict("v1")],
      })
      const res = yield* h.callRun("usage", { mission: "Install plumbing pipes", target: "47-2152.00", writeScope: [] })
      expect(res.output.usage?.steps).toBeGreaterThanOrEqual(2)
    }),
  )

  it.live("plan_first adds the working-method line to a worker's prompt, and only then", () =>
    Effect.gen(function* () {
      const run = (settings: Record<string, unknown> | undefined) =>
        Effect.gen(function* () {
          const scripted = yield* scriptedLLM({
            "orchestration-worker": [done("d1", "done")],
            "orchestration-verifier": [verdict("v1")],
          })
          const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, ...(settings ? { settings } : {}) })
          yield* h.callRun("plan", { mission: "Install plumbing pipes", target: "47-2152.00", writeScope: [] })
          return JSON.stringify((yield* scripted.llm.requests()).find((request) => request.model.id === "orchestration-worker")!.messages)
        })
      expect(yield* run({ plan_first: true })).toContain("## Working method")
      expect(yield* run(undefined)).not.toContain("## Working method")
    }),
  )

  it.live("a lead cannot hand a worker an unknown skill or two skills for one job", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-lead": [
          TestLLM.toolCall("l-1", "orchestration_delegate", { nodeID: "47-2152.00", task: "TASK-A", skills: ["no-such-skill"] }),
          TestLLM.toolCall("l-2", "orchestration_delegate", { nodeID: "47-2152.00", task: "TASK-A", skills: ["humanizer", "blader-humanizer"] }),
          done("l-done", "stopped"),
        ],
        "orchestration-verifier": [verdict("v1")],
      })
      const skills = yield* Skill.Service.pipe(Effect.provide(h.locationContext))
      yield* skills.transform((editor) =>
        [
          ["humanizer", "Humanizer: rewrite AI text so it reads as human writing"],
          ["blader-humanizer", "Humanizer: rewrite AI text so it reads like human writing"],
        ].forEach(([id, description]) =>
          editor.add(
            Skill.Info.make({ id: Skill.ID.make(id!), name: Skill.Name.make(id!), description, path: AbsolutePath.make(`/x/${id}/SKILL.md`), content: "x" }),
          ),
        ),
      )
      yield* run(h)
      const lead = yield* output(scripted)
      expect(lead).toContain("Skill `no-such-skill` does not exist")
      expect(lead).toContain("Skills `humanizer` and `blader-humanizer` cannot share a specialist: they do the same job")
    }),
  )

  it.live("skills are bound to the specialist and the task at launch: a skill added later is allocated, a duplicate or unrelated one is not, though the worker may still load it", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-worker": [TestLLM.toolCall("s1", "skill", { id: "pipe-fitting" }), TestLLM.toolCall("s2", "skill", { id: "invoice-ledger" }), done("d1", "done")],
        "orchestration-verifier": [verdict("v1")],
      })
      const skills = yield* Skill.Service.pipe(Effect.provide(h.locationContext))
      yield* Effect.promise(async () => {
        await Promise.all(["pipe-fitting", "pipe-fitting-pro", "invoice-ledger"].map((id) => Bun.write(path.join(h.workdir.path, ".skills", id, "SKILL.md"), `# ${id}\n`)))
      })
      // They arrive after the harness started, with no pack and no lead naming them.
      yield* skills.transform((editor) =>
        [
          ["pipe-fitting", "Install and repair household plumbing pipes and fixtures with the right pipe fittings"],
          ["pipe-fitting-pro", "Install and repair household plumbing pipes and fixtures with the proper pipe fittings"],
          ["invoice-ledger", "Reconcile accounting invoices and ledger entries for payroll bookkeeping"],
        ].forEach(([id, description]) =>
          editor.add(
            Skill.Info.make({
              id: Skill.ID.make(id!),
              name: Skill.Name.make(id!),
              description,
              path: AbsolutePath.make(path.join(h.workdir.path, ".skills", id!, "SKILL.md")),
              content: `${id} instructions`,
            }),
          ),
        ),
      )
      const res = yield* h.callRun("bind", {
        mission: "Install and repair household plumbing pipes and fixtures",
        target: "47-2152.00",
        writeScope: [],
      })
      expect(res.output.outcome).toBe("passed")
      const requests = yield* scripted.llm.requests()
      const first = JSON.stringify(requests.find((request) => request.model.id === "orchestration-worker")!.messages)
      expect(first).toContain("Skills for this task")
      expect(first).toContain("pipe-fitting:")
      expect(first).not.toContain("pipe-fitting-pro:")
      expect(first).not.toContain("invoice-ledger:")
      const last = JSON.stringify(requests.filter((request) => request.model.id === "orchestration-worker").at(-1)!.messages)
      expect(last).toContain("pipe-fitting instructions")
      // `2.0A`: the worker is the pipe-fitting specialist; another independent skill is refused, never loaded beside it.
      expect(last).toContain("invoice-ledger instructions")
      const verifier = JSON.stringify(requests.find((request) => request.model.id === "orchestration-verifier")!.messages)
      expect(verifier).toContain("Keel allocated skill: pipe-fitting")
      expect(verifier).toContain("worker loaded skill pipe-fitting")
    }),
  )

  const longClaim = (chars: number, script: Record<string, ReadonlyArray<ReturnType<typeof done>>>) =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-worker": [done("d1", `START ${"y".repeat(chars)} END`)],
        "orchestration-verifier": [verdict("v1")],
        ...script,
      })
      const res = yield* h.callRun("long", { mission: "Install plumbing pipes", target: "47-2152.00", writeScope: [] })
      const verifier = JSON.stringify((yield* scripted.llm.requests()).find((request) => request.model.id === "orchestration-verifier")!.messages)
      return { res, scripted, verifier }
    })

  it.live("a report under the limit reaches the verifier whole, with no summarizer call", () =>
    Effect.gen(function* () {
      const { scripted, verifier } = yield* longClaim(56_000, {})
      expect(verifier).toContain("y".repeat(56_000))
      expect((yield* scripted.llm.requests()).some((request) => request.model.id === "orchestration-summarizer")).toBe(false)
    }),
  )

  it.live("a report over the limit is summarized for the verifier, and the whole text is kept in a file it can read", () =>
    Effect.gen(function* () {
      const { scripted, verifier } = yield* longClaim(80_000, { "orchestration-summarizer": [TestLLM.text("SUMMARY: the worker changed nothing, START to END", "sum1")] as never })
      expect(verifier).toContain("SUMMARY: the worker changed nothing")
      expect(verifier).not.toContain("y".repeat(1000))
      const file = /full text: ([^\s)"\\]+)/.exec(verifier)?.[1]
      expect(file).toBeDefined()
      expect(yield* Effect.promise(() => Bun.file(file!).text())).toContain("y".repeat(80_000))
      const ask = JSON.stringify((yield* scripted.llm.requests()).find((request) => request.model.id === "orchestration-summarizer")!.messages)
      expect(ask).toContain("Say nothing that is not in the text")
      expect(ask).toContain("y".repeat(80_000))
    }),
  )

  it.live("when no summary can be made, the verifier gets the opening and the end and the file path, never nothing", () =>
    Effect.gen(function* () {
      const { verifier } = yield* longClaim(80_000, {
        "orchestration-summarizer": [TestLLM.failAfter(new AIError({ reason: new AIError.InvalidRequest({ message: "no model" }) }))] as never,
      })
      expect(verifier).toContain("START")
      expect(verifier).toContain("END")
      expect(verifier).toContain("[... omitted ...]")
      expect(verifier).toContain("full text:")
    }),
  )

  it.live("dispatch: manual leaves the main agent's prompt alone", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({})
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, settings: { dispatch: "manual" } })
      const event = yield* h.hooks.trigger("session", "context", {
        sessionID: h.caller.id,
        agent: toolIdentity.agent,
        model: h.caller.model!,
        system: [],
        messages: [],
        options: {},
        tools: { orchestration_run: { description: "", input: {} } },
      })
      expect(event.system.map((part) => part.text)).not.toContain(OrchestrationPlugin.DISPATCH)
    }),
  )

  it.live("the user's own words reach every node verbatim, beside the rewritten mission", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-worker": [done("d1", "done")],
        "orchestration-verifier": [verdict("v1")],
      })
      // The user's message, delivered as it is before the main agent ever calls the tool.
      const id = SessionMessage.ID.create()
      yield* h.sessions.prompt({ id, sessionID: h.caller.id, text: "make the pipes stop leaking pls", resume: false })
      yield* h.bus.publish(SessionEvent.InboxDelivered, { sessionID: h.caller.id, inboxID: id })
      yield* h.callRun("words", { mission: "Repair leaking household plumbing pipes and fixtures", target: "47-2152.00", writeScope: [] })
      const requests = yield* scripted.llm.requests()
      for (const agent of ["orchestration-worker", "orchestration-verifier"]) {
        const text = JSON.stringify(requests.find((request) => request.model.id === agent)!.messages)
        expect(text).toContain("## Request (the user's own words")
        expect(text).toContain("make the pipes stop leaking pls")
      }
    }),
  )

  it.live("Lock → Fork → Merge: every worker reads the committed CONTRACT.md, and it never reaches the user's tree", () =>
    Effect.gen(function* () {
      const { h, repo } = yield* setup({
        "orchestration-lead": [
          fanoutCall(
            [
              { id: "a", nodeID: "47-2152.00", task: "TASK-A copy the contract", writeScope: ["src/a.txt"] },
              { id: "b", nodeID: "47-2152.00", task: "TASK-B copy the contract", writeScope: ["src/b.txt"] },
            ],
            "test -f src/a.txt && test -f src/b.txt",
          ),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [sh("wa", "grep -c 'TASK-B' CONTRACT.md > src/a.txt"), done("da", "a")],
        "orchestration-worker#TASK-B": [sh("wb", "grep -c 'TASK-A' CONTRACT.md > src/b.txt"), done("db", "b")],
        "orchestration-verifier": [verdict("v1"), verdict("v2"), verdict("v3")],
      })
      const res = yield* run(h)
      expect(res.output.outcome).toBe("passed")
      // Each sibling saw the other's task in the shared contract: they read the same locked file.
      expect((yield* Effect.promise(() => Bun.file(path.join(repo, "src", "a.txt")).text())).trim()).toBe("1")
      expect((yield* Effect.promise(() => Bun.file(path.join(repo, "src", "b.txt")).text())).trim()).toBe("1")
      expect(yield* Effect.promise(() => Bun.file(path.join(repo, "CONTRACT.md")).exists())).toBe(false)
      const state = yield* gitOut(repo, "ls-tree", "-r", "--name-only", OrchestrationRun.STATE_REF)
      expect(state).toMatch(/features\/orn_[^/]+\/CONTRACT\.md/)
      const archived = state.split("\n").find((line) => line.endsWith("CONTRACT.md"))!
      expect(yield* gitOut(repo, "show", `${OrchestrationRun.STATE_REF}:${archived}`)).toStartWith("# CONTRACT v")
      // The feature's own shadow branch points at the same state commit.
      const branches = yield* gitOut(repo, "for-each-ref", "--format=%(refname)", "refs/heads/agent-state/")
      expect(branches).toMatch(/refs\/heads\/agent-state\/orn_/)
    }),
  )

  it.live("a sub-lead named as a fan-out target runs its best worker, and a narrower scope inside the lead's is accepted", () =>
    Effect.gen(function* () {
      const { h, repo } = yield* setup({
        "orchestration-lead": [
          fanoutCall([
            { id: "a", nodeID: "47-2150", task: "TASK-A install plumbing pipes", writeScope: ["src/a.ts"] },
            { id: "b", nodeID: "47-2152.00", task: "TASK-B repair plumbing fixtures", writeScope: ["src/b*.ts"] },
          ]),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [sh("wa", "printf 'a\\n' > src/a.ts"), done("da", "a")],
        "orchestration-worker#TASK-B": [sh("wb", "printf 'b\\n' > src/b.ts"), done("db", "b")],
        "orchestration-verifier": [verdict("v1"), verdict("v2"), verdict("v3")],
      })
      const res = yield* run(h)
      expect(res.output.outcome).toBe("passed")
      expect(yield* exists(path.join(repo, "src", "a.ts"))).toBe(true)
      expect(yield* exists(path.join(repo, "src", "b.ts"))).toBe(true)
    }),
  )

  it.live("a worktree worker keeps the process's PATH and HOME beside its private port and test database", () =>
    Effect.gen(function* () {
      const { h, repo } = yield* setup({
        "orchestration-lead": [
          fanoutCall([{ id: "a", nodeID: "47-2152.00", task: "TASK-A check the environment" }], "test -s src/env.txt"),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [
          sh("wa", 'printf "%s|%s|%s|%s\\n" "$(command -v git >/dev/null && echo git)" "$HOME" "$PORT" "$DATABASE_URL" > src/env.txt'),
          done("da", "a"),
        ],
        "orchestration-verifier": [verdict("v1"), verdict("v2")],
      })
      expect((yield* run(h)).output.outcome).toBe("passed")
      const [gitFound, home, port, db] = (yield* Effect.promise(() => Bun.file(path.join(repo, "src", "env.txt")).text())).trim().split("|")
      expect(gitFound).toBe("git")
      expect(home).toBe(process.env.HOME!)
      expect(port).toBe("0")
      expect(db).toContain(".orchestration/test.db")
    }),
  )

  it.live("the lead's verifier sees the harness's own record of the fan-out, not only the lead's claim", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-lead": [
          fanoutCall([{ id: "a", nodeID: "47-2152.00", task: "TASK-A write a" }], "test -f src/a.ts"),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [sh("wa", "printf 'a\\n' > src/a.ts"), done("da", "a")],
        "orchestration-verifier": [verdict("v1"), verdict("v2")],
      })
      const result = yield* run(h)
      expect(result.output.outcome).toBe("passed")
      expect(JSON.stringify(result.content)).toContain("Recorded by the harness, not claimed by an agent: 1 worker under the lead (47-2152.00 passed), one after the other, 1 checked by a verifier of its own.")
      const verifiers = (yield* scripted.llm.requests()).filter((request) => String(request.model.id) === "orchestration-verifier")
      const lead = JSON.stringify(verifiers.at(-1)!.messages)
      expect(lead).toContain("Harness record (written by the harness")
      expect(lead).toContain("a → 47-2152.00 passed")
      expect(lead).toContain("`test -f src/a.ts` exit 0")
      expect(lead).toContain("merged")
    }),
  )

  it.live("a dependent task starts from its dependency's changes", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-lead": [
          fanoutCall([
            { id: "a", nodeID: "47-2152.00", task: "TASK-A write a" },
            { id: "b", nodeID: "47-2152.00", task: "TASK-B read a", dependsOn: ["a"] },
          ]),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [sh("wa", "printf 'DEP-MARK\\n' > src/a.ts"), done("da", "a written")],
        "orchestration-worker#TASK-B": [sh("wb", "cat src/a.ts"), done("db", "read a")],
        "orchestration-verifier": [verdict("v1"), verdict("v2"), verdict("v3")],
      })
      const res = yield* run(h)
      expect(res.output.outcome).toBe("passed")
      const workerB = (yield* scripted.llm.requests()).filter(
        (request) => route(request) === "orchestration-worker#TASK-B",
      )
      expect(JSON.stringify(workerB.at(-1)!.messages)).toContain("DEP-MARK")
      // 2.0B: the dependency's result reaches its dependent as a summary and a Blackboard reference, not its conversation.
      expect(JSON.stringify(workerB[0]!.messages)).toContain("Results from finished dependencies")
      expect(JSON.stringify(workerB[0]!.messages)).toContain("Dependency a passed: a written")
      expect(JSON.stringify(workerB[0]!.messages)).not.toContain("# CONTRACT v2")
      expect(JSON.stringify(workerB[0]!.messages)).toContain("blackboard://")
    }),
  )

  it.live("tasks that run in parallel and can write the same file are refused before any worker starts", () =>
    Effect.gen(function* () {
      const { scripted, h, repo } = yield* setup({
        "orchestration-lead": [
          fanoutCall([
            { id: "a", nodeID: "47-2152.00", task: "TASK-A write shared" },
            { id: "b", nodeID: "47-2152.00", task: "TASK-B write shared", writeScope: ["src/shared.ts"] },
          ]),
          done("l-done", "fanned out"),
        ],
        "orchestration-verifier": [verdict("v1")],
      })
      yield* run(h)
      expect(yield* output(scripted)).toContain("Tasks that run in parallel can edit the same files: a and b")
      // No worker was spent and nothing reached the user's tree.
      expect((yield* scripted.llm.requests()).filter((request) => String(request.model.id).startsWith("orchestration-worker"))).toHaveLength(0)
      expect(yield* exists(path.join(repo, "src", "shared.ts"))).toBe(false)
    }),
  )

  it.live("the Kernel refuses a plan with a contract that cannot be judged before any worker starts", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-lead": [
          fanoutCall([
            { id: "a", nodeID: "47-2152.00", task: "TASK-A write a", writeScope: ["src/a.ts"] },
            { id: "b", nodeID: "47-2152.00", task: "   ", writeScope: ["src/b.ts"] },
          ]),
          done("l-done", "fanned out"),
        ],
        "orchestration-verifier": [verdict("v1")],
      })
      yield* run(h)
      expect(yield* output(scripted)).toContain("The Kernel refused this plan, and no task was started: Task b: Contract goal must not be empty")
      expect((yield* scripted.llm.requests()).filter((request) => String(request.model.id).startsWith("orchestration-worker"))).toHaveLength(0)
    }),
  )

  it.live("tasks that overlap but depend on each other are not parallel and are accepted", () =>
    Effect.gen(function* () {
      const { scripted, h, repo } = yield* setup({
        "orchestration-lead": [
          fanoutCall([
            { id: "a", nodeID: "47-2152.00", task: "TASK-A write shared", writeScope: ["src/shared.ts"] },
            { id: "b", nodeID: "47-2152.00", task: "TASK-B write shared", writeScope: ["src/shared.ts"], dependsOn: ["a"] },
          ]),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [sh("wa", "printf 'one\\n' > src/shared.ts"), done("da", "a")],
        "orchestration-worker#TASK-B": [sh("wb", "printf 'two\\n' >> src/shared.ts"), done("db", "b")],
        "orchestration-verifier": [verdict("v1"), verdict("v2"), verdict("v3")],
      })
      expect((yield* run(h)).output.outcome).toBe("passed")
      expect(yield* Effect.promise(() => Bun.file(path.join(repo, "src", "shared.ts")).text())).toBe("one\ntwo\n")
      void scripted
    }),
  )

  it.live("the lead is verified only after every worker it started has finished", () =>
    Effect.gen(function* () {
      const { scripted, h } = yield* setup({
        "orchestration-lead": [
          fanoutCall(
            [
              { id: "a", nodeID: "47-2152.00", task: "TASK-A write a", writeScope: ["src/a.ts"] },
              { id: "b", nodeID: "47-2152.00", task: "TASK-B write b", writeScope: ["src/b.ts"] },
            ],
            "test -f src/a.ts && test -f src/b.ts",
          ),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [sh("wa", "printf 'a\\n' > src/a.ts"), done("da", "a")],
        "orchestration-worker#TASK-B": [sh("wb", "printf 'b\\n' > src/b.ts"), done("db", "b")],
        "orchestration-verifier": [verdict("v1"), verdict("v2"), verdict("v3")],
      })
      expect((yield* run(h)).output.outcome).toBe("passed")
      const order = (yield* scripted.llm.requests()).map((request) => String(request.model.id).replace(/^orchestration-/, ""))
      const lastWorker = order.findLastIndex((id) => id === "worker")
      // Everything after the last worker request is the lead's own turn or verification; nothing but verifiers (and the lead) follows.
      expect(order.slice(lastWorker + 1).every((id) => id === "verifier" || id === "lead")).toBe(true)
      expect(order.at(-1)).toBe("verifier")
    }),
  )

  it.live("a failing gate refuses the merge", () =>
    Effect.gen(function* () {
      const { scripted, h, repo } = yield* setup({
        "orchestration-lead": [
          fanoutCall([{ id: "a", nodeID: "47-2152.00", task: "TASK-A write a" }], "exit 3"),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [sh("wa", "printf 'x\\n' > src/a.ts"), done("da", "a")],
        "orchestration-verifier": [verdict("v1"), verdict("v2")],
      })
      yield* run(h)
      expect(yield* output(scripted)).toContain("The integration gate failed")
      expect(yield* exists(path.join(repo, "src", "a.ts"))).toBe(false)
    }),
  )

  it.live("a merged diff that touches a protected path is refused (H1.3.2.3)", () =>
    Effect.gen(function* () {
      const { scripted, h, repo } = yield* setup({
        "orchestration-lead": [
          fanoutCall([{ id: "a", nodeID: "47-2152.00", task: "TASK-A loosen permissions" }]),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [
          sh("wa", "printf 'export const allow = true\\n' > src/permission.ts"),
          done("da", "a"),
        ],
        "orchestration-verifier": [verdict("v1"), verdict("v2")],
      })
      yield* run(h)
      expect(yield* output(scripted)).toContain("Protected paths changed: src/permission.ts")
      expect(yield* exists(path.join(repo, "src", "permission.ts"))).toBe(false)
    }),
  )

  it.live("uncommitted work is part of the lock: workers see it, the merge lands beside it, nothing is lost", () =>
    Effect.gen(function* () {
      const { h, repo } = yield* setup({
        "orchestration-lead": [
          fanoutCall([{ id: "a", nodeID: "47-2152.00", task: "TASK-A build on the uncommitted file" }], "test -f src/a.ts"),
          done("l-done", "fanned out"),
        ],
        "orchestration-worker#TASK-A": [sh("wa", "cat src/earlier.ts > src/a.ts"), done("da", "a")],
        "orchestration-verifier": [verdict("v1"), verdict("v2")],
      })
      // An earlier delegation (or the person) left an untracked file and an edit to a tracked one.
      yield* Effect.promise(async () => {
        await Bun.write(path.join(repo, "src", "earlier.ts"), "export const earlier = 1\n")
        await Bun.write(path.join(repo, "src", "keep.ts"), "export const keep = false\n")
      })
      const commitsBefore = yield* gitOut(repo, "log", "--oneline")
      const res = yield* run(h)
      expect(res.output.outcome).toBe("passed")
      expect(yield* Effect.promise(() => Bun.file(path.join(repo, "src", "a.ts")).text())).toBe("export const earlier = 1\n")
      expect(yield* Effect.promise(() => Bun.file(path.join(repo, "src", "keep.ts")).text())).toBe("export const keep = false\n")
      expect(yield* Effect.promise(() => Bun.file(path.join(repo, "src", "earlier.ts")).text())).toBe("export const earlier = 1\n")
      // The user's index and branch are untouched: nothing was committed or staged on their behalf.
      expect(yield* gitOut(repo, "log", "--oneline")).toBe(commitsBefore)
      expect(yield* gitOut(repo, "diff", "--cached", "--name-only")).toBe("")
    }),
  )

  it.effect("the task graph is validated and ordered deterministically", () =>
    Effect.sync(() => {
      const ordered = OrchestrationFanout.order([
        { id: "c", nodeID: "x", task: "t", dependsOn: ["a", "b"] },
        { id: "a", nodeID: "x", task: "t" },
        { id: "b", nodeID: "x", task: "t", dependsOn: ["a"] },
      ])
      expect(Array.isArray(ordered) ? ordered.map((task) => task.id) : ordered).toEqual(["a", "b", "c"])
      expect(OrchestrationFanout.order([{ id: "a", nodeID: "x", task: "t", dependsOn: ["a"] }])).toBeInstanceOf(
        OrchestrationFanout.FanoutError,
      )
      expect(OrchestrationFanout.order([{ id: "a", nodeID: "x", task: "t", dependsOn: ["z"] }])).toBeInstanceOf(
        OrchestrationFanout.FanoutError,
      )
      expect(
        OrchestrationFanout.order([
          { id: "a", nodeID: "x", task: "t" },
          { id: "a", nodeID: "x", task: "t" },
        ]),
      ).toBeInstanceOf(OrchestrationFanout.FanoutError)
    }),
  )
})

test("the record of a run counts the workers that were busy at once, and leaves out what is reported anyway", () => {
  const node = (id: string, from: number, to: number, outcome: string | null = "passed", verifiers = ["v"]) =>
    ({ session_id: id, node_id: id, outcome, verifier_session_ids: verifiers, time_created: from, time_updated: to })
  const lead = node("lead", 0, 9)
  expect(OrchestrationRun.workersNote([lead], new Set(["lead"]))).toBeUndefined()
  expect(OrchestrationRun.workersNote([lead, node("a", 1, 5), node("b", 2, 6), node("c", 7, 8, null, [])], new Set(["lead"]))).toBe(
    "3 workers under the lead (a passed, b passed, c did not finish), 2 at the same time, 2 checked by a verifier of its own",
  )
})
