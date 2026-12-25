import { expect, setDefaultTimeout, test } from "bun:test"
import type { EvolutionMission, EvolutionStep } from "@opencode/client"
import { createPatientFixture } from "./fixture/app"
import { json } from "./fixture/tui-client"

// The first test pays for loading and rendering the whole TUI, which can pass 5s on a busy machine.
setDefaultTimeout(30_000)

const mission: EvolutionMission = {
  id: "evm_1",
  projectID: "prj",
  status: "draft",
  revision: 0,
  branch: "evolve-improve-terminal-session",
  contract: {
    objective: "Improve the terminal screen for session switching.",
    kind: "terminal_screen",
    request: "Improve the terminal screen for session switching.",
    scope: ["packages/tui/src"],
    requirements: ["Improve the terminal screen for session switching."],
    preserve: ["Every existing slash command keeps working."],
    affectedComponents: ["packages/tui/src"],
    acceptanceCriteria: ["A test exercises the new behaviour end to end."],
    verification: ["bun run typecheck and bun test in packages/tui"],
    migration: ["No schema change is expected."],
    securityBoundaries: ["Candidate writes stay in its worktree."],
    constraints: [],
    clarifications: [],
  },
  timeCreated: 1700000000000,
  timeUpdated: 1700000000000,
}

test("/evolve shows missions without granting authority; a request drafts a contract and authorization needs the typed branch name from the trusted interface", async () => {
  const opened: Array<Record<string, unknown>> = []
  const authorized: Array<{ readonly body: Record<string, unknown>; readonly client: string | null }> = []
  const refused: string[] = []
  await using app = await createPatientFixture({
    width: 120,
    height: 40,
    fetch: async (url, req) => {
      if (/\/mission\/(start|build|run|launch)$/.test(url.pathname)) refused.push(url.pathname)
      if (url.pathname === "/api/experimental/evolve/missions") return json({ data: [mission] })
      if (url.pathname.endsWith("/steps")) return json({ data: [] })
      if (url.pathname === "/api/experimental/evolve/mission" && req.method === "POST") {
        opened.push((await req.json()) as Record<string, unknown>)
        return json({ data: { ...mission, id: "evm_2" } })
      }
      if (url.pathname === "/api/experimental/evolve/mission/authorize") {
        authorized.push({
          body: (await req.json()) as Record<string, unknown>,
          client: req.headers.get("x-opencode-client"),
        })
        return json({ data: { ...mission, status: "authorized", revision: 1 } })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve")
  await app.waitForFrame((frame) => frame.includes("/evolve"))
  app.mockInput.pressEnter()
  await app.waitForFrame(
    (frame) => frame.includes("OPENCODE / EVOLVE") && frame.includes("evolve-improve-terminal-session"),
  )
  expect(app.captureCharFrame()).toContain("waiting for your authorization")
  expect(authorized).toHaveLength(0)

  // Keys that need a candidate name the step that comes first, and send nothing.
  expect(app.captureCharFrame()).not.toContain("run a command (u)")
  for (const key of ["s", "b", "u", "l"]) app.mockInput.pressKey(key)
  await app.waitForFrame((frame) => frame.split("Not authorized yet: press a").length > 2)
  expect(app.captureCharFrame()).not.toContain("Enter Submit")
  expect(refused).toEqual([])

  app.mockInput.pressKey("n")
  await app.waitForFrame((frame) => frame.includes("Enter Submit"))
  await app.renderOnce()
  await app.mockInput.typeText("Add a provider for local models")
  app.mockInput.pressEnter()
  await app.waitForFrame(() => opened.length === 1)
  expect(opened[0]).toMatchObject({ request: "Add a provider for local models" })

  app.mockInput.pressKey("a")
  await app.waitForFrame((frame) => frame.includes("Enter Submit"))
  await app.renderOnce()
  await app.mockInput.typeText("evolve-improve-terminal-session")
  app.mockInput.pressEnter()
  await app.waitForFrame(() => authorized.length === 1)
  expect(authorized[0]?.body).toMatchObject({
    id: "evm_1",
    confirmation: "evolve-improve-terminal-session",
    revision: 0,
  })
  expect(authorized[0]?.client).toBe("tui")
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("OPENCODE / EVOLVE"))
})

test("/evolve <description> opens the request with it typed in, and a description typed at the authorize prompt becomes a request instead of a refusal", async () => {
  const opened: Array<Record<string, unknown>> = []
  const authorized: string[] = []
  const discarded: Array<{ readonly body: unknown; readonly client: string | null }> = []
  await using app = await createPatientFixture({
    width: 120,
    height: 40,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/evolve/missions") return json({ data: [discarded.length > 0 ? { ...mission, status: "cancelled" } : mission] })
      if (url.pathname.endsWith("/steps")) return json({ data: [] })
      if (url.pathname === "/api/experimental/evolve/mission/authorize") authorized.push(url.pathname)
      if (url.pathname === "/api/experimental/evolve/mission/cancel") {
        discarded.push({ body: await req.json(), client: req.headers.get("x-opencode-client") })
        return json({ data: { ...mission, status: "cancelled" } })
      }
      if (url.pathname === "/api/experimental/evolve/mission" && req.method === "POST") {
        opened.push((await req.json()) as Record<string, unknown>)
        return json({ data: { ...mission, id: "evm_2" } })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve Add a clock")
  await app.waitForFrame((frame) => frame.includes("/evolve Add a clock"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("Describe the upgrade") && frame.includes("Add a clock"))
  expect(opened).toHaveLength(0)
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => opened.length === 1 && !frame.includes("Enter Submit"))
  expect(opened[0]).toMatchObject({ request: "Add a clock" })

  app.mockInput.pressKey("a")
  await app.waitForFrame((frame) => frame.includes("to give this mission candidate-write authority"))
  await app.mockInput.typeText("make the clock blue")
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("Describe the upgrade") && frame.includes("make the clock blue"))
  expect(authorized).toHaveLength(0)
  expect(opened).toHaveLength(1)
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => opened.length === 2 && !frame.includes("Enter Submit"))
  expect(opened[1]).toMatchObject({ request: "make the clock blue" })

  // Every footer hint is a button: discarding opens its confirmation, Esc leaves it.
  const click = async (hint: string) => {
    const rows = app.captureCharFrame().split("\n")
    const row = rows.findIndex((line) => line.includes(hint))
    await app.mockMouse.click(rows[row]!.indexOf(hint) + 1, row)
  }
  await click("Develop")
  await app.waitForFrame((frame) => frame.includes("requirements"))
  await click("Overview")
  await app.waitForFrame((frame) => frame.includes("Live candidate output"))
  await click("n New")
  await app.waitForFrame((frame) => frame.includes("Describe the upgrade"))
  await click("Esc Cancel")
  await app.waitForFrame((frame) => !frame.includes("Describe the upgrade"))
  // A draft is discarded by pressing Delete (or Backspace) twice, and then leaves the list.
  await click("x/Del Discard")
  await app.waitForFrame((frame) => frame.includes("Press Delete again to discard"))
  expect(discarded).toHaveLength(0)
  app.mockInput.pressBackspace()
  await app.waitForFrame((frame) => discarded.length === 1 && frame.includes("0 mission(s)"))
  expect(discarded[0]).toEqual({ body: { id: "evm_1" }, client: "tui" })
  app.mockInput.pressKey("n")
  await app.waitForFrame((frame) => frame.includes("Describe the upgrade"))
  // In a short window the box being typed in stays on screen.
  app.resize(100, 30)
  await app.mockInput.typeText("still visible")
  await app.waitForFrame((frame) => frame.includes("still visible") && frame.includes("Enter Submit"))
})

test("/evolve shows the commands the candidate's agent runs while it develops", async () => {
  const developing: EvolutionMission = {
    ...mission,
    status: "developing",
    candidate: { source: "/c/source" } as EvolutionMission["candidate"],
  }
  const asked: string[] = []
  await using app = await createPatientFixture({
    width: 140,
    height: 50,
    fetch: async (url) => {
      if (url.pathname === "/api/experimental/evolve/missions") return json({ data: [developing] })
      if (url.pathname.endsWith("/steps"))
        return json({
          data: [{ missionID: "evm_1", name: "failing_tests", index: 0, status: "running", attempts: 1, evidence: [], contractRevision: 0, timeUpdated: 1 }],
        })
      if (url.pathname === "/api/session" && url.searchParams.get("directory") === "/c/source") {
        const session = { projectID: "prj", cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 1, updated: 1 }, title: "t", location: { directory: "/c/source" } }
        return json({
          data: [{ ...session, id: "ses_other" }, { ...session, id: "ses_dev", metadata: { evolution_mission: "evm_1" } }],
          cursor: {},
        })
      }
      if (/^\/api\/session\/ses_\w+\/message$/.test(url.pathname)) {
        asked.push(url.pathname)
        return json({
          data: [
            {
              id: "msg_1",
              type: "assistant",
              agent: "build",
              model: { id: "m", providerID: "p" },
              time: { created: 1 },
              content: [{ type: "tool", id: "c1", name: "shell", time: { created: 1 }, state: { status: "running", input: { command: "bun test clock" }, content: [] } }],
            },
          ],
          cursor: {},
        })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve status")
  await app.waitForFrame((frame) => frame.includes("/evolve status"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("✱ $ bun test clock") && frame.includes("failing tests is running"), {
    maxPasses: 120,
  })
  expect(new Set(asked)).toEqual(new Set(["/api/session/ses_dev/message"]))
})

test("/evolve shows a mission's development steps, and starting or steering it is sent from the trusted interface", async () => {
  const blocked: EvolutionMission = {
    ...mission,
    status: "blocked",
    revision: 6,
    reason: "blocked: the same failure remains after a change of strategy",
    contractRevision: 1,
  }
  const step = (
    name: EvolutionStep["name"],
    status: EvolutionStep["status"],
    summary: string,
    attempts = 1,
  ): EvolutionStep => ({
    missionID: "evm_1",
    name,
    index: 0,
    status,
    attempts,
    summary,
    evidence: [],
    contractRevision: 1,
    timeUpdated: 1700000000000,
  })
  const started: Array<{ readonly body: Record<string, unknown>; readonly client: string | null }> = []
  const steered: Array<{ readonly body: Record<string, unknown>; readonly client: string | null }> = []
  await using app = await createPatientFixture({
    width: 140,
    height: 50,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/evolve/missions") return json({ data: [blocked] })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/steps")
        return json({
          data: [
            step("baseline", "passed", "1 of 2 checks pass on the pinned stable base"),
            step("focused_tests", "failed", "0/1 test checks pass", 3),
          ],
        })
      if (url.pathname === "/api/experimental/evolve/mission/start") {
        started.push({
          body: (await req.json()) as Record<string, unknown>,
          client: req.headers.get("x-opencode-client"),
        })
        return json({ data: { ...blocked, status: "developing" } })
      }
      if (url.pathname === "/api/experimental/evolve/mission/steer") {
        steered.push({
          body: (await req.json()) as Record<string, unknown>,
          client: req.headers.get("x-opencode-client"),
        })
        return json({ data: blocked })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve")
  await app.waitForFrame((frame) => frame.includes("/evolve"))
  app.mockInput.pressEnter()
  // `§12.6`: Overview shows the stable and candidate panes, the stages derived from the steps, and why merging is blocked.
  await app.waitForFrame(
    (frame) => frame.includes("Development stages") && frame.includes("✗ Implement") && frame.includes("v0-test"),
  )
  const overview = app.captureCharFrame()
  expect(overview).toContain("STABLE")
  expect(overview).toContain("v0-test · Running")
  expect(overview).toContain("CANDIDATE")
  expect(overview).toContain("Candidate: blocked")
  expect(overview).toContain("Merge blocked: the candidate has not been verified")
  expect(overview).toContain("Overview")
  expect(overview).toContain("Releases")
  // The task workflow is in Develop.
  app.mockInput.pressTab()
  await app.waitForFrame((frame) => frame.includes("focused tests") && frame.includes("×3"))
  const frame = app.captureCharFrame()
  expect(frame).toContain("blocked: needs you")
  expect(frame).toContain("✓ baseline · 1 of 2 checks pass")
  expect(frame).toContain("contract revision 1")

  app.mockInput.pressKey("s")
  await app.waitForFrame(() => started.length === 1)
  expect(started[0]).toEqual({ body: { id: "evm_1" }, client: "tui" })

  app.mockInput.pressKey("e")
  await app.waitForFrame((frame) => frame.includes("Enter Submit"))
  await app.renderOnce()
  await app.mockInput.typeText("Log the timeout reason")
  app.mockInput.pressEnter()
  await app.waitForFrame(() => steered.length === 1)
  expect(steered[0]?.client).toBe("tui")
  expect(steered[0]?.body).toMatchObject({
    id: "evm_1",
    requirements: ["Improve the terminal screen for session switching.", "Log the timeout reason"],
  })
})

test("/evolve shows diagnostics and the Reset & Pull Latest preview from the backend, and sends sync and one-off runs from the trusted interface", async () => {
  const paused: EvolutionMission = {
    ...mission,
    status: "paused",
    revision: 9,
    pins: undefined,
    candidate: { source: "/c/source" } as EvolutionMission["candidate"],
  }
  const synced: Array<{ readonly body: Record<string, unknown>; readonly client: string | null }> = []
  const ran: Array<{ readonly body: Record<string, unknown>; readonly client: string | null }> = []
  await using app = await createPatientFixture({
    width: 160,
    height: 60,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/evolve/missions") return json({ data: [paused] })
      if (url.pathname.endsWith("/steps")) return json({ data: [] })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/diagnostics")
        return json({
          data: [
            { check: "authority", ok: false, detail: "no live authorization", remedy: "authorize the mission again" },
            { check: "worktree", ok: true, detail: "/c/source" },
          ],
        })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/sync")
        return json({
          data: {
            branch: mission.branch,
            source: "dev-merge",
            current: "a".repeat(40),
            proposed: "b".repeat(40),
            upToDate: false,
            ahead: 1,
            behind: 2,
            modified: ["notes.md"],
            untracked: [],
            conflicting: [],
            incoming: ["packages/core/src/x.ts"],
            effects: {
              merge: "Keeps the candidate's 1 commit(s).",
              rebase: "Replays 1 commit(s).",
              reset: "Discards 1 candidate commit(s).",
            },
          },
        })
      if (url.pathname === "/api/experimental/evolve/mission/sync") {
        synced.push({
          body: (await req.json()) as Record<string, unknown>,
          client: req.headers.get("x-opencode-client"),
        })
        return json({
          data: {
            mission: paused,
            ok: true,
            head: "b".repeat(40),
            checkpoint: "cp_1",
            message: "merge onto dev-merge done",
            conflicts: [],
          },
        })
      }
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/runtime")
        return json({ data: { state: "not_launched", log: "" } })
      if (url.pathname === "/api/experimental/evolve/mission/run") {
        ran.push({ body: (await req.json()) as Record<string, unknown>, client: req.headers.get("x-opencode-client") })
        return json({
          data: {
            command: "bun run packages/cli/src/index.ts '--version'",
            cwd: "/c/source",
            exit: 0,
            durationMs: 12,
            output: "candidate 9.9.9",
          },
        })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve")
  await app.waitForFrame((frame) => frame.includes("/evolve"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("paused: resume to continue"))

  app.mockInput.pressKey("5")
  await app.waitForFrame((frame) => frame.includes("✗ authority: no live authorization → authorize the mission again"))

  app.mockInput.pressKey("y")
  await app.waitForFrame(
    (frame) => frame.includes("2 new commit(s)") && frame.includes("reset: Discards 1 candidate commit(s)."),
  )
  await app.mockInput.typeText("merge")
  app.mockInput.pressEnter()
  await app.waitForFrame(() => synced.length === 1)
  expect(synced[0]).toEqual({ body: { id: "evm_1", strategy: "merge", proposed: "b".repeat(40) }, client: "tui" })

  app.mockInput.pressKey("u")
  await app.waitForFrame((frame) => frame.includes("Enter Submit"))
  await app.renderOnce()
  await app.mockInput.typeText("--version")
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("candidate 9.9.9"))
  expect(ran[0]).toEqual({ body: { id: "evm_1", args: ["--version"], credentials: [] }, client: "tui" })
})

test("one-off candidate arguments honour quotes and never go through a shell", async () => {
  const { splitArgs } = await import("../src/feature-plugins/system/evolution")
  expect(splitArgs(`run "hello world" --model 'a b' x`)).toEqual(["run", "hello world", "--model", "a b", "x"])
})

test("/evolve starts a verification from the trusted interface and shows the report with stale marking", async () => {
  const verifyCalls: Array<string | null> = []
  await using app = await createPatientFixture({
    width: 160,
    height: 60,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/evolve/missions")
        return json({ data: [{ ...mission, status: "awaiting_approval", candidate: { source: "/c/source" } as EvolutionMission["candidate"] }] })
      if (url.pathname.endsWith("/steps")) return json({ data: [] })
      if (url.pathname === "/api/experimental/evolve/mission/verify") {
        verifyCalls.push(req.headers.get("x-opencode-client"))
        return json({ data: { ...mission, status: "awaiting_approval" } })
      }
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/verification")
        return json({
          data: {
            missionID: "evm_1",
            commit: "c".repeat(40),
            tree: "d".repeat(40),
            base: "e".repeat(40),
            contractRevision: 0,
            buildHash: "f".repeat(64),
            environment: { bun: "1.4.5" },
            status: "failed",
            fresh: false,
            startedAt: 1,
            finishedAt: 2,
            checks: [
              { category: "tests", status: "passed", summary: "1/1 test suites pass", details: [], evidence: [] },
              {
                category: "protocol",
                status: "failed",
                summary: "1 operation(s) removed: existing clients would break",
                details: ["removed POST /b"],
                evidence: [],
              },
            ],
          },
        })
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve")
  await app.waitForFrame((frame) => frame.includes("/evolve"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("waiting for your promotion approval"))
  app.mockInput.pressKey("v")
  await app.waitForFrame(
    (frame) => frame.includes("verification failed") && frame.includes("stale: the candidate changed since"),
  )
  expect(verifyCalls).toEqual(["tui"])
  expect(app.captureCharFrame()).toContain("✗ protocol: 1 operation(s) removed")
})

test("/evolve approves a verified candidate for release from the trusted interface, bound to the commit and base it previews, and shows the release", async () => {
  const approveCalls: Array<{ readonly client: string | null; readonly body: unknown }> = []
  await using app = await createPatientFixture({
    width: 160,
    height: 60,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/evolve/missions")
        return json({ data: [{ ...mission, status: "awaiting_approval" }] })
      if (url.pathname.endsWith("/steps")) return json({ data: [] })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/release-preview")
        return json({
          data: {
            missionID: "evm_1",
            candidateCommit: "a".repeat(40),
            candidateTree: "b".repeat(40),
            targetBranch: "dev-merge",
            expectedBase: "c".repeat(40),
            migrationPlan: [],
            changedFiles: ["packages/tui/src/app.tsx"],
            refusals: [],
          },
        })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/releases")
        return json({
          data:
            approveCalls.length === 0
              ? []
              : [
                  {
                    id: "rel_1",
                    missionID: "evm_1",
                    status: "waiting_safe_point",
                    approval: {
                      candidateCommit: "a".repeat(40),
                      candidateTree: "b".repeat(40),
                      targetBranch: "dev-merge",
                      expectedBase: "c".repeat(40),
                      buildHash: "h",
                      migrationPlan: [],
                      operation: "merge_and_activate",
                      digest: "d".repeat(64),
                      approvedAt: 1,
                    },
                    base: "c".repeat(40),
                    mergedCommit: "e".repeat(40),
                    gates: [],
                    health: [],
                    blockers: ['session "refactor" is still working'],
                    reconciliations: 0,
                    progress: [
                      {
                        step: "waiting_safe_point",
                        at: 2,
                        detail: "waiting until no session is working and no operation is running",
                      },
                    ],
                    timeCreated: 1,
                    timeUpdated: 2,
                  },
                ],
        })
      if (url.pathname === "/api/experimental/evolve/mission/approve") {
        approveCalls.push({ client: req.headers.get("x-opencode-client"), body: await req.json() })
        return json({
          data: {
            id: "rel_1",
            missionID: "evm_1",
            status: "approved",
            approval: {
              candidateCommit: "a".repeat(40),
              candidateTree: "b".repeat(40),
              targetBranch: "dev-merge",
              expectedBase: "c".repeat(40),
              buildHash: "h",
              migrationPlan: [],
              operation: "merge_and_activate",
              digest: "d".repeat(64),
              approvedAt: 1,
            },
            base: "c".repeat(40),
            gates: [],
            health: [],
            blockers: [],
            reconciliations: 0,
            progress: [],
            timeCreated: 1,
            timeUpdated: 1,
          },
        })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve")
  await app.waitForFrame((frame) => frame.includes("/evolve"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("waiting for your promotion approval"))
  app.mockInput.pressKey("a")
  await app.waitForFrame(
    (frame) => frame.includes("ready to approve") && frame.includes("to approve this exact candidate commit"),
  )
  await app.mockInput.typeText(mission.branch)
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("release rel_1") && frame.includes("waiting: session"))
  expect(approveCalls).toEqual([
    {
      client: "tui",
      body: {
        id: "evm_1",
        confirmation: mission.branch,
        candidateCommit: "a".repeat(40),
        expectedBase: "c".repeat(40),
      },
    },
  ])
})

test("/evolve history lists retained releases and a rollback is previewed, then sent from the trusted interface with the typed release id", async () => {
  const rollbackCalls: Array<{ readonly client: string | null; readonly body: unknown }> = []
  const manifest = (id: string, status: string) => ({
    id,
    missionID: "evm_1",
    sourceCommit: (id === "rel_1" ? "1" : "2").repeat(40),
    sourceTree: "t".repeat(40),
    executable: { kind: "source", folder: `/r/${id}/stage`, entry: "packages/cli/src/index.ts", hash: "h" },
    assets: { files: 10, hash: "t".repeat(40) },
    provenance: {
      candidateCommit: "c".repeat(40),
      base: "b".repeat(40),
      approvedAt: 1,
      builder: { bun: "1.4.5" },
      gatesDigest: "g",
    },
    dependencies: { lockHash: "l", packages: {} },
    protocolHash: "p",
    schemaVersion: "20990102000000_note",
    migrations: ["20990102000000_note"],
    config: {},
    gates: [],
    health: [],
    activations: [
      {
        at: 1,
        action: status === "current" ? "activated" : "superseded",
        detail: status === "current" ? "activated by rel_2 (supervisor)" : "replaced by rel_2",
      },
    ],
    status,
    signature: "s",
  })
  await using app = await createPatientFixture({
    width: 160,
    height: 60,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/evolve/missions")
        return json({ data: [{ ...mission, status: "promoted" }] })
      if (url.pathname.endsWith("/steps")) return json({ data: [] })
      if (url.pathname === "/api/experimental/evolve/history")
        return json({
          data: [
            { manifest: manifest("rel_2", "current"), intact: true },
            { manifest: manifest("rel_1", "retained"), intact: true },
          ],
        })
      if (url.pathname === "/api/experimental/evolve/release/rel_1/rollback-preview")
        return json({
          data: {
            releaseID: "rel_1",
            sourceCommit: "1".repeat(40),
            compatible: true,
            problems: [],
            newerMigrations: [],
            configConflicts: ["/home/me/.config/opencode/opencode.json"],
          },
        })
      if (url.pathname === "/api/experimental/evolve/rollback") {
        rollbackCalls.push({ client: req.headers.get("x-opencode-client"), body: await req.json() })
        return json({
          data: {
            id: "rel_3",
            missionID: "evm_1",
            status: "approved",
            approval: {
              candidateCommit: "1".repeat(40),
              candidateTree: "t".repeat(40),
              targetBranch: "dev-merge",
              expectedBase: "2".repeat(40),
              buildHash: "h",
              migrationPlan: [],
              operation: "rollback",
              digest: "d".repeat(64),
              approvedAt: 1,
            },
            base: "2".repeat(40),
            gates: [],
            health: [],
            blockers: [],
            reconciliations: 0,
            rollbackOf: "rel_1",
            progress: [],
            timeCreated: 1,
            timeUpdated: 1,
          },
        })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve")
  await app.waitForFrame((frame) => frame.includes("/evolve"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("running as the stable harness"))
  app.mockInput.pressKey("9")
  await app.waitForFrame((frame) => frame.includes("rel_2 · current") && frame.includes("rel_1 · retained"))
  app.mockInput.pressKey("d")
  await app.waitForFrame((frame) => frame.includes("Type the id of the retained release"))
  await app.mockInput.typeText("rel_1")
  app.mockInput.pressEnter()
  for (let tries = 0; tries < 100 && rollbackCalls.length === 0; tries++) await Bun.sleep(20)
  expect(rollbackCalls).toEqual([
    { client: "tui", body: { releaseID: "rel_1", confirmation: "rel_1", restoreConfig: false } },
  ])
})

test("§12.6 /evolve sections show stable-against-candidate checks and failed gate output, attach needs a running candidate, and discarding needs a typed confirmation from the trusted interface", async () => {
  const cancelled: Array<{ readonly body: Record<string, unknown>; readonly client: string | null }> = []
  const candidate: EvolutionMission = {
    ...mission,
    status: "candidate_ready",
    candidate: { source: "/c/source" } as EvolutionMission["candidate"],
  }
  await using app = await createPatientFixture({
    width: 160,
    height: 60,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/evolve/missions") return json({ data: [candidate] })
      if (url.pathname.endsWith("/steps")) return json({ data: [] })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/changes")
        return json({
          data: {
            base: "a".repeat(40),
            head: "b".repeat(40),
            files: [{ status: "M", file: "packages/tui/src/app.tsx" }],
            stat: " 1 file changed, 3 insertions(+)",
            diff: "+x",
            truncated: false,
          },
        })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/verification")
        return json({
          data: {
            missionID: "evm_1",
            commit: "c".repeat(40),
            tree: "t".repeat(40),
            status: "failed",
            fresh: true,
            startedAt: 1,
            finishedAt: 2,
            checks: [
              {
                category: "performance",
                status: "passed",
                summary: "candidate starts in 410 ms, stable in 400 ms",
                details: [],
                evidence: [],
              },
              {
                category: "tests",
                status: "failed",
                summary: "0/1 test suites pass",
                details: ["packages/tui: 1 failing"],
                evidence: [
                  {
                    command: "bun test",
                    cwd: "/c/source/packages/tui",
                    exit: 1,
                    durationMs: 900,
                    output: "expect(received).toBe(expected)\nboom line",
                  },
                ],
              },
            ],
          },
        })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/release-preview")
        return json({
          data: {
            missionID: "evm_1",
            candidateCommit: "",
            candidateTree: "",
            targetBranch: "dev-merge",
            expectedBase: "",
            migrationPlan: [],
            changedFiles: [],
            refusals: [
              "the mission is candidate_ready; approval needs a candidate awaiting approval",
              "the latest verification failed",
            ],
          },
        })
      if (url.pathname === "/api/experimental/evolve/mission/cancel") {
        cancelled.push({
          body: (await req.json()) as Record<string, unknown>,
          client: req.headers.get("x-opencode-client"),
        })
        return json({ data: { ...candidate, status: "cancelled" } })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve")
  await app.waitForFrame((frame) => frame.includes("/evolve"))
  app.mockInput.pressEnter()
  await app.waitForFrame(
    (frame) => frame.includes("Candidate: ready to develop") && frame.includes("the latest verification failed"),
  )
  expect(app.captureCharFrame()).toContain("Isolated worktree, process and database")

  // Tests: the failed gate shows its details and the failing command's output.
  app.mockInput.pressKey("7")
  await app.waitForFrame((frame) => frame.includes("failed gate: tests") && frame.includes("boom line"))
  expect(app.captureCharFrame()).toContain("$ bun test (exit 1, 900 ms)")

  // Compare: the comparative checks and the files that differ from stable.
  app.mockInput.pressTab()
  await app.waitForFrame(
    (frame) =>
      frame.includes("stable against candidate") && frame.includes("✓ performance: candidate starts in 410 ms"),
  )
  expect(app.captureCharFrame()).toContain("1 file(s) differ from stable")
  expect(app.captureCharFrame()).not.toContain("✗ tests")

  // Attaching needs a running candidate.
  app.mockInput.pressKey("i")
  await app.waitForFrame((frame) => frame.includes("The candidate is not running"))

  // Discard shows what happens and refuses anything but the branch name.
  app.mockInput.pressKey("x")
  await app.waitForFrame(
    (frame) => frame.includes("CONFIRM DISCARD CANDIDATE") && frame.includes("Its worktree is kept"),
  )
  await app.renderOnce()
  await app.mockInput.typeText("yes")
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("-session exactly to"))
  expect(cancelled).toHaveLength(0)
  // The confirmation stays open with what was typed; Esc leaves it and x opens it afresh.
  app.mockInput.pressEscape()
  await app.waitForFrame((frame) => !frame.includes("CONFIRM DISCARD CANDIDATE"))
  app.mockInput.pressKey("x")
  await app.waitForFrame((frame) => frame.includes("Enter Submit"))
  await app.renderOnce()
  await app.mockInput.typeText(mission.branch)
  app.mockInput.pressEnter()
  await app.waitForFrame(() => cancelled.length === 1)
  expect(cancelled[0]).toEqual({ body: { id: "evm_1" }, client: "tui" })
})

test("§12.6 /evolve refuses to discard a releasing mission, abandons its release only after the typed release id, and attach reports a closed terminal", async () => {
  const cancelled: Array<unknown> = []
  const abandoned: Array<{ readonly body: Record<string, unknown>; readonly client: string | null }> = []
  const runtime = { ptyID: "pty_gone", sessionID: "ses_candidate", startedAt: 1, credentials: ["OPENAI_API_KEY"] }
  const promoting: EvolutionMission = { ...mission, status: "promoting", runtime }
  const release = {
    id: "rel_9",
    missionID: "evm_1",
    status: "approved",
    approval: {
      candidateCommit: "1".repeat(40),
      candidateTree: "t".repeat(40),
      targetBranch: "dev-merge",
      expectedBase: "2".repeat(40),
      buildHash: "h",
      migrationPlan: [],
      operation: "release",
      digest: "d".repeat(64),
      approvedAt: 1,
    },
    base: "2".repeat(40),
    gates: [],
    health: [],
    blockers: [],
    reconciliations: 0,
    progress: [],
    timeCreated: 1,
    timeUpdated: 1,
  }
  await using app = await createPatientFixture({
    width: 160,
    height: 60,
    fetch: async (url, req) => {
      if (url.pathname === "/api/experimental/evolve/missions") return json({ data: [promoting] })
      if (url.pathname.endsWith("/steps")) return json({ data: [] })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/runtime")
        return json({ data: { state: "running", runtime, log: "candidate ready on :4097" } })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/releases") return json({ data: [release] })
      if (url.pathname === "/api/experimental/session/ses_candidate/terminal") return json({ data: [] })
      if (url.pathname === "/api/experimental/evolve/mission/cancel") {
        cancelled.push(await req.json())
        return json({ data: promoting })
      }
      if (url.pathname === "/api/experimental/evolve/release/abandon") {
        abandoned.push({
          body: (await req.json()) as Record<string, unknown>,
          client: req.headers.get("x-opencode-client"),
        })
        return json({ data: { ...release, status: "failed", reason: "abandoned by the person" } })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve")
  await app.waitForFrame((frame) => frame.includes("/evolve"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("Candidate: releasing") && frame.includes("◐ Promote · approved"))
  expect(app.captureCharFrame()).toContain("candidate ready on :4097")

  app.mockInput.pressKey("x")
  await app.waitForFrame((frame) => frame.includes("abandon the release with"))
  expect(cancelled).toHaveLength(0)

  app.mockInput.pressKey("i")
  await app.waitForFrame((frame) => frame.includes("no longer open"))

  app.mockInput.pressKey("z")
  await app.waitForFrame(
    (frame) => frame.includes("CONFIRM ABANDON RELEASE") && frame.includes("release rel_9 is approved"),
  )
  await app.renderOnce()
  await app.mockInput.typeText("rel_9")
  app.mockInput.pressEnter()
  await app.waitForFrame(() => abandoned.length === 1)
  expect(abandoned[0]).toEqual({ body: { id: "rel_9" }, client: "tui" })
})

test("§12.6 /evolve throttles its reads: a burst of refreshes re-reads the candidate summary a couple of times, not once per event", async () => {
  const counts = { missions: 0, runtime: 0 }
  await using app = await createPatientFixture({
    width: 160,
    height: 60,
    fetch: async (url) => {
      if (url.pathname === "/api/experimental/evolve/missions") {
        counts.missions++
        return json({ data: [{ ...mission, status: "developing" }] })
      }
      if (url.pathname.endsWith("/steps")) return json({ data: [] })
      if (url.pathname === "/api/experimental/evolve/mission/evm_1/runtime") {
        counts.runtime++
        return json({ data: { state: "not_launched", log: "" } })
      }
      return undefined
    },
  })
  await app.ready
  await app.waitForFrame((frame) => frame.includes("commands"))
  await app.mockInput.typeText("/evolve")
  await app.waitForFrame((frame) => frame.includes("/evolve"))
  app.mockInput.pressEnter()
  await app.waitForFrame((frame) => frame.includes("Candidate: developing") && frame.includes("v0-test"))
  await Bun.sleep(600)
  const before = { ...counts }
  // A burst of refreshes (r, the same path as a burst of evolution events) within a few hundred milliseconds.
  for (const _ of Array.from({ length: 12 })) app.mockInput.pressKey("r")
  await app.waitForFrame(() => counts.missions >= before.missions + 6)
  await Bun.sleep(1000)
  // Every refresh re-reads the mission list, but the summary is read at most about twice for the whole burst.
  expect(counts.runtime - before.runtime).toBeGreaterThanOrEqual(1)
  expect(counts.runtime - before.runtime).toBeLessThanOrEqual(3)
})
