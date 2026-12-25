import { describe, expect, test } from "bun:test"
import path from "path"
import { TestLLM } from "@opencode/ai/testing"
import { SkillIsolation } from "@opencode/core/orchestration/skill-isolation"
import { Skill } from "@opencode/core/skill"
import { Agent } from "@opencode/core/agent"
import { AbsolutePath } from "@opencode/core/schema"
import { Effect, Layer } from "effect"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"
import { executeTool, toolIdentity } from "./lib/tool"

const it = testEffect(Layer.empty)

const skill = (id: string, description: string, extra: Partial<SkillIsolation.Active> = {}): SkillIsolation.Active => ({
  id,
  name: id.split("/").pop()!,
  description,
  source: "native",
  text: `${id} rules`,
  marker: `<skill_content name="${id.split("/").pop()}">`,
  ...extra,
})
const commit = skill("commit-style", "Write git commit messages: imperative subject line, body wrapped at 72 columns")
const commitTeam = skill("team-commit-messages", "Write git commit messages with a conventional commit prefix and a ticket reference in the subject")
const pdf = skill("pdf-tables", "Extract tables from PDF reports into spreadsheets")

describe("one owner per job (SkillClash, arXiv 2610.25064)", () => {
  test("a skill loaded again, or under both loaders, is a repeat and is not sent twice", () => {
    expect(SkillIsolation.claim([commit], { ...commit }).repeat?.id).toBe("commit-style")
    expect(SkillIsolation.claim([skill("humanizer", "x")], skill("skill/humanizer", "x", { source: "keel", text: undefined })).repeat?.id).toBe("humanizer")
  })

  test("a keel use names the skill and the read that follows fills in its text; an edited skill replaces the old text", () => {
    const named = SkillIsolation.claim([], skill("skill/humanizer", "x", { source: "keel", text: undefined, marker: undefined })).active
    const read = SkillIsolation.claim(named, skill("humanizer", "x", { source: "file", text: "WHOLE", marker: "/vault/humanizer/SKILL.md" }))
    expect(read.repeat).toBeUndefined()
    expect(read.active).toHaveLength(1)
    expect(read.active[0]).toMatchObject({ text: "WHOLE", marker: "/vault/humanizer/SKILL.md" })
    const edited = SkillIsolation.claim(read.active, skill("humanizer", "x", { text: "EDITED" }))
    expect(edited.repeat).toBeUndefined()
    expect(edited.active[0]?.text).toBe("EDITED")
  })

  test("undeclared overlap is not guessed from words: two commit-message skills load quietly, and the protocol settles them", () => {
    const claimed = SkillIsolation.claim([commit], commitTeam)
    expect(claimed.notes).toEqual([])
    expect(SkillIsolation.alike(commit, commitTeam)).toBe(false)
    const protocol = SkillIsolation.protocol(claimed.active)!
    expect(protocol).toContain("else the one listed first (loaded first), unless the user named the other")
    expect(protocol.indexOf("commit-style")).toBeLessThan(protocol.indexOf("team-commit-messages"))
  })

  test("a Keel decision domain has one owner whatever the words say; the later skill is told where it applies and how to run apart", () => {
    const a = skill("skill/a", "alpha", { domains: ["visual.system"] })
    const b = skill("skill/b", "beta", { domains: ["visual.system"] })
    const claimed = SkillIsolation.claim([a], b)
    expect(claimed.notes[0]).toContain("does the same job as `skill/a`")
    expect(claimed.notes[0]).toContain("only for what `skill/a` leaves open")
    expect(claimed.notes[0]).toContain('orchestration_run with `skills: ["skill/b"]`')
    expect(claimed.active.map((item) => item.owner)).toEqual([undefined, "skill/a"])
    expect(SkillIsolation.claim([a], skill("skill/c", "gamma", { domains: ["software"] })).notes).toEqual([])
  })

  test("there is no cap: many skills load without a word, and all are scoped", () => {
    const many = ["painting", "plumbing", "welding", "baking", "sailing", "gardening", "knitting", "fishing", "surfing", "juggling", "pottery", "origami"].map((word) => skill(`job-${word}`, `Teach ${word} lessons`))
    const active = many.reduce((all, next) => {
      const claimed = SkillIsolation.claim(all, next)
      expect(claimed.notes).toEqual([])
      return claimed.active
    }, [] as ReadonlyArray<SkillIsolation.Active>)
    expect(active).toHaveLength(12)
    const protocol = SkillIsolation.protocol(active)!
    many.forEach((item) => expect(protocol).toContain(`<skill id="${item.id}">${item.description}</skill>`))
  })

  test("the protocol names each skill's scope and the owner of a shared job", () => {
    expect(SkillIsolation.protocol([])).toBeUndefined()
    const a = skill("skill/a", "alpha", { domains: ["visual.system"] })
    const protocol = SkillIsolation.protocol(SkillIsolation.claim([a], skill("skill/b", "beta", { domains: ["visual.system"] })).active)!
    expect(protocol).toContain("governs only the work its scope below names")
    expect(protocol).toContain('<skill id="skill/b" shares_job_with="skill/a" owner="skill/a">beta</skill>')
  })

  test("a skill whose text left the conversation is put back whole; one still there is not", () => {
    const haystack = JSON.stringify([{ content: `<skill_content name="commit-style">\nrules` }])
    expect(SkillIsolation.dropped([commit, pdf], haystack).map((item) => item.id)).toEqual(["pdf-tables"])
    expect(SkillIsolation.restore(pdf)).toContain("pdf-tables rules")
    expect(SkillIsolation.named(haystack)).toEqual(["commit-style"])
  })

  test("a hint for a job already owned is not offered", () => {
    expect(SkillIsolation.owned([commit], { id: "skill/commit-style", name: "commit-style" })).toBe(true)
    expect(SkillIsolation.owned([skill("skill/a", "alpha", { domains: ["visual.system"] })], { id: "skill/b", name: "b", domains: ["visual.system"] })).toBe(true)
    expect(SkillIsolation.owned([commit], { id: "skill/video", name: "video", description: "Encode video with ffmpeg" })).toBe(false)
  })
})

describe("clashes found by reading skills side by side (SkillFusion, arXiv 2610.15481)", () => {
  const a = skill("captions-a", "Write captions", { text: "Captions are written in\nsentence case.\nKeep lines short." })
  const b = skill("captions-b", "Check captions", { text: "Captions are ALL CAPS.\nCheck timing." })
  const c = skill("pdf-x", "Read PDFs", { text: "Extract tables." })
  const answer = (winner: string) =>
    `Here: {"clashes":[{"with":"captions-a","work":"caption case","new_rule":"Captions are ALL CAPS.","loaded_rule":"Captions are written in sentence case.","winner":"${winner}","reason":"the user's video needs readable captions"}]} done`

  test("only pairs not read yet are sent, each skill whole; an edited skill is read again, a new task is not", () => {
    SkillIsolation.checked.clear()
    expect(SkillIsolation.unchecked([a], b).map((item) => item.id)).toEqual(["captions-a"])
    const prompt = SkillIsolation.checkPrompt(b, [a])
    expect(prompt).toContain("Captions are ALL CAPS.")
    expect(prompt).toContain("sentence case.")
    expect(prompt).not.toContain("<task>")
    SkillIsolation.record('{"clashes":[]}', b, [a])
    expect(SkillIsolation.unchecked([a], b)).toEqual([])
    expect(SkillIsolation.unchecked([{ ...a, text: "Captions are title case." }], b)).toHaveLength(1)
    // `Y9`: the verdict belongs to the pair of texts, not to the task it happened to be read for.
    expect(SkillIsolation.unchecked([a], b)).toEqual([])
  })

  test("an answer that is not JSON records nothing; a pair with no clash is recorded so it is not read again", () => {
    SkillIsolation.checked.clear()
    expect(SkillIsolation.record("I cannot tell.", b, [a])).toBeUndefined()
    expect(SkillIsolation.unchecked([a], b)).toHaveLength(1)
    expect(SkillIsolation.record(answer("loaded"), b, [a, c])).toEqual([
      { skills: ["captions-a", "captions-b"], work: "caption case", rules: ["Captions are written in sentence case.", "Captions are ALL CAPS."], winner: "captions-a", reason: "the user's video needs readable captions" },
    ])
    expect(SkillIsolation.unchecked([a, c], b)).toEqual([])
    expect(SkillIsolation.cached([a, c], b)).toHaveLength(1)
  })

  test("the winner is the rule that serves the task, whichever skill loaded first, and the reason is given", () => {
    SkillIsolation.checked.clear()
    const [loadedWins] = SkillIsolation.record(answer("loaded"), b, [a])!
    expect(SkillIsolation.resolve(loadedWins!)).toContain('follow `captions-a` ("Captions are written in sentence case."), not `captions-b` ("Captions are ALL CAPS."), because the user\'s video needs readable captions')
    SkillIsolation.checked.clear()
    const [newWins] = SkillIsolation.record(answer("new"), b, [a])!
    expect(newWins!.winner).toBe("captions-b")
    expect(SkillIsolation.resolve(newWins!)).toContain('follow `captions-b` ("Captions are ALL CAPS."), not `captions-a`')
    expect(SkillIsolation.protocol([a, b], [newWins!])).toContain('<clash work="caption case">follow `captions-b`')
    expect(SkillIsolation.clashNote(b, [])).toBeUndefined()
    SkillIsolation.checked.clear()
  })

  test("the losing rule is marked where it is written, across a line wrap, in the loser's text only, with nothing removed, once", () => {
    SkillIsolation.checked.clear()
    const [clash] = SkillIsolation.record(answer("new"), b, [a])!
    const marked = SkillIsolation.annotate(a.text!, [clash!], a)
    expect(marked).toContain('Captions are written in\nsentence case. [Overridden in this conversation: for caption case, follow `captions-b` instead: "Captions are ALL CAPS."]')
    expect(marked).toContain("Keep lines short.")
    expect(SkillIsolation.annotate(marked, [clash!], a)).toBe(marked)
    // The winner's own text is left alone, and an unquotable rule changes nothing.
    expect(SkillIsolation.annotate(b.text!, [clash!], b)).toBe(b.text!)
    expect(SkillIsolation.annotate(a.text!, [{ ...clash!, rules: ["not in the text at all", clash!.rules[1]] }], a)).toBe(a.text!)
    SkillIsolation.checked.clear()
  })

  test("a loosely quoted rule (two sentences stitched, markdown dropped) is still found and marked at the part that is written", () => {
    const owner = skill("humanizer", "Rewrite text", { text: "2. **Draft the rewrite.** Keep every supported claim. Where the text is generic, add a specific detail you know to be true. If a sentence needs a detail, ask." })
    const stitched = {
      skills: ["keel", "humanizer"] as const,
      work: "adding detail",
      rules: ["Add no facts the source lacks.", "Where the text is generic, add a specific detail you know to be true; in personal writing, you may add a reaction."] as const,
      winner: "keel",
      reason: "history needs accuracy",
    }
    const marked = SkillIsolation.annotate(owner.text!, [stitched], owner)
    expect(marked).toContain('add a specific detail you know to be true [Overridden in this conversation: for adding detail, follow `keel` instead: "Add no facts the source lacks."]')
    expect(marked).toContain("If a sentence needs a detail, ask.")
    const emphasis = SkillIsolation.annotate("Use **bold** headings for each section.", [{ ...stitched, rules: [stitched.rules[0], "Use bold headings for each section."] }], owner)
    expect(emphasis).toContain("[Overridden")
  })

  test("a worker is never offered the loser of a known clash, from its caller's Session or an earlier read", () => {
    SkillIsolation.checked.clear()
    SkillIsolation.clashes.clear()
    const [clash] = SkillIsolation.record(answer("loaded"), b, [a])!
    expect(SkillIsolation.losers(["captions-a", "captions-b", "pdf-x"], "any-session")).toEqual(["captions-b"])
    expect(SkillIsolation.losers(["captions-b", "pdf-x"], "any-session")).toEqual([])
    SkillIsolation.checked.clear()
    SkillIsolation.addClashes("caller", [{ ...clash!, winner: "captions-b" }])
    expect(SkillIsolation.losers(["captions-a", "captions-b"], "caller")).toEqual(["captions-a"])
    SkillIsolation.clashes.clear()
  })

  test("only new clashes reach the reporter, and a repeat does not", () => {
    SkillIsolation.checked.clear()
    SkillIsolation.clashes.clear()
    const [clash] = SkillIsolation.record(answer("loaded"), b, [a])!
    const seen: string[] = []
    SkillIsolation.reporter.current = (session, fresh) => void seen.push(`${session}:${fresh.map((item) => item.winner).join(",")}`)
    SkillIsolation.addClashes("s1", [clash!])
    SkillIsolation.addClashes("s1", [clash!])
    SkillIsolation.addClashes("s2", [])
    expect(seen).toEqual([`s1:${clash!.winner}`])
    SkillIsolation.reporter.current = undefined
    SkillIsolation.clashes.clear()
  })
})

const register = (h: Effect.Success<ReturnType<typeof orchestrationLayer>>, items: ReadonlyArray<readonly [string, string, string]>) =>
  Effect.gen(function* () {
    const skills = yield* Skill.Service.pipe(Effect.provide(h.locationContext))
    const dir = path.join(h.workdir.path, ".skills")
    yield* Effect.promise(() => Promise.all(items.map(([id]) => Bun.write(path.join(dir, id, "SKILL.md"), `# ${id}\n`))))
    yield* skills.transform((editor) =>
      items.forEach(([id, description, content]) =>
        editor.add(Skill.Info.make({ id: Skill.ID.make(id), name: Skill.Name.make(id), description, path: AbsolutePath.make(path.join(dir, id, "SKILL.md")), content })),
      ),
    )
  })

// The built-in hidden agent the check runs under; the test layer has no built-in agents.
const compactionAgent = (h: Effect.Success<ReturnType<typeof orchestrationLayer>>) =>
  Agent.Service.pipe(
    Effect.flatMap((agents) => agents.transform((editor) => editor.update(Agent.ID.make("compaction"), (item) => void (item.hidden = true)))),
    Effect.provide(h.locationContext),
  )

const COMMIT: ReadonlyArray<readonly [string, string, string]> = [
  ["commit-style", commit.description!, "COMMIT-STYLE-RULES"],
  ["team-commit-messages", commitTeam.description!, "TEAM-COMMIT-RULES"],
  ["pdf-tables", pdf.description!, "PDF-RULES"],
]

describe("isolation in the running plugin", () => {
  const context = (h: Effect.Success<ReturnType<typeof orchestrationLayer>>, messages: ReadonlyArray<unknown> = []) =>
    h.hooks.trigger("session", "context", { sessionID: h.caller.id, agent: toolIdentity.agent, model: h.caller.model!, system: [], messages: [...messages] as never, options: {}, tools: {} as never })

  it.live("loads are whole and never truncated, a repeat is not resent, and compaction loses nothing", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" }, flags: { skill_isolation: true } })
      yield* register(h, COMMIT)
      const load = (id: string) => executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call" as const, id: `s-${id}`, name: "skill", input: { id } } })
      const first = JSON.stringify(yield* load("commit-style"))
      expect(first).toContain("COMMIT-STYLE-RULES")
      expect(first).toContain('"truncated":false')
      expect(first).not.toContain("Skill isolation")
      const second = JSON.stringify(yield* load("team-commit-messages"))
      expect(second).toContain("TEAM-COMMIT-RULES")
      expect(second).toContain('"truncated":false')
      expect(JSON.stringify(yield* load("pdf-tables"))).not.toContain("Skill isolation")
      // What the model reads is `content`; `output` stays the tool's structured record.
      const again = JSON.stringify((yield* load("commit-style")).content)
      expect(again).toContain("already loaded")
      expect(again).not.toContain("COMMIT-STYLE-RULES")
      // The request below carries no messages, as after a compaction: every loaded skill comes back whole, with its scope.
      const system = (yield* context(h)).system.map((part) => part.text).join("\n")
      expect(system).toContain('<skill id="team-commit-messages">')
      expect(system).toContain("a clash listed below settles it")
      for (const rules of ["COMMIT-STYLE-RULES", "TEAM-COMMIT-RULES", "PDF-RULES"]) expect(system).toContain(rules)
    }),
  )

  it.live("reading a SKILL.md larger than one read page shows the whole file and counts as a load", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" }, flags: { skill_isolation: true } })
      const file = path.join(h.workdir.path, "library", "big", "SKILL.md")
      const body = Array.from({ length: 3_000 }, (_, index) => `rule ${index}: keep this rule`).join("\n")
      yield* Effect.promise(() => Bun.write(file, `---\nname: big-skill\ndescription: A long library skill\n---\n${body}\nLAST-RULE\n`))
      const read = JSON.stringify(yield* executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call" as const, id: "r-big", name: "read", input: { path: file } } }))
      expect(read).toContain("LAST-RULE")
      expect(read).toContain("rule 2999: keep this rule")
      expect(read).not.toContain("Continue reading with offset")
      expect((yield* context(h)).system.map((part) => part.text).join("\n")).toContain('<skill id="big-skill">A long library skill</skill>')
    }),
  )

  it.live("a skill joining others is read beside them once, without the task; the rule that serves the work wins, beside the load, in every request, and marked in the loser's own text", () =>
    Effect.gen(function* () {
      SkillIsolation.checked.clear()
      SkillIsolation.clashes.clear()
      const clash = '{"clashes":[{"with":"commit-style","work":"commit subject","new_rule":"TEAM-COMMIT-RULES","loaded_rule":"COMMIT-STYLE-RULES","winner":"new","reason":"the task asks for a ticket reference"}]}'
      const scripted = yield* scriptedLLM({ compaction: [TestLLM.text(clash, "check-1"), TestLLM.text('{"clashes":[]}', "check-2")] })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, enabled: true, settings: { dispatch: "manual" }, flags: { skill_isolation: true } })
      yield* register(h, COMMIT)
      yield* compactionAgent(h)
      const ask = { role: "user", content: [{ type: "text", text: "Write the commit for ticket OPS-12" }] }
      // A request comes first in real use; it tells the plugin the model and the task.
      yield* context(h, [ask])
      const load = (id: string) => executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call" as const, id: `c-${id}`, name: "skill", input: { id } } })
      yield* load("commit-style")
      expect(yield* scripted.llm.requests()).toHaveLength(0)
      const second = JSON.stringify((yield* load("team-commit-messages")).content)
      expect(second).toContain("TEAM-COMMIT-RULES")
      expect(second).toContain("Skill check")
      // Loaded second, but the check judged its rule fits the task: it wins, with the reason.
      expect(second).toContain("commit subject: follow `team-commit-messages`")
      expect(second).toContain("the task asks for a ticket reference")
      const requests = yield* scripted.llm.requests()
      expect(requests).toHaveLength(1)
      const sent = JSON.stringify(requests[0]?.messages)
      expect(sent).toContain("COMMIT-STYLE-RULES")
      expect(sent).toContain("TEAM-COMMIT-RULES")
      // `Y9`: the verdict is kept for every task, so the task is not part of what is asked.
      expect(sent).not.toContain("Write the commit for ticket OPS-12")
      // The check runs in a child Session that is removed, so the conversation's history is untouched.
      expect(sent).not.toContain("c-commit-style")
      expect(JSON.stringify((yield* load("pdf-tables")).content)).not.toContain("Skill check")
      expect(yield* scripted.llm.requests()).toHaveLength(2)
      yield* load("commit-style")
      expect(yield* scripted.llm.requests()).toHaveLength(2)
      // The loser's earlier load result is marked in place on the next request; the winner's is not.
      const loserResult = { role: "tool", content: [{ type: "tool-result", id: "c-commit-style", name: "skill", result: { type: "text", value: '<skill_content name="commit-style">\n# Skill: commit-style\n\nCOMMIT-STYLE-RULES\n</skill_content>' } }] }
      const winnerResult = { role: "tool", content: [{ type: "tool-result", id: "c-team", name: "skill", result: { type: "content", value: [{ type: "text", text: '<skill_content name="team-commit-messages">\nTEAM-COMMIT-RULES\n</skill_content>' }] } }] }
      const next = yield* context(h, [ask, loserResult, winnerResult])
      const messages = JSON.stringify(next.messages)
      expect(messages).toContain("COMMIT-STYLE-RULES [Overridden in this conversation: for commit subject, follow `team-commit-messages` instead")
      expect(messages.match(/Overridden/g)).toHaveLength(1)
      const system = next.system.map((part) => part.text).join("\n")
      expect(system).toContain('<clash work="commit subject">follow `team-commit-messages`')
      SkillIsolation.checked.clear()
      SkillIsolation.clashes.clear()
    }),
  )

  it.live("when the check cannot run, the load still succeeds and says so", () =>
    Effect.gen(function* () {
      SkillIsolation.checked.clear()
      const scripted = yield* scriptedLLM({ compaction: [TestLLM.text("no idea", "check-bad")] })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, enabled: true, settings: { dispatch: "manual" }, flags: { skill_isolation: true } })
      yield* register(h, COMMIT)
      yield* compactionAgent(h)
      yield* context(h)
      const load = (id: string) => executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call" as const, id: `b-${id}`, name: "skill", input: { id } } })
      yield* load("commit-style")
      const second = JSON.stringify((yield* load("team-commit-messages")).content)
      expect(second).toContain("TEAM-COMMIT-RULES")
      expect(second).toContain("could not compare")
    }),
  )

  it.live("a default skill is in every conversation whole, without a load, is never resent, and stays out of helper agents", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" }, flags: { skill_isolation: true }, defaultSkills: ["commit-style"] })
      yield* register(h, COMMIT)
      const helper = yield* h.hooks.trigger("session", "context", { sessionID: h.caller.id, agent: Agent.ID.make("title"), model: h.caller.model!, system: [], messages: [], options: {}, tools: {} as never })
      expect(helper.system.map((part) => part.text).join("\n")).not.toContain("COMMIT-STYLE-RULES")
      const system = (yield* context(h)).system.map((part) => part.text).join("\n")
      expect(system).toContain("COMMIT-STYLE-RULES")
      expect(system).toContain('<skill id="commit-style">')
      const again = JSON.stringify((yield* executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call" as const, id: "c-again", name: "skill", input: { id: "commit-style" } } })).content)
      expect(again).toContain("already loaded")
    }),
  )

  it.live("a long default skill is offered in a few lines and loads whole on demand", () =>
    Effect.gen(function* () {
      const long = `LONG-RULES ${"rule. ".repeat(2_000)}`
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" }, flags: { skill_isolation: true }, defaultSkills: ["prose-rules"] })
      yield* register(h, [["prose-rules", "Rules for writing documents", long], ...COMMIT])
      const text = (event: { system: ReadonlyArray<{ text: string }> }) => event.system.map((part) => part.text).join("\n")
      const ask = (tools: never) => h.hooks.trigger("session", "context", { sessionID: h.caller.id, agent: Agent.ID.make("build"), model: h.caller.model!, system: [], messages: [], options: {}, tools })
      const before = text(yield* ask({ skill: {} } as never))
      expect(before).not.toContain("LONG-RULES")
      expect(before).toContain("- prose-rules: Rules for writing documents")
      const loaded = JSON.stringify((yield* executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call" as const, id: "long", name: "skill", input: { id: "prose-rules" } } })).content)
      expect(loaded).toContain("LONG-RULES")
      expect(text(yield* ask({ skill: {} } as never))).not.toContain("- prose-rules: Rules")
    }),
  )

  it.live("with the flag off nothing is added", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true, settings: { dispatch: "manual" } })
      yield* register(h, COMMIT)
      const load = (id: string) => executeTool(h.tools, { sessionID: h.caller.id, ...toolIdentity, call: { type: "tool-call" as const, id: `s-${id}`, name: "skill", input: { id } } })
      yield* load("commit-style")
      expect(JSON.stringify(yield* load("team-commit-messages"))).not.toContain("Skill isolation")
      expect(JSON.stringify((yield* context(h)).system)).not.toContain("loaded_skills")
    }),
  )
})

describe("a specialist that carries one skill", () => {
  const MISSION = "Install and repair household plumbing pipes and fixtures"
  const items: ReadonlyArray<readonly [string, string, string]> = [
    ["plumbing", "Install and repair household plumbing pipes", "PLUMBING-RULES"],
    ["fixture-checklist", "Checklist for installing household fixtures and pipes", "FIXTURE-RULES"],
  ]
  const workerSystem = (extra: Record<string, unknown>) =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.toolCall("w-done", "orchestration_done", { summary: "ok" })],
        "orchestration-verifier": [TestLLM.toolCall("v-pass", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext })
      yield* register(h, items)
      const res = yield* h.callRun("iso", { unverifiable: "test fixture", mission: MISSION, writeScope: ["src/plumbing/*"], ...extra })
      const requests = yield* scripted.llm.requests()
      const worker = requests.find((request) => request.system.some((part) => part.text.includes("plumbing")) && request.model.id === "orchestration-worker")
      return { res, text: JSON.stringify(worker?.system ?? []), told: JSON.stringify(worker?.messages[0] ?? {}) }
    })

  it.live("without `skills` Keel allocates the best-fitting skill; with `skills` the one named; the rest stay in reach", () =>
    Effect.gen(function* () {
      const open = yield* workerSystem({})
      expect(open.told).toContain("Keel allocated this skill to you")
      expect(open.told).not.toContain("fixture-checklist")
      expect(open.text).toContain("<id>fixture-checklist</id>")
      const isolated = yield* workerSystem({ skills: ["plumbing"] })
      expect(isolated.res.status).toBe("completed")
      expect(isolated.told).toContain("plumbing")
      expect(isolated.told).not.toContain("fixture-checklist")
      expect(isolated.text).toContain("<id>fixture-checklist</id>")
    }),
  )

  it.live("the loser of a known clash is never allocated to a worker", () =>
    Effect.gen(function* () {
      SkillIsolation.checked.clear()
      SkillIsolation.checked.set("seeded", [
        { skills: ["plumbing", "fixture-checklist"], work: "pipe fitting order", rules: ["Fit pipes first.", "Fit fixtures first."], winner: "plumbing", reason: "the mission is pipe work" },
      ])
      const scripted = yield* scriptedLLM({
        "orchestration-worker": [TestLLM.toolCall("w-done", "orchestration_done", { summary: "ok" })],
        "orchestration-verifier": [TestLLM.toolCall("v-pass", "orchestration_verdict", { pass: true, findings: [] })],
      })
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags: { skill_isolation: true } })
      yield* register(h, items)
      yield* h.callRun("iso-clash", { unverifiable: "test fixture", mission: MISSION, writeScope: ["src/plumbing/*"] })
      const requests = yield* scripted.llm.requests()
      const worker = requests.find((request) => request.model.id === "orchestration-worker")
      const text = JSON.stringify(worker?.messages[0] ?? {})
      expect(text).toContain("plumbing")
      expect(text).not.toContain("fixture-checklist")
      SkillIsolation.checked.clear()
    }),
  )

  it.live("an unknown skill, or two that do the same job, are refused before anything runs", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { enabled: true })
      yield* register(h, items)
      const unknown = yield* h.callRun("iso-unknown", { unverifiable: "test fixture", mission: MISSION, writeScope: [], skills: ["nope"] })
      expect(JSON.stringify(unknown)).toContain("does not exist")
      const two = yield* h.callRun("iso-two", { unverifiable: "test fixture", mission: MISSION, writeScope: [], skills: ["plumbing", "plumbing"] })
      expect(JSON.stringify(two)).toContain("they do the same job")
    }),
  )
})
