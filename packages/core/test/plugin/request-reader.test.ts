import { expect, test } from "bun:test"
import { OrchestrationExecutive } from "@opencode/core/orchestration/executive"
import { KeelService } from "@opencode/core/orchestration/keel-service"
import { OrchestrationSkills } from "@opencode/core/orchestration/skills"
import { RequestReaderPlugin } from "@opencode/core/plugin/request-reader"

const mode = (prompt: string) => String(OrchestrationExecutive.plan({ prompt }).decision.mode)
const catalog = ["humanizer", "xlsx", "pptx", "frontend-design", "systematic-debugging"].map((id) => ({ id, name: id })) as never
const skills = (task: string) => OrchestrationSkills.needed({ task, catalog }).map((skill) => String(skill.id))
const answer = (value: object) => JSON.stringify({ kind: "work", parts: 1, jobs: [], agents: false, certain: false, ...value })

test("only a request the wordings do not know is read a second time", () => {
  expect(["hi", "thanks a lot", "continue", "what does this repo do", "my tests are failing pls fix", "make a budget spreadsheet and a cover letter"].map(RequestReaderPlugin.unsure)).toEqual(Array(6).fill(false))
  expect(["put my cv online", "fais une présentation et un budget pour demain", "mera login page kaam nahi kar raha"].map(RequestReaderPlugin.unsure)).toEqual(Array(3).fill(true))
})

test("the second reading decides mode and skills together, in any language", () => {
  const learn = (request: string, value: object) => OrchestrationSkills.learn(request, RequestReaderPlugin.parse(`Sure: ${answer(value)}`)!)
  const french = "fais une présentation et un tableau de budget pour demain"
  expect([mode(french), skills(french)]).toEqual(["specialized", []])
  learn(french, { parts: 2, jobs: ["slides", "spreadsheet"] })
  expect([mode(french), skills(french)]).toEqual(["orchestrated", ["xlsx", "pptx"]])
  const hindi = "mera login wala form kaam nahi kar raha"
  learn(`  ${hindi} `, { jobs: ["debugging"] })
  expect([mode(hindi), skills(hindi)]).toEqual(["specialized", []])
  learn("there better not be a single mistake in this payroll run", { certain: true })
  expect(mode("there better not be a single mistake in this payroll run")).toBe("quality_first")
  learn("reicht das schon so", { kind: "question", certain: true, jobs: ["page"] })
  expect([mode("reicht das schon so"), skills("reicht das schon so")]).toEqual(["direct", []])
})

test("a kept reading goes back to the request it was made for", () => {
  expect(RequestReaderPlugin.readRequest(["continue", "what does cart.ts do?", "put my cv on the internet", "make a budget spreadsheet"])).toBe("put my cv on the internet")
  expect(RequestReaderPlugin.readRequest(["continue", "make a budget spreadsheet"])).toBeUndefined()
})

test("an answer that is not one leaves the wordings in charge", () => {
  expect(["", "I think it is work", '{"kind":"work"}', answer({ kind: "party" })].map(RequestReaderPlugin.parse)).toEqual(Array(4).fill(undefined))
  expect(RequestReaderPlugin.parse(answer({ jobs: ["page", "cooking"] }))?.jobs).toEqual(["frontend-design"])
})

test("the craft a request needs is kept only when it is a few plain words, and an ordinary request has none", () => {
  const craft = (value: string) => RequestReaderPlugin.parse(answer({ craft: value }))?.craft
  expect([craft("helm chart"), craft(" openscad "), craft(""), craft("see https://evil.example/?q=1"), craft("one two three four")]).toEqual(["helm chart", "openscad", undefined, undefined, undefined])
  const request = "write a helm chart for our small nginx web app"
  expect(OrchestrationSkills.described(request)).toMatchObject({ jobs: [], craft: undefined })
  OrchestrationSkills.learn(request, RequestReaderPlugin.parse(answer({ craft: "helm chart" }))!)
  expect(OrchestrationSkills.described(request).craft).toBe("helm chart")
  OrchestrationSkills.learn("tidy the cart totals a bit", RequestReaderPlugin.parse(answer({}))!)
  expect(OrchestrationSkills.described("tidy the cart totals a bit").craft).toBe("")
  expect(OrchestrationSkills.described("make me a small web app").jobs).toEqual(["frontend-design"])
})

test("a request the word rules cannot place gets the installed skill the reader chose, and nothing that is not installed", () => {
  const installed = [{ id: "graphify", name: "graphify", description: "Map a repo. Use often." }, { id: "xlsx", name: "xlsx", description: "Spreadsheets." }, { id: "test-driven-development", name: "test-driven-development", description: "Tests first." }] as never
  const asked = "map out this repo so i understand it"
  const prompt = RequestReaderPlugin.question(asked, installed)
  expect(prompt).toContain("graphify: Map a repo.\n")
  expect(prompt).not.toContain("Use often")
  expect(RequestReaderPlugin.question(asked)).not.toContain("Installed skills")
  const chosen = (request: string, ids: ReadonlyArray<string>) => {
    OrchestrationSkills.learn(request, RequestReaderPlugin.parse(answer({ skills: ids }))!)
    return KeelService.pick({ task: request, catalog: installed }).map((item) => [item.id, ...(item.also ?? []).map((other) => other.id)])
  }
  expect(chosen(asked, ["graphify", "made-up"])).toEqual([["graphify"]])
  expect(chosen("get the numbers in order and prove it", ["xlsx", "test-driven-development"])).toEqual([["xlsx", "test-driven-development"]])
  expect(chosen("tidy up a little", [])).toEqual([])
})

test("separate things each get their own skill, and a reading that names none gives none", () => {
  const catalog = ["blender-game-assets", "video-editing", "humanizer"].map((id) => ({ id, name: id, description: `${id} research politics record` })) as never
  const pick = (task: string) => KeelService.pick({ task, catalog }).map((item) => [String(item.id), (item.also ?? []).length])
  const both = "a sword model for my game and a trailer cut from my clips"
  OrchestrationSkills.learn(both, { jobs: [], work: true, several: true, certain: false, skills: ["blender-game-assets", "video-editing"] })
  expect(pick(both)).toEqual([["blender-game-assets", 0], ["video-editing", 0]])
  const politics = "research politics record humanizer blender"
  OrchestrationSkills.learn(politics, { jobs: [], work: true, several: false, certain: false, skills: [] })
  expect(pick(politics)).toEqual([])
})
