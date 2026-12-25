import { describe, expect } from "bun:test"
import fs from "fs"
import path from "path"
import { Orchestration } from "@opencode/schema/orchestration"
import { OrchestrationFanout } from "@opencode/core/orchestration/fanout"
import { AppProcess } from "@opencode/util/process"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Effect, Exit, Layer } from "effect"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "./lib/orchestration"
import { eventually } from "./lib/eventually"
import { SkillIsolation } from "@opencode/core/orchestration/skill-isolation"
import { executeTool, toolIdentity } from "./lib/tool"

const it = testEffect(Layer.empty)

/** Keel's home for the test: a directory of its own, named in KEEL_HOME, restored afterwards. */
const keelHome = Effect.gen(function* () {
  const dir = yield* tmpdirScoped()
  const home = path.join(dir.path, "keelhome")
  fs.mkdirSync(path.join(home, "vault", "approved"), { recursive: true })
  fs.writeFileSync(path.join(home, "keel.db"), "registry")
  const before = process.env.KEEL_HOME
  process.env.KEEL_HOME = home
  yield* Effect.addFinalizer(() => Effect.sync(() => (before === undefined ? delete process.env.KEEL_HOME : (process.env.KEEL_HOME = before))))
  return home
})

describe("the Keel plugin gates every session and tool at execution", () => {
  it.live("the main agent and a worker are both refused, and nothing is written", () =>
    Effect.gen(function* () {
      const home = yield* keelHome
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      const node = yield* h.sessions.create({ id: Orchestration.nodeSessionID(), parentID: h.caller.id, agent: toolIdentity.agent, model: h.caller.model! })
      const call = (sessionID: typeof node.id, name: string, input: Record<string, unknown>) =>
        executeTool(h.tools, { sessionID, ...toolIdentity, call: { type: "tool-call" as const, id: `${name}-${Math.random()}`, name, input } })
      for (const sessionID of [h.caller.id, node.id]) {
        const shell = yield* call(sessionID, "shell", { command: `echo x > ${home}/vault/approved/fake.txt` })
        expect(shell.status).toBe("error")
        expect(JSON.stringify(shell)).toContain("Keel protects")
        const relative = yield* call(sessionID, "shell", { command: `cd ${home} && rm keel.db` })
        expect(relative.status).toBe("error")
        const edit = yield* call(sessionID, "edit", { path: path.join(home, "vault", "approved", "fake.txt"), oldString: "", newString: "x" })
        expect(edit.status).toBe("error")
        expect(JSON.stringify(edit)).toContain("Keel protects")
      }
      expect(fs.existsSync(path.join(home, "vault", "approved", "fake.txt"))).toBe(false)
      expect(fs.readFileSync(path.join(home, "keel.db"), "utf8")).toBe("registry")
      // Reading what Keel keeps, and writing anywhere else, is untouched.
      expect((yield* call(node.id, "shell", { command: `cat ${home}/keel.db` })).status).toBe("completed")
      expect((yield* call(h.caller.id, "shell", { command: "echo ok > fine.txt" })).status).toBe("completed")
    }),
  )

  it.live("patch and Code Mode calls reach the same gate, including calls made from inside a script", () =>
    Effect.gen(function* () {
      const home = yield* keelHome
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      const trigger = (tool: string, input: unknown, codemode = false) =>
        h.hooks
          .trigger("tool", "execute.before", { tool, codemode, sessionID: h.caller.id, agent: toolIdentity.agent, messageID: toolIdentity.messageID, id: "c1", input } as never)
          .pipe(Effect.exit)
      const patch = (body: string) => ({ patchText: `*** Begin Patch\n${body}\n*** End Patch` })
      expect(Exit.isFailure(yield* trigger("patch", patch(`*** Delete File: ${home}/keel.db`)))).toBe(true)
      expect(Exit.isFailure(yield* trigger("patch", patch(`*** Update File: a.ts\n*** Move to: ${home}/vault/a.ts\n@@\n-a\n+b`)))).toBe(true)
      expect(Exit.isFailure(yield* trigger("execute", { code: `await Bun.write(${JSON.stringify(`${home}/keel.db`)}, "")` }))).toBe(true)
      expect(Exit.isFailure(yield* trigger("write", { path: `${home}/vault/x`, content: "x" }, true))).toBe(true)
      expect(Exit.isSuccess(yield* trigger("patch", patch("*** Add File: src/new.ts\n+export const a = 1")))).toBe(true)
      expect(Exit.isSuccess(yield* trigger("execute", { code: "return 1 + 1" }))).toBe(true)
    }),
  )

  it.live("a command gets the root session's identity, so a worker and its lead share Keel's owners", () =>
    Effect.gen(function* () {
      yield* keelHome
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      const node = yield* h.sessions.create({ id: Orchestration.nodeSessionID(), parentID: h.caller.id, agent: toolIdentity.agent, model: h.caller.model! })
      const ask = (sessionID: typeof node.id) =>
        executeTool(h.tools, { sessionID, ...toolIdentity, call: { type: "tool-call" as const, id: `env-${sessionID}`, name: "shell", input: { command: "echo \"$KEEL_HOST $KEEL_SESSION\"; echo \"admin=${KEEL_ADMIN:-no}\"" } } })
      const lead = JSON.stringify(yield* ask(h.caller.id))
      const worker = JSON.stringify(yield* ask(node.id))
      expect(lead).toContain(`opencode ${h.caller.id}`)
      expect(worker).toContain(`opencode ${h.caller.id}`)
      expect(worker).toContain("admin=no")
    }),
  )

  it.live("the main agent is told Keel's rules once; a worker gets a one-line note; nothing is added when Keel is absent", () =>
    Effect.gen(function* () {
      yield* keelHome
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      const node = yield* h.sessions.create({ id: Orchestration.nodeSessionID(), parentID: h.caller.id, agent: toolIdentity.agent, model: h.caller.model! })
      const context = (sessionID: typeof node.id) =>
        h.hooks.trigger("session", "context", { sessionID, agent: toolIdentity.agent, model: h.caller.model!, system: [], messages: [], options: {}, tools: {} as never })
      const present = Bun.which("keel") ?? process.env.KEEL_BIN
      const main = yield* context(h.caller.id)
      const worker = yield* context(node.id)
      if (!present) {
        expect(main.system.filter((part) => part.text.includes("KEEL operating layer"))).toEqual([])
        return
      }
      expect(main.system.filter((part) => part.text.includes("KEEL operating layer"))).toHaveLength(1)
      expect(worker.system.map((part) => part.text).join()).toContain("Do not open a Keel task contract")
      expect(worker.system.map((part) => part.text).join()).not.toContain("KEEL operating layer")
    }),
  )
})

describe("what the harness runs on a model's behalf", () => {
  it.live("a contract check is gated and runs under the run's Keel session; a write scope into Keel is refused at the run", () =>
    Effect.gen(function* () {
      const home = yield* keelHome
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      const proc = yield* AppProcess.Service.pipe(Effect.provide(LayerNode.compile(LayerNode.group([AppProcess.node]))))
      const refused = yield* OrchestrationFanout.shell(proc, h.workdir.path, `rm ${home}/keel.db`, "ses_x")
      expect(refused.exitCode).toBe(126)
      expect(refused.stderr).toContain("Keel protects")
      expect(fs.existsSync(path.join(home, "keel.db"))).toBe(true)
      const ran = yield* OrchestrationFanout.shell(proc, h.workdir.path, 'echo "$KEEL_HOST $KEEL_SESSION [$KEEL_ADMIN]"', "ses_x")
      expect(ran.stdout.trim()).toBe("opencode ses_x []")
      const scoped = yield* h.callRun("scope", { unverifiable: "test fixture", mission: "tidy", writeScope: ["~/.local/share/keel/**"] })
      expect(JSON.stringify(scoped)).toContain("reaches Keel")
    }),
  )
})

/**
 * A launcher that answers like `keel api`. `retrieve` blocks until the test creates the `release` file, so a test controls
 * exactly when the lookup finishes without sleeping.
 */
const fakeKeel = Effect.gen(function* () {
  const dir = yield* tmpdirScoped()
  const bin = path.join(dir.path, "keel")
  const release = path.join(dir.path, "release")
  fs.writeFileSync(
    bin,
    `#!/bin/sh
req=$(cat)
id=$(printf '%s' "$req" | sed -n 's/^{"api":"keel\\/1","id":\\([0-9]*\\).*/\\1/p')
method=$(printf '%s' "$req" | sed -n 's/.*"method":"\\([^"]*\\)".*/\\1/p')
case "$method" in
  describe) result='{"supported":["keel/1"],"runtime_version":"0.3.0","methods":{}}' ;;
  retrieve) while [ ! -e "${release}" ]; do sleep 0.02; done
    result='{"query":"q","band":"confident","results":[{"id":"skill/pdf-forms","kind":"skill","name":"pdf-forms","confident":true}]}' ;;
  activate) result='{"ok":true,"items":[{"id":"skill/pdf-forms","name":"pdf-forms","tree":"/v","skill_file":{"path":"/v/SKILL.md","sha256":"a","rel":"SKILL.md"}}],"instruction":"Read it."}' ;;
  deliver) result='{"ok":true,"id":"skill/pdf-forms","rel":"SKILL.md","sha256":"a","page":1,"pages":2,"text":"FILL FORMS CAREFULLY","next_page":2,"required":["SKILL.md"],"delivered_complete":[],"outstanding":["SKILL.md"]}' ;;
  verify) result='{"kind":"json","passed":true}' ;;
  context.restore) result='{"session":"s","active_skills":[{"id":"skill/pdf-forms"}],"owners":{},"open_tasks":[],"instruction":"Reload them."}' ;;
  *) result='{}' ;;
esac
printf '{"api":"keel/1","id":%s,"ok":true,"result":%s}' "$id" "$result"
`,
    { mode: 0o755 },
  )
  const before = process.env.KEEL_BIN
  process.env.KEEL_BIN = bin
  yield* Effect.addFinalizer(() => Effect.sync(() => (before === undefined ? delete process.env.KEEL_BIN : (process.env.KEEL_BIN = before))))
  return { release: () => fs.writeFileSync(release, "") }
})

describe("what Keel adds to a request", () => {
  const request = "please fill in the tax form from these scanned pdf pages"
  const asksFor = (h: { caller: { id: never; model?: unknown } }, text: string) =>
    ({ sessionID: h.caller.id, agent: toolIdentity.agent, model: h.caller.model!, system: [], messages: [{ role: "user", content: [{ type: "text", text }] }], options: {}, tools: {} as never }) as never

  it.live("a lookup starts when the prompt is admitted, a request never waits for it, and the hint lands after the history", () =>
    Effect.gen(function* () {
      const keel = yield* fakeKeel
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      // A new event each time: hooks edit the event they are given.
      const context = () => Effect.suspend(() => h.hooks.trigger("session", "context", asksFor(h as never, request)))
      yield* h.hooks.trigger("session", "prompt", { sessionID: h.caller.id, messageID: "msg_1", prompt: { text: request }, delivery: "steer" } as never)
      // The lookup is still blocked inside Keel: the request goes out without the hint instead of waiting for it.
      const before = yield* context()
      expect(JSON.stringify(before.messages)).not.toContain("pdf-forms")
      keel.release()
      const after = yield* eventually(context(), (event) => JSON.stringify(event.messages).includes("skill/pdf-forms"))
      // The hint is a message just before the user's own, and the system prompt is the same as when there was no hint.
      expect(after.messages.at(-1)).toMatchObject({ role: "user" })
      expect(JSON.stringify(after.messages.at(-2))).toContain("keel use skill/pdf-forms")
      expect(after.system.map((part) => part.text)).toEqual(before.system.map((part) => part.text))
    }),
  )

  it.live("with keel_tools a confident vault skill is opened for the request and its text replaces the hint (K3)", () =>
    Effect.gen(function* () {
      const keel = yield* fakeKeel
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" }, flags: { keel_tools: true } })
      const context = () => Effect.suspend(() => h.hooks.trigger("session", "context", asksFor(h as never, request)))
      yield* h.hooks.trigger("session", "prompt", { sessionID: h.caller.id, messageID: "msg_1", prompt: { text: request }, delivery: "steer" } as never)
      keel.release()
      const after = yield* eventually(context(), (event) => JSON.stringify(event.messages).includes("FILL FORMS CAREFULLY"))
      const added = (after.messages.at(-2)!.content as ReadonlyArray<{ readonly text: string }>)[0]!.text
      expect(added).toContain("page 1 of 2")
      expect(added).toContain('keel.use({ id: "skill/pdf-forms"')
      expect(added).toContain("Read in full before applying it: SKILL.md")
      expect(added).not.toContain("keel use skill/pdf-forms")
      expect(after.messages.at(-1)).toMatchObject({ role: "user" })
    }),
  )

  it.live("without keel_tools the hint still only names the skill and nothing is opened", () =>
    Effect.gen(function* () {
      const keel = yield* fakeKeel
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" }, flags: { keel_tools: false } })
      const context = () => Effect.suspend(() => h.hooks.trigger("session", "context", asksFor(h as never, request)))
      yield* h.hooks.trigger("session", "prompt", { sessionID: h.caller.id, messageID: "msg_1", prompt: { text: request }, delivery: "steer" } as never)
      keel.release()
      const after = yield* eventually(context(), (event) => JSON.stringify(event.messages).includes("keel use skill/pdf-forms"))
      expect(JSON.stringify(after.messages)).not.toContain("FILL FORMS CAREFULLY")
    }),
  )

  it.live("keel.find, keel.use and keel.check are Code Mode tools over keel api, and only with the flag (K3)", () =>
    Effect.gen(function* () {
      const keel = yield* fakeKeel
      keel.release()
      const on = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" }, flags: { keel_tools: true } })
      // Code Mode tools run inside `execute`.
      const call = (h: typeof on, name: string, input: Record<string, unknown>) =>
        executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call" as const, id: `${name}-1`, name: "execute", input: { code: `return await tools.${name}(${JSON.stringify(input)})` } } })
      const found = yield* call(on, "keel.find", { query: "fill a tax form" })
      expect(found.status).toBe("completed")
      expect(JSON.stringify(found)).toContain("skill/pdf-forms")
      const used = yield* call(on, "keel.use", { id: "skill/pdf-forms" })
      expect(JSON.stringify(used)).toContain("FILL FORMS CAREFULLY")
      expect(JSON.stringify(used)).toMatch(/nextPage\\+":2/)
      expect(JSON.stringify(yield* call(on, "keel.check", { kind: "json", target: "x.json" }))).toContain("passed")

      const off = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      expect(JSON.stringify(yield* call(off, "keel.find", { query: "q" }))).toContain("Unknown tool 'keel.find'")
    }),
  )

  it.live("the recovery digest after compaction stays until the next user message", () =>
    Effect.gen(function* () {
      yield* fakeKeel
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      const context = (text: string) => h.hooks.trigger("session", "context", asksFor(h as never, text)).pipe(Effect.map((event) => event.system.map((part) => part.text).join("\n")))
      yield* h.hooks.trigger("session", "compaction", asksFor(h as never, "ok"))
      expect(yield* context("ok")).toContain("Keel state before compaction")
      // Further steps of the same turn still carry it.
      expect(yield* context("ok")).toContain("Keel state before compaction")
      expect(yield* context("ok")).toContain("Keel state before compaction")
      expect(yield* context("now something else")).not.toContain("Keel state before compaction")
    }),
  )

  it.live("a compaction that was recorded before a restart still gets its digest, and the digest is dropped from storage with the next message", () =>
    Effect.gen(function* () {
      yield* fakeKeel
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      const key = `keel.state.${h.caller.id}`
      // What a previous process left behind: compacted, digest not yet delivered. This process never saw the compaction hook.
      h.storage.set(key, { compacted: true })
      const context = (text: string) => h.hooks.trigger("session", "context", asksFor(h as never, text)).pipe(Effect.map((event) => event.system.map((part) => part.text).join("\n")))
      expect(yield* context("ok")).toContain("Keel state before compaction")
      expect(h.storage.get(key)).toMatchObject({ compacted: false, digest: { prompt: "ok" } })
      expect(yield* context("a different message")).not.toContain("Keel state before compaction")
      expect(h.storage.has(key)).toBe(false)
    }),
  )

  it.live("what Keel adds to the system prompt keeps its place whatever else is in it", () =>
    Effect.gen(function* () {
      yield* fakeKeel
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      const event = asksFor(h as never, "ok")
      yield* h.hooks.trigger("session", "compaction", event)
      const sent = yield* h.hooks.trigger("session", "context", event)
      const texts = sent.system.map((part) => part.text)
      const kernel = texts.findIndex((text) => text.includes("KEEL operating layer"))
      const digest = texts.findIndex((text) => text.includes("Keel state before compaction"))
      expect(kernel).toBeGreaterThanOrEqual(0)
      expect(digest).toBeGreaterThan(kernel)
    }),
  )
})

describe("K10: skill isolation's clash decisions become Keel's owners", () => {
  it.live("a new clash is sent to Keel as an owner.switch under the root session, once", () =>
    Effect.gen(function* () {
      yield* keelHome
      const dir = yield* tmpdirScoped()
      const log = path.join(dir.path, "requests.log")
      const bin = path.join(dir.path, "keel")
      fs.writeFileSync(
        bin,
        `#!/bin/sh
req=$(cat)
printf '%s\\n' "$req" >> ${log}
id=$(printf '%s' "$req" | sed -n 's/^{"api":"keel\\/1","id":\\([0-9]*\\).*/\\1/p')
method=$(printf '%s' "$req" | sed -n 's/.*"method":"\\([^"]*\\)".*/\\1/p')
case "$method" in
  describe) out='{"supported":["keel/1"],"runtime_version":"0.3.0","methods":{}}' ;;
  *) out='{}' ;;
esac
printf '{"api":"keel/1","id":%s,"ok":true,"result":%s}' "$id" "$out"
`,
        { mode: 0o755 },
      )
      const before = process.env.KEEL_BIN
      process.env.KEEL_BIN = bin
      yield* Effect.addFinalizer(() => Effect.sync(() => (before === undefined ? delete process.env.KEEL_BIN : (process.env.KEEL_BIN = before))))
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      const clash = { skills: ["captions-a", "captions-b"] as const, work: "writing captions", rules: ["a", "b"] as const, winner: "captions-a", reason: "scope" }
      SkillIsolation.clashes.clear()
      SkillIsolation.addClashes(h.caller.id, [clash])
      SkillIsolation.addClashes(h.caller.id, [clash])
      const requests = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter((line) => line.includes('"owner.switch"')) : [])
      yield* eventually(Effect.sync(requests), (found) => found.length > 0)
      expect(requests()).toHaveLength(1)
      const sent = JSON.parse(requests()[0]!)
      expect(sent.params).toEqual({ domain: "writing captions", id: "captions-a" })
      expect(sent.session).toContain(h.caller.id.slice(4))
      SkillIsolation.clashes.clear()
    }),
  )
})
