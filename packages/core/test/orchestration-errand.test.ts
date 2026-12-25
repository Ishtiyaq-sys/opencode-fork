import { expect, test } from "bun:test"
import { OrchestrationExecutive } from "@opencode/core/orchestration/executive"
import { OrchestrationSkills } from "@opencode/core/orchestration/skills"
import { RequestReaderPlugin } from "@opencode/core/plugin/request-reader"

const catalog = ["frontend-design", "pptx", "xlsx", "pdf", "systematic-debugging"].map((id) => ({ id, name: id })) as never
const needed = (task: string) => OrchestrationSkills.needed({ task, catalog }).map((skill) => String(skill.id))
const decide = (prompt: string) => OrchestrationExecutive.plan({ prompt }).decision

test("opening or finding what exists asks for no skill, whatever the thing is called", () => {
  const open = [
    "open folder for me and i which find file for frontend only website",
    "open the folder with my frontend only website",
    "find my landing page project and open it in the file manager",
    "open the presentation from yesterday",
    "can you please open my downloads",
    "open spotify",
    "launch the calculator",
  ]
  const find = ["where is the pdf invoice i downloaded", "which folder has the website for the care atlas", "show me the excel budget file", "find the website project i build last week"]
  expect(open.map(OrchestrationSkills.errand)).toEqual(open.map(() => "open"))
  expect(find.map(OrchestrationSkills.errand)).toEqual(find.map(() => "find"))
  expect([...open, ...find].flatMap(needed)).toEqual([])
})

test("an errand carries no software contract: nothing to test, nothing to type-check", () => {
  const decision = decide("open the folder with my frontend only website")
  expect(decision.mode).toBe("direct")
  expect(JSON.stringify(decision)).not.toMatch(/unit tests|typecheck|public APIs/)
  expect(decision.contract?.acceptance.join(" ")).toContain("having sent a command proves nothing")
})

test("a request that also makes or repairs something is work, not an errand", () => {
  const work = [
    "build a frontend only website",
    "open the login page and make it look modern",
    "create a folder and build a landing page in it",
    "find the bug in my website",
    "find why the dashboard is slow",
    "my website does not open",
    "open a new landing page for our launch",
    "open a pull request",
    "open the budget file to add a row",
    "find the best pdf library",
    "which file handles the login",
    "make sure the excel sheet opens correctly",
  ]
  expect(work.map(OrchestrationSkills.errand)).toEqual(work.map(() => undefined))
  expect(needed("open the login page and make it look modern")).toEqual(["frontend-design"])
  expect(decide("open the production database and delete all users").mode).toBe("quality_first")
})

test("a noun without a verb the rules know is read a second time, and that reading wins", () => {
  const hindi = "mera frontend website wala folder kholo"
  expect([hindi, "landing page for my bakery"].map(RequestReaderPlugin.unsure)).toEqual([true, true])
  expect(["build a landing page", "open my website folder"].map(RequestReaderPlugin.unsure)).toEqual([false, false])
  const reading = RequestReaderPlugin.parse('{"kind":"open","parts":1,"jobs":["page"],"agents":false,"certain":false}')!
  OrchestrationSkills.learn(hindi, reading)
  expect([OrchestrationSkills.errand(hindi), needed(hindi), decide(hindi).mode]).toEqual(["open", [], "direct"])
})
