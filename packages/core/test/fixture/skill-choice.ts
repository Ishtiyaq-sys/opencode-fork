/**
 * Everyday requests and the skills that would be right for them, written before the picker was changed. Ordinary coding and
 * fixing needs none: the owner's rule of 2026-12-25. An empty list means that
 * no skill should be given. Rules may be tuned on `dev`; `heldout` is only ever scored (scripts/skill-choice.ts).
 */
export interface SkillChoice {
  readonly split: "dev" | "heldout"
  readonly prompt: string
  readonly accept: ReadonlyArray<string>
}

const PAGE = ["frontend-design", "frontend-design-anti-slop", "ui-ux-pro-max", "ui-styling", "design"]
const REVIEW = ["mp-code-review", "ce-code-review", "requesting-code-review", "ponytail-review", "gsd-code-review"]
const TESTS = ["test-driven-development", "mp-tdd"]
const WRITING = ["humanizer", "ce-noslop", "zero-slop"]
const PLAN = ["writing-plans", "ce-plan", "gsd-plan-phase"]
const IDEAS = ["brainstorming", "ce-brainstorm", "ce-ideate"]
const PR = ["mp-pr", "ce-commit-push-pr"]
const RESEARCH = ["deep-research", "mp-research"]

const dev = (prompt: string, accept: ReadonlyArray<string>): SkillChoice => ({ split: "dev", prompt, accept })
const held = (prompt: string, accept: ReadonlyArray<string>): SkillChoice => ({ split: "heldout", prompt, accept })

export const CHOICES: ReadonlyArray<SkillChoice> = [
  dev("make me a website for my bakery with a menu and contact form", PAGE),
  dev("the checkout button does nothing when i click it, fix it", []),
  dev("make a budget excel for my hostel expenses", ["xlsx"]),
  dev("turn this report into a powerpoint for my professor", ["pptx", "slides"]),
  dev("write a cover letter for a data analyst internship", [...WRITING, "docx", "docs"]),
  dev("this paragraph sounds like chatgpt, make it sound like me", WRITING),
  dev("check my code before i submit it", REVIEW),
  dev("commit my changes with a good message", ["ce-commit"]),
  dev("open a pull request for this branch", PR),
  dev("is my login safe from hackers", ["audit-security"]),
  dev("combine these three pdfs into one", ["pdf"]),
  dev("i want to build an app for students but not sure what it should do", IDEAS),
  dev("make a plan for adding payments to the shop before we code anything", PLAN),
  dev("find out which vector database is best for a small project, with sources", RESEARCH),
  dev("write tests for the invoice module first, then the code", TESTS),
  dev("record my screen while i do the demo", ["screen-recording", "obs-studio"]),
  dev("cut the first ten seconds of demo.mp4 and add subtitles", ["video-editing"]),
  dev("make a low poly sword model for my game in blender", ["blender-game-assets"]),
  dev("build an mcp server for the weather api", ["mcp-builder"]),
  dev("make a new skill that formats my lab reports", ["skill-creator", "writing-skills"]),
  dev("how is this codebase connected, show me how the modules depend on each other", ["graphify", "repomix"]),
  dev("test the signup page in a real browser and tell me what breaks", ["webapp-testing", "ce-test-browser"]),
  dev("simplify this messy function without changing what it does", ["ce-simplify-code", "ponytail"]),
  dev("make a linkedin banner for our club", ["banner-design", "design"]),
  dev("what is the capital of france", []),
  dev("whats 18% of 2350", []),
  dev("rename getUser to fetchUser everywhere", []),
  dev("explain what this function returns", []),
  dev("add a phone field to the user type", []),
  dev("open my downloads folder", []),
  dev("change the port to 4000", []),
  dev("which node version does this project need", []),
  dev("thanks, that works", []),
  dev("add a clock widget to the home screen of this terminal app", []),

  held("our landing page looks boring, make it look premium", PAGE),
  held("the app crashes on startup since yesterday, find out why", []),
  held("put these sales numbers in a spreadsheet with totals per month", ["xlsx"]),
  held("i need slides for tomorrow about renewable energy, 10 slides", ["pptx", "slides"]),
  held("write a blog post about my trip to goa", WRITING),
  held("this email reads like a robot wrote it", WRITING),
  held("look over my last commit for mistakes", REVIEW),
  held("save my work in git with a proper message", ["ce-commit"]),
  held("write the description for my PR", PR),
  held("check the api for sql injection and missing auth", ["audit-security"]),
  held("extract the tables from invoice.pdf", ["pdf"]),
  held("give me some ideas what i could improve in this project", ["ce-ideate", "brainstorming", "ce-brainstorm"]),
  held("break this feature into steps we can do one by one", PLAN),
  held("compare the top 5 crm tools and cite where you got it from", RESEARCH),
  held("i want proper unit tests for cart.ts, test first", TESTS),
  held("set up obs so i can stream my game", ["obs-studio"]),
  held("trim interview.mov and burn in the captions", ["video-editing"]),
  held("the meshy model has too many polygons, make it game ready", ["blender-game-assets"]),
  held("connect our crm to claude with an mcp server", ["mcp-builder"]),
  held("write a skill so the agent knows how we name branches", ["skill-creator", "writing-skills"]),
  held("map out this repo so i understand the architecture", ["graphify", "repomix"]),
  held("click through the login flow with playwright and take screenshots", ["webapp-testing", "ce-test-browser"]),
  held("this file is bloated, cut it down to what is needed", ["ce-simplify-code", "ponytail", "ponytail-review", "ponytail-audit"]),
  held("continue the work in a new session, write down everything the next agent needs", ["handoff", "ce-handoff", "gsd-pause-work"]),
  held("make a word document with the meeting minutes", ["docx", "docs"]),
  held("work on two branches at the same time without messing up", ["using-git-worktrees", "ce-worktree"]),
  held("who wrote hamlet", []),
  held("convert 5 miles to km", []),
  held("delete the unused import in app.ts", []),
  held("what does the retry option do", []),
  held("make the timeout 30 seconds", []),
  held("where did i save my resume", []),
  held("add a created date column to the orders table", []),
  held("is the server running", []),
  held("ok go ahead", []),
  held("the android build of our app fails in gradle, fix it", []),
]
