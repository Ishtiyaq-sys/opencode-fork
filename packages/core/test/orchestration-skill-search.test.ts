import { describe, expect, test } from "bun:test"
import { OrchestrationSkills } from "@opencode/core/orchestration/skills"
import { KeelService } from "@opencode/core/orchestration/keel-service"
import type { OrchestrationRouter } from "@opencode/core/orchestration/router"
import type { Skill } from "@opencode/core/skill"

// Real descriptions: the long ones are what used to win by chance.
const catalog = [
  {"id": "docx", "name": "docx", "description": "Use this skill whenever the user wants to create, read, edit, or manipulate Word documents (.docx files) or Word templates (.dotx files). Triggers include: any mention of 'Word doc', 'word document', '.docx', '.dotx', or requests to produce professional documents with formatting like tables of contents, headings, page numbers, or letterheads. Also use when extracting or reorganizing content from .docx or .dotx files, inserting or replacing images in documents, performing find-and-replace in Word files, working with tracked changes or comments, or converting content into a polished Word document. If the user asks for a 'report', 'memo', 'letter', 'template', or similar deliverable as a Word or .docx file, use this skill. Do NOT use for PDFs, spreadsheets, Google Docs, or general coding tasks unrelated to document generation."},
  {"id": "built-in-browser", "name": "built-in-browser", "description": "Read this skill before the first step that uses the built-in browser, the browser pane inside the Codex desktop app (also called the in-app browser, the browser pane, Codex's browser, or \"your own browser\"), whose tools are named mcp__Claude_Browser__* when the session runs in the desktop app and mcp__remote-devices__Claude_Browser__* when a cloud session is linked to the person's computer; before those tools are turned on there may be a single enable__mcp__remote-devices__Claude_Browser tool instead. It covers the pane's persistent sign-ins, tabs and preview_start, reading pages as text, site approvals, what the pane cannot open, and what to do when it cannot be reached. It is not for Codex in Chrome (mcp__claude-in-chrome__* tools), which has its own skill, and it does not decide which browser to use."},
  {"id": "docs", "name": "docs", "description": "docs (editable docs people share and comment on; the default for any document, named as a doc or not: a document, report, proposal, resume, cover letter, letter, contract, policy, form, template, worksheet, essay, handbook, guide, how-to, cheat sheet, SOP or other writing to keep, share, collaborate on, send, submit, print or sign; a doc exports to Word, PDF, Markdown or Google Docs, so needing a file to send, attach, upload, submit or print is no reason to pick Word, and a file nobody asked for is a doc, not Word; a plan, comparison, summary or notes asked in chat stays in chat; a pasted claude.ai artifact link may be a doc: check with docs tools first; Word or another file format named, tracked changes wanted, or a .docx to change or use as a template → that format's skill): making one → if no docs-connector instructions are in context, call its `guide` (topic.instructions) first; then create the doc (headings only, no body) before any search, file read or plan, even with files attached."},
  {"id": "google-workspace", "name": "google-workspace", "description": "Read this before the first Google Drive, Docs, Sheets or Slides connector call whenever the task creates or changes a Google file. Use this skill whenever the user wants to create or change a Google Doc, Sheet or Slides file in their Google Drive. Triggers include: a request that names Google Docs, Sheets, Slides or Drive and asks to make, edit, format, copy, rename, move or trash a file; a docs.google.com link with a request to change that file, even a one-line fix or suggested edits; and any follow-up change to a Google file from earlier in the chat, even \"change it\" or \"add a tab\". Includes helper scripts for document positions, cell ranges and slide layout. However, if the user asks for a doc, deck or spreadsheet without naming Google, or gives a Google file only as source material for something new, use Codex's own output type instead. Do NOT use for read-only questions about a Google file, or for Word, Excel, PowerPoint or PDF files."},
  {"id": "xlsx", "name": "xlsx", "description": "Use this skill any time a spreadsheet file is the primary input or output. This means any task where the user wants to: open, read, edit, or fix an existing .xlsx, .xlsm, .xltx, .csv, or .tsv file (e.g., adding columns, computing formulas, formatting, charting, cleaning messy data); create a new spreadsheet from scratch or from other data sources; or convert between tabular file formats. Trigger especially when the user references a spreadsheet file by name or path — even casually (like \"the xlsx in my downloads\") — and wants something done to it or produced from it. Also trigger for cleaning or restructuring messy tabular data files (malformed rows, misplaced headers, junk data) into proper spreadsheets. The deliverable must be a spreadsheet file. Do NOT trigger when the primary deliverable is a Word document, HTML report, standalone Python script, database pipeline, or Google Sheets API integration, even if tabular data is involved."},
  {"id": "ce-compound", "name": "ce-compound", "description": "Capture a solved problem's lesson in its cheapest durable form, a test or lint rule, a coding standard, or a repo learning, or refresh existing learnings against the codebase. Use when verified work corrected a wrong belief about how something behaves, such as a failed approach, a real defect a review caught, or a wrong assumption or document, or when auditing stale, overlapping, or drifted learnings. Do not auto-invoke it for work that went as first planned."},
  {"id": "systematic-debugging", "name": "systematic-debugging", "description": "Use when encountering any bug, test failure, or unexpected behavior, before proposing fixes"},
  {"id": "app-e2e-tests", "name": "app-e2e-tests", "description": "Use when writing, changing, reviewing, or debugging Playwright e2e tests in packages/app/e2e (regression keepers and user stories). Covers the mocked opencode server harness and the Bun static server, per-test isolation, page-load and route cost, the suite-wide service-worker block, races with first mount, hover, measurement, clock, dialogs and shortcuts, projects, shards and worker scheduling, rehearsing Windows timing locally, and diagnosing a CI flake from its artifacts. Not for component tests (pages mounted on packages/lab) or the strobe benchmarks in packages/app/perf."},
  {"id": "component-tests", "name": "component-tests", "description": "Use when writing, changing, debugging, or reviewing the Playwright component tests that mount Lab states. That covers specs in packages/app/component-tests or packages/session-ui/component-tests, `*.fixture.tsx` files there or beside source (such as packages/gui-plugins/src/browser/panel.fixture.tsx), the pages they mount, and the shared harness in packages/lab (playwright/config.ts, playwright/test.ts, vite.config.ts, src/frame.tsx, src/index-plugin.ts, mocks). Also use when a component test is flaky, passed on retry, or fails with \"Execution context was destroyed\", \"Failed to fetch dynamically imported module\", or `#lab-root` hidden. Covers mount args, source modules imported by URL, Vite dependency pre-bundling and reloads, a cold vs warm Lab server, mobile drawers, geometry, and checks before pushing."},
  {"id": "core-web-vitals", "name": "core-web-vitals", "description": "Optimize Core Web Vitals (LCP, INP, CLS) for better page experience using field and lab evidence. Use when asked to \"improve Core Web Vitals\", \"fix LCP\", \"reduce CLS\", \"optimize INP\", \"page experience optimization\", or \"fix layout shifts\"."},
] as unknown as ReadonlyArray<Skill.Info>
const pick = (task: string): string | undefined => OrchestrationSkills.search({ task, catalog })[0]?.id

describe("skill choice for a request with no specialist domain (5.1)", () => {
  test("a code fix or question is not given an unrelated app skill", () => {
    expect([undefined, "systematic-debugging"]).toContain(pick("Fix the off-by-one error in src/range.ts"))
    expect(pick("What does the parseConfig function do?")).toBeUndefined()
    expect(pick("hello")).toBeUndefined()
    expect(pick("")).toBeUndefined()
  })

  test("a request that names the work gets its skill, long or short", () => {
    expect(pick("clean up data.xlsx and add a column for tax")).toBe("xlsx")
    expect(pick("I have a folder of bank statements. Please read them and build an Excel spreadsheet with one sheet per month, a totals row using formulas, and a summary sheet with a chart. Save it as budget.xlsx in the current folder and tell me the yearly total.")).toBe("xlsx")
    expect(["docx", "docs"]).toContain(pick("Create a Word document with a project proposal") ?? "")
  })

  test("text about when not to use a skill does not make it match", () => {
    const only = [{ id: "sheets", name: "sheets", description: "Edit spreadsheets. Do NOT use for merging invoices." }] as unknown as ReadonlyArray<Skill.Info>
    expect(OrchestrationSkills.search({ task: "merging invoices", catalog: only })).toEqual([])
  })

  test("a delegated worker's one skill is judged the same way as a direct request's", () => {
    // Every skill serves any domain here, so only relevance decides.
    const router = { plan: () => ({ route: "residual", targets: [] }) } as unknown as OrchestrationRouter.Router
    const forWorker = (task: string) => OrchestrationSkills.select({ task, nodeID: "15-1251.00", catalog, router })[0]?.id
    expect(
      forWorker(
        "Implement slugify(text) in src/slug.ts and add Bun unit tests in test/slug.test.ts. src/slug.ts exports slugify(text: string): string. It produces stable lowercase, hyphen-separated ASCII slugs and handles diacritics",
      ),
    ).toBeUndefined()
    expect(forWorker("Write docs/pricing.md with a pricing model for exactly three software plans. Every figure is labelled EUR. No other files are edited")).toBeUndefined()
    // A real brief from a live run: its many ordinary words added up to a strong score for the document skill.
    expect(
      forWorker(
        "Implement the requested TypeScript slug utility and its Bun unit tests, and create a EUR-only three-plan pricing model. Work only in src/slug.ts, test/slug.test.ts, and docs/pricing.md. Inspect repository conventions, package scripts, and any guidance before editing. Implement slugify(text) in the project’s expected public API style and provide focused Bun tests covering normal and edge cases. Write docs/pricing.md as a structured financial analysis and action plan with exactly three pricing plans, all monetary values explicitly in EUR (€), a stated 12-month timeframe, stated assumptions, transparent revenue/cashflow/net-balance formulas, and reconciled monthly/annual totals. Do not execute transfers or modify any other files. Verify the formulas and scope, then run the applicable typecheck and unit tests. Report exact commands and results. src/slug.ts exports a correct slugify(text) implementation consistent with repository conventions.\ntest/slug.test.ts provides Bun test coverage for expected normal and edge-case slug behavior.\ndocs/pricing.md contains exactly three plans and every price/currency figure is in EUR (€).\ndocs/pricing.md explicitly states its assumptions and a 12-month timeframe, contains cashflow and net-balance formulas, and visibly reconciles monthly and annual totals.\nProject typecheck and unit tests pass.\nNo files outside src/slug.ts, test/slug.test.ts, and docs/pricing.md are edited.",
      ),
    ).toBeUndefined()
    expect(forWorker("Build a revenue forecast spreadsheet in forecast.xlsx with formulas for each month") === "xlsx").toBe(true)
  })

  test("a file type counts as asking for its skill only when the task works on that file", () => {
    expect(pick("Update report.docx.")).toBe("docx")
    expect(pick("Do not touch report.docx; fix the off-by-one in src/range.ts")).not.toBe("docx")
    expect(pick("ignore budget.xlsx and rename getUser to fetchUser in src/user.ts")).not.toBe("xlsx")
    expect(pick("call client.docs.list() in src/api.ts")).toBeUndefined()
  })
})

test("a job described in everyday words finds its skill, and small talk finds none", () => {
  const catalog = ["humanizer", "systematic-debugging", "frontend-design", "test-driven-development", "xlsx", "pdf", "opencode", "keel", "ce-debug"].map((id) => ({ id, name: id })) as never
  const find = (task: string) => OrchestrationSkills.intended({ task, catalog })?.id as string | undefined
  expect(find("the readme sounds like a robot wrote it, fix it")).toBe("humanizer")
  expect(find("customers say the prices come out wrong sometimes")).toBe("systematic-debugging")
  expect(find("make me a landing page for my bakery")).toBe("frontend-design")
  expect(find("build a small cart module and add tests")).toBe("test-driven-development")
  expect(find("make a budget spreadsheet for my trip")).toBe("xlsx")
  expect(find("get the tables out of this pdf")).toBe("pdf")
  expect(find("opencode crashed, how do i get my stuff back")).toBe("opencode")
  expect(["whats 18% of 2350", "hi", "which js pdf library is best"].map(find)).toEqual([undefined, undefined, undefined])
  // An aside about Keel does not take the one skill slot from the job itself.
  expect(find("build src/bill.js with 2 bun tests, and check keel for anything useful for parsing price lists")).toBe("test-driven-development")
  expect(find("what does keel have for me")).toBe("keel")
  // A verified record moves an alternative ahead.
  expect(OrchestrationSkills.intended({ task: "it is broken", catalog, evidence: (id) => (id === "ce-debug" ? 0.9 : 0.5) })?.id as string).toBe("ce-debug")
})

test("prose, pages and failures are found in everyday words, and a text's topic is not its job", () => {
  const catalog = ["humanizer", "systematic-debugging", "frontend-design", "test-driven-development", "xlsx"].map((id) => ({ id, name: id })) as never
  const need = (task: string) => OrchestrationSkills.needed({ task, catalog }).map((skill) => String(skill.id))
  expect(need("write an email to my landlord about the broken heater")).toEqual(["humanizer"])
  expect(need("write a readme for my bakery website project in README.md")).toEqual(["humanizer"])
  expect(need("write an essay on climate change and make a budget spreadsheet")).toEqual(["humanizer", "xlsx"])
  expect(need("add a discount code feature to the cart, a nice html page that shows the cart, and a readme for new people")).toEqual(["humanizer", "frontend-design"])
  expect(need("Create a clear, helpful README.md for new people. Explain how to run the tests")).toEqual(["humanizer"])
  expect(["add an email field to the signup form", "update the readme with the new command", "write a post request handler in server.ts"].map(need)).toEqual([[], [], []])
  expect(["npm install gives me an error", "images are not loading on the about page", "add a rate limiter function to the api client"].map(need)).toEqual([[], [], []])
  expect(["the app keeps crashing", "find out why images are not loading", "add a rate limiter function with tests"].map(need)).toEqual([["systematic-debugging"], ["systematic-debugging"], ["test-driven-development"]])
})

test("words of asking and one word of a longer name do not pick a skill", () => {
  const catalog = [
    { id: "mp-code-review", name: "mp-code-review", description: "Review the changes: does the code follow this repo's standards, and does it do what the spec says?" },
    { id: "ce-test-browser", name: "ce-test-browser", description: "Run browser tests for pages affected by the current branch." },
  ] as never
  expect(["what does this repo do", "run the tests"].map((task) => OrchestrationSkills.search({ task, catalog }).length)).toEqual([0, 0])
})

test("each separate deliverable gets its own skill; a way of working is never split off", () => {
  const catalog = ["humanizer", "systematic-debugging", "frontend-design", "test-driven-development", "xlsx", "pptx", "audit-security"].map((id) => ({ id, name: id })) as never
  const need = (task: string) => OrchestrationSkills.needed({ task, catalog }).map((skill) => String(skill.id))
  // The owner's own request: a README in a human voice, and a page made from it.
  expect(need("write a short README for a shopping cart cli that sounds like a real human wrote it, not marketing fluff and crete in html beaitful minal and professional")).toEqual(["humanizer", "frontend-design"])
  expect(need("make a budget spreadsheet and a pitch deck for my bakery")).toEqual(["xlsx", "pptx"])
  expect(need("build a landing page and add tests")).toEqual(["frontend-design"])
  // The way of working goes with the main skill instead of being dropped.
  const also = (task: string) => OrchestrationSkills.plan({ task, catalog }).map((part) => part.also.map((skill) => String(skill.id)))
  expect(also("build a landing page and add tests")).toEqual([["test-driven-development"]])
  expect(also("make a budget spreadsheet and a landing page with tests")).toEqual([[], ["test-driven-development"]])
  expect(also("make a budget spreadsheet and a pitch deck for my bakery")).toEqual([[], []])
  expect(need("fix the bug in the login page and add a test")).toHaveLength(1)
  expect(need("whats 18% of 2350")).toEqual([])
})

test("security names the audit skill only beside something that is secured", () => {
  const catalog = [{ id: "audit-security", name: "audit-security" }] as never
  const find = (task: string) => OrchestrationSkills.intended({ task, catalog })?.id as string | undefined
  expect(["make my app secure", "do a security review of the login", "is there an sql injection in api.ts"].map(find)).toEqual(Array(3).fill("audit-security"))
  expect(["Research Modi's FOREIGN POLICY AND SECURITY record, Kashmir and border security", "explain social security"].map(find)).toEqual([undefined, undefined])
})

test("a helper's brief gives a skill only by naming it", () => {
  const catalog = ["xlsx", "humanizer", "deep-research"].map((id) => ({ id, name: id })) as never
  const named = (task: string) => OrchestrationSkills.named(task, catalog)?.id as string | undefined
  expect(["Use the `xlsx` skill to build budget.xlsx", "skill: humanizer. Rewrite the intro", "Load the deep-research skill first"].map(named)).toEqual(["xlsx", "humanizer", "deep-research"])
  expect(["Read /skills/deep-research/references/researcher.md", "open forecast.xlsx", "a skilled humanizer"].map(named)).toEqual([undefined, undefined, undefined])
})

test("a request the wordings know is not given a skill that only shares a word with it", () => {
  const catalog = [
    { id: "systematic-debugging", name: "systematic-debugging", description: "Use when encountering any bug or test failure" },
    { id: "mp-code-review", name: "code-review", description: "Review the changes since a fixed point" },
    { id: "ce-retro", name: "ce-retro", description: "Look back over the last session and its commit for mistakes and lessons" },
    { id: "iphone-widget-builder", name: "iphone-widget-builder", description: "Makes a widget for the app on iPhone. Android: never. Fix a widget build that fails" },
  ] as never
  const picked = (task: string) => KeelService.pick({ task, catalog }).map((item) => String(item.id))
  expect(picked("the android build of our app fails in gradle, fix it")).toEqual([])
  expect(picked("look over my last commit for mistakes")).toEqual(["mp-code-review"])
  expect(picked("the build fails, use the `iphone-widget-builder` skill")).toEqual(["iphone-widget-builder"])
})
