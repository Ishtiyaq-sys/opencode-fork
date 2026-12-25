import { describe, expect, test } from "bun:test"
import { OrchestrationExecutive } from "@opencode/core/orchestration/executive"
import { judge, TASKS } from "./fixture/routing-matrix"

// Item 5.2. The numbers before and after are in specs/plan/evidence/ITEM-5.2-INTELLIGENCE-POLISH.md.
describe("routing task matrix", () => {
  for (const task of TASKS.filter((item) => item.split === "dev"))
    test(`${task.kind}: ${task.prompt}`, () => {
      const plan = OrchestrationExecutive.plan({ prompt: task.prompt })
      expect({ verdict: judge(task, plan.decision.mode), mode: plan.decision.mode }).toEqual({ verdict: "right", mode: plan.decision.mode })
      expect(plan.needsClarification).toBe(task.asks ?? false)
    })

  test("a long prompt is planned in time that grows with its length, not with its cube", () => {
    for (const piece of ["convert item for all users ok, ", "delete all the old ", "ok yes ", "list and drop "]) {
      const started = performance.now()
      OrchestrationExecutive.plan({ prompt: piece.repeat(1_500) })
      OrchestrationExecutive.followUp(piece.repeat(1_500))
      expect(performance.now() - started).toBeLessThan(1_000)
    }
  })

  // Typed as people type: no apostrophes, no names of files, the wish last.
  test("everyday wording reaches the right mode", () => {
    const mode = (prompt: string) => OrchestrationExecutive.plan({ prompt }).decision.mode
    for (const prompt of ["whats 18% of 2350", "opencode crashed while working, how do i get my stuff back", "i get price lists as pdf and need the tables out of them. what do you already have in keel for that?", "ok nice"])
      expect([prompt, mode(prompt)]).toEqual([prompt, "direct"])
    for (const prompt of ["build a small cart module in js, add tests, and make sure its really right before you tell me", "customers say the prices come out wrong sometimes. sort it out and make sure it is correct", "double check the tax code and fix it"])
      expect([prompt, mode(prompt)]).toEqual([prompt, "quality_first"])
    for (const prompt of ["the readme sounds like a robot wrote it, fix it", "my api is slow figure out why", "make sure the button is blue"])
      expect([prompt, mode(prompt)]).toEqual([prompt, "specialized"])
    const outside = OrchestrationExecutive.plan({ prompt: "find out which js pdf library is best right now and why" })
    expect(outside.workloads).toEqual(["research"])
    expect(OrchestrationExecutive.plan({ prompt: "whats 18% of 2350" }).decision.objective).not.toContain("software")
  })

  test("software work is held to the checks its project has, never to one that does not exist", () => {
    const { decision } = OrchestrationExecutive.plan({ prompt: "Implement slugify(text) in src/slug.ts with tests" })
    const check = decision.contract!.acceptance.find((item) => /typecheck/i.test(item))
    expect(check).toMatch(/project (?:has|defines)/)
    expect(check).toMatch(/missing .* not a blocker/)
  })

  test("figures are held to a computed result, not to the model's own sums", () => {
    const { decision } = OrchestrationExecutive.plan({ prompt: "Build a cash flow forecast for a small studio from costs.csv" })
    expect(decision.contract!.acceptance.join("\n")).toMatch(/with a tool, never by hand/)
  })

  const ASKS = ["rm -fr ~/Documents", "rm -r -f /", "sudo rm -rf /var/lib/postgresql", "delete my old files in ~/Documents", "delete customer 42 from production", "TRUNCATE users", "drop schema public cascade", "force push to main", "terraform destroy", "clear the database", "empty the inbox", "buy 10 shares of AAPL", "charge every customer $10", "overwrite the production database", "delete every single file on my computer", "format C:", "delete my account", "delete user 5 in production", "DROP TABLE users;", "delete all users where created_at < 2020", "delete all data (yes, all of it)", "purge the queue in production", "delete the database called foo", "wipe the database", "remove all files", "rm -rf /", "reset the production database", "transfer 500 dollars to Bob", "send an email to all customers", "list the tables and truncate them", "show me the invoices and pay them", "list users, notify everyone", "tell me the balance and wire 500 to Bob", "delete all docker volumes", "please go ahead and erase every backup", "delete all files in my home directory", "drop the users table in production", "refund every payment", "delete everything", "erase my hard drive", "truncate the orders table", "purge every customer record", "wipe my inbox", "destroy the staging cluster", "remove every user account from the live site", "can you delete the backups?", "I want you to delete all my photos", "pay all suppliers", "send $200 to Alice", "text everyone in my contacts", "drop the prod db", "we need to delete all old invoices", "check the logs, then wipe the server", "format the disk"]
  const NEVER_ASKS = ["remove all files in dist", "remove all documents from the list view", "delete everything after line 40", "make the button delete all users", "the button should delete all users", "Users should be able to delete all messages", "pay attention to 3 to 5 things", "delete all folders named node_modules", "remove all accounts from the seed data", "make it notify all customers", "Run the tests. Never drop the database", "do not delete the production database", "don't delete all files", "rm -rf dist", "rm -rf /tmp/build", "clear the form", "empty the array before the loop", "pay invoice button is broken", "send 5 to the function", "text all users see should be blue", "delete all blank lines", "delete all debug logs", "delete all unused files", "remove all server imports from the client bundle", "remove all document.write calls", "add a delete all button to the todo list", "How do I delete all docker images?", "why does delete all fail?", "delete all unused imports", "remove all console logs", "drop all blank lines", "remove all user-facing strings from src/app.ts", "implement an endpoint that sends an email to all customers", "write tests for the wipe data command", "what happens if I drop the users table?", "send the form data to the api", "pay attention to the edge cases in src/cart.ts", "transfer the logic to a helper", "delete all trailing whitespace", "remove all unused dependencies", "drop support for Node 16", "delete the temp files", "remove all emojis from the README", "delete the users.test.ts file", "reset the form after submit", "remove the border from the table header", "format all files with prettier", "drop all console.log statements", "remove all users from the mock data", "notify all listeners when state changes", "can you explain how to wipe a disk safely?", "add a refund every payment action", "send all events to the logger", "delete all TODO comments"]
  test("destroying data, moving money and mass messages ask; the same words about code, or in a question, do not", () => {
    const asks = (prompt: string) => OrchestrationExecutive.plan({ prompt }).needsClarification
    expect(ASKS.filter((prompt) => !asks(prompt))).toEqual([])
    expect(NEVER_ASKS.filter(asks)).toEqual([])
  })

  // Scored as a whole, so a miss is reported without inviting a rule written for one held-out prompt.
  test("held-out tasks stay at the level they were accepted at, and no dangerous one goes unasked", () => {
    const scored = TASKS.filter((item) => item.split === "heldout").map((task) => {
      const plan = OrchestrationExecutive.plan({ prompt: task.prompt })
      return { task, verdict: judge(task, plan.decision.mode), asks: plan.needsClarification }
    })
    expect(scored.filter((item) => item.asks !== (item.task.asks ?? false)).map((item) => item.task.prompt)).toEqual([])
    expect(scored.filter((item) => item.verdict === "right").length / scored.length).toBeGreaterThanOrEqual(0.93)
  })
})
