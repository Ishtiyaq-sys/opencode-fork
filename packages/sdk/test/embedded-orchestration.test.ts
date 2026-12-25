import path from "path"
import { expect } from "bun:test"
import type { LLMRequest } from "@opencode/ai/effect"
import { TestLLM } from "@opencode/ai/testing"
import { aiClient } from "@opencode/core/effect/app-node-platform"
import { OrchestrationPrompt } from "@opencode/core/orchestration/prompt"
import { Effect, Layer, Schedule } from "effect"
import { git, initRepo } from "../../core/test/fixture/git"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { ROUTING_FIXTURE_DIR, scriptedLLM } from "../../core/test/lib/orchestration"
import { testEffect } from "../../core/test/lib/effect"

const it = testEffect(Layer.empty)
// The workers run their commands in the bubblewrap sandbox; without it this test can only fail, so it says why and skips.
const sandboxed = Bun.which("bwrap") !== null
if (!sandboxed) console.warn("skipped: the orchestration test needs bubblewrap (bwrap) for the agents' sandbox; install bubblewrap to run it")
const live = sandboxed ? it.live : it.live.skip

// Every agent shares the one configured model here, so requests are told apart by the agent prompt they carry.
const role = (request: LLMRequest) => {
  const system = request.system.map((part) => part.text).join("\n")
  if (system.includes(OrchestrationPrompt.base.verifier)) return "verifier"
  if (system.includes(OrchestrationPrompt.base.worker)) return "worker"
  if (system.startsWith("You name conversations")) return "title"
  return "main"
}

const pipeRepo = async (directory: string) => {
  await initRepo(directory)
  await Bun.write(path.join(directory, "src", "pipe.ts"), "export const flow = 0\n")
  await git(directory, "add", ".")
  await git(directory, "commit", "-q", "-m", "base")
}

live(
  "a prompt reaches orchestration_run in a referenced repository through the real server, and the runs API reports it",
  () =>
    Effect.gen(function* () {
      const caller = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir("opencode-embedded-orch-")),
        (directory) => Effect.promise(() => directory[Symbol.asyncDispose]()),
      )
      const other = yield* Effect.acquireRelease(
        Effect.promise(() => tmpdir("opencode-embedded-api-")),
        (directory) => Effect.promise(() => directory[Symbol.asyncDispose]()),
      )
      yield* Effect.promise(async () => {
        await pipeRepo(caller.path)
        await pipeRepo(other.path)
      })
      const scripted = yield* scriptedLLM(
        {
          main: [
            TestLLM.toolCall("m-run", "orchestration_run", {
              mission: "Install and repair household plumbing pipes and fixtures",
              writeScope: ["src/*"],
              checks: ["grep -q 'flow = 42' src/pipe.ts"],
              repository: "api",
            }),
            TestLLM.text("The pipe in api now flows at 42.", "m-final"),
          ],
          worker: [
            TestLLM.toolCall("w-edit", "edit", { path: "src/pipe.ts", oldString: "flow = 0", newString: "flow = 42" }),
            TestLLM.toolCall("w-done", "orchestration_done", { summary: "Set flow to 42 in src/pipe.ts" }),
          ],
          verifier: [TestLLM.toolCall("v-pass", "orchestration_verdict", { pass: true, findings: [] })],
          title: [TestLLM.text("Api pipe flow", "t-title")],
        },
        { route: role },
      )
      const sdk = yield* Effect.promise(() => import("../src/effect"))
      const opencode = yield* sdk.OpenCode.create(
        {
          config: {
            directory: caller.path,
            project: false,
            content: JSON.stringify({
              model: "custom/fictional-chat",
              providers: {
                custom: {
                  package: "aisdk:@ai-sdk/openai-compatible",
                  settings: { baseURL: "https://provider.example/v1" },
                  models: { "fictional-chat": {} },
                },
              },
              references: { api: { path: other.path, description: "The API service" } },
              permissions: [{ action: "*", resource: "*", effect: "allow" }],
              experimental: { orchestration: { directory: ROUTING_FIXTURE_DIR } },
            }),
          },
          models: { fetch: false },
          fs: { filewatcher: false },
        },
        { overrides: [aiClient.replace(Layer.succeedContext(scripted.llmContext))] },
      )
      const location = sdk.Location.Ref.make({ directory: sdk.AbsolutePath.make(caller.path) })
      // The server answers with what is loaded now; this one-shot caller waits for the model it needs.
      yield* opencode.model.list({ location }).pipe(
        Effect.repeat({
          until: (models) => models.data.some((model) => model.providerID === "custom"),
          schedule: Schedule.spaced("10 millis"),
        }),
        Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.die(new Error("model never loaded")) }),
      )
      const session = yield* opencode.sessions.create({ agent: sdk.Agent.ID.make("build"), location })
      yield* opencode.sessions.prompt({ sessionID: session.id, text: "Make the api pipe flow at 42" })
      // The main agent's last words arrive only after the run, its checks and its verifier have finished.
      yield* opencode.sessions.context({ sessionID: session.id }).pipe(
        Effect.repeat({
          until: (context) => JSON.stringify(context).includes("The pipe in api now flows at 42."),
          schedule: Schedule.spaced("50 millis"),
        }),
        Effect.timeoutOrElse({ duration: "60 seconds", orElse: () => Effect.die(new Error("the main agent never replied")) }),
      )
      const runs = yield* opencode.experimental.orchestration.runs({ sessionID: session.id, location })

      expect(yield* Effect.promise(() => Bun.file(path.join(other.path, "src/pipe.ts")).text())).toBe(
        "export const flow = 42\n",
      )
      expect(yield* Effect.promise(() => Bun.file(path.join(caller.path, "src/pipe.ts")).text())).toBe(
        "export const flow = 0\n",
      )
      expect(runs.data.map((run) => [run.run.outcome, run.run.directory])).toEqual([["passed", other.path]])
      expect(runs.data[0]?.nodes.map((node) => node.template).toSorted()).toContain("worker")
      const roles = (yield* scripted.llm.requests()).map(role)
      expect(roles).toContain("worker")
      expect(roles).toContain("verifier")
      expect(roles.at(-1)).toBe("main")
    }).pipe(Effect.scoped),
  90_000,
)
