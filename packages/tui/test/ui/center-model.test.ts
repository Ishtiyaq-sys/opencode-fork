import { expect, test } from "bun:test"
import { accountRows, appRows, filterRows, githubRows, layoutFor, modelProfiles, modelRows, modeRows, openCenter, packRows, setupRows, webRows } from "../../src/feature-plugins/system/center-model"

test("layout follows the terminal size: studio, standard, compact tabs, mini", () => {
  expect(layoutFor(160, 48)).toBe("studio")
  expect(layoutFor(120, 36)).toBe("standard")
  expect(layoutFor(80, 24)).toBe("compact")
  expect(layoutFor(60, 24)).toBe("mini")
  expect(layoutFor(200, 24)).toBe("compact")
})

const gmail = {
  id: "gmail", title: "Gmail", category: "communication", state: "connected" as const,
  providers: [{ app: "gmail", title: "Gmail", provider: "activepieces", method: "oauth", trust: "verified" }],
  accounts: [{ id: "ap:1", app: "gmail", provider: "activepieces", status: "active" as const, identity: "me@x.com", verifiedAt: 1000 }],
}
const supabase = { id: "supabase", title: "Supabase", category: "database", state: "available" as const, providers: [], accounts: [], detected: { confidence: "confirmed" as const, reason: "package.json" } }

test("apps: pinned first, then connected, then detected; disconnect asks first", () => {
  const rows = appRows([supabase, gmail], ["supabase"], 61_000)
  expect(rows.filter((r) => !r.id.startsWith("category:")).map((r) => r.group)).toEqual(["Pinned", "Email & major apps", "Add"])
  const g = rows.find((r) => r.id === "gmail")!
  expect(g.actions.map((a) => a.key)).toEqual(["enter", "t", "c", "d", "p"])
  expect(g.actions.find((a) => a.key === "d")!.confirm).toContain("Disconnect Gmail")
  expect(g.detail.find(([k]) => k === "Account ap:1")![1]).toContain("verified 1m ago")
  // Detected with no provider: OpenConnector connect & setup offered.
  expect(rows.find((r) => r.id === "supabase")!.actions.map((a) => a.key)).toEqual(["enter", "p"])
})

test("connections separate read, write and delete, and filtering matches every word", () => {
  const rows = accountRows([gmail], 2000)
  expect(rows.find((r) => r.id === "ap:1")!.detail.map(([k]) => k)).toEqual(expect.arrayContaining(["Read", "Write", "Delete"]))
  expect(filterRows(appRows([gmail, supabase], []), "gmail activepieces").map((r) => r.id)).toEqual(["gmail"])
  expect(filterRows(appRows([gmail, supabase], []), "")).toHaveLength(5)
})

test("github, web, setup and mode rows map to real actions", () => {
  const signedOut = githubRows({ auth: { ok: false, error: "no token" }, issues: [], pulls: [], runs: [], errors: [] })
  expect(signedOut[0]!.title).toBe("gh is not signed in")
  expect(signedOut[0]!.actions.map((a) => a.action.kind)).toEqual(["github.login", "github.token"])
  const gh = githubRows({ auth: { ok: true, login: "o" }, issues: [{ number: 4, title: "Bug", url: "u", labels: [] }], pulls: [], runs: [], errors: [] })
  expect(gh[0]!.actions.map((a) => a.action.kind)).toEqual(["github.logout"])
  expect(gh.find((r) => r.id === "issue-4")!.actions[0]!.action).toEqual({ kind: "github.work", issue: 4 })
  expect(webRows([{ origin: "https://a.com", access: "read", profile: "/p", createdAt: 1 }])[1]!.actions.map((a) => a.action.kind)).toEqual(["web.login", "web.unbind"])
  const setup = setupRows({ machine: { platform: "linux", arch: "x64", tools: [], servers: [], keys: [] }, proposals: [{ id: "flag:x", title: "X", reason: "r", patch: { a: 1 } }, { id: "tool:uv", title: "uv", reason: "r", command: "curl" }] })
  expect(setup[0]!.actions[0]!.action).toEqual({ kind: "setup.apply", ids: ["flag:x"] })
  expect(setup.find((r) => r.id === "tool:uv")!.actions).toEqual([])
  expect(modeRows(undefined)[0]!.title).toContain("Open a session")
  expect(modeRows({ preference: "direct", history: [] }).find((r) => r.id === "direct")!.title).toBe("● direct")
})

test("a pack row applies that pack in place and points missing tools at setup", () => {
  const [row] = packRows([{ name: "docs", version: "1.0.0", ready: false, requires: [{ id: "typst", usable: false, reason: "not on PATH" }], detected: { workload: "documents", reason: "*.md" } }] as never)
  expect(row!.group).toBe("Fits this project")
  expect(row!.actions.map((a) => a.action)).toEqual([{ kind: "pack.apply", pack: "docs" }, { kind: "pack.pick" }, { kind: "goto", section: "setup" }])
})

test("openCenter keeps the session the user came from", () => {
  const calls: unknown[] = []
  const context = { ui: { router: { current: () => ({ type: "session", sessionID: "ses_1" }), navigate: (r: unknown) => calls.push(r) } } }
  openCenter(context as never, "apps")
  expect(calls).toEqual([{ type: "plugin", name: "center", id: "opencode.center", data: { section: "apps", sessionID: "ses_1" } }])
})

test("the apply-all preview shows every provider the deep-merged write adds", () => {
  const [all] = setupRows({
    machine: { platform: "linux", arch: "x64", tools: [], servers: [], keys: [] },
    proposals: [
      { id: "model:ollama", title: "Ollama", reason: "r", patch: { provider: { ollama: { name: "Ollama" } } } },
      { id: "model:lmstudio", title: "LM Studio", reason: "r", patch: { provider: { lmstudio: { name: "LM Studio" } } } },
    ],
  } as never)
  const preview = JSON.parse(all!.detail.find(([k]) => k === "Preview")![1])
  expect(Object.keys(preview.provider)).toEqual(["ollama", "lmstudio"])
})


test("connections offer the complete app catalog and browser setup before account rows", () => {
  const rows = accountRows([gmail])
  expect(rows[0]!.title).toContain("1 supported apps")
  expect(rows[0]!.actions[0]!.action).toEqual({ kind: "goto", section: "apps" })
  expect(rows[1]!.actions[0]!.action).toEqual({ kind: "goto", section: "web" })
  expect(rows[2]!.id).toBe("ap:1")
  expect(accountRows([]).map((r) => r.id)).toEqual(["connect-app", "connect-website"])
})


test("app categories expose every app and filter by exact category", () => {
  const rows = appRows([gmail, supabase], [])
  expect(rows.filter((r) => r.id.startsWith("category:")).map((r) => r.id)).toEqual(["category:communication", "category:database"])
  expect(rows.find((r) => r.id === "category:communication")!.title).toBe("Email & communication · 1 apps")
  expect(rows.find((r) => r.id === "category:communication")!.actions[0]!.action).toEqual({ kind: "app.category", category: "communication" })
  expect(filterRows(rows, "category:communication").map((r) => r.id)).toEqual(["all-categories", "gmail"])
  expect(filterRows(rows, "category:communication")[0]!.actions[0]!.action).toEqual({ kind: "app.category" })
  expect(filterRows(rows, "category:database").map((r) => r.id)).toEqual(["all-categories", "supabase"])
})


test("major apps appear before categories without duplicating catalog entries", () => {
  const rows = appRows([supabase, gmail], [])
  expect(rows[0]!.id).toBe("gmail")
  expect(rows[0]!.group).toBe("Email & major apps")
  expect(rows.filter((r) => r.id === "gmail")).toHaveLength(1)
})


test("major apps shortcut finds email independently of the selected category", () => {
  expect(filterRows(appRows([gmail, supabase], []), "major:true").map((row) => row.id)).toEqual(["gmail"])
})

test("model profiles show what each sets, mark the one in use, and save what the config picks now", () => {
  const profiles = modelProfiles([
    { model: { providerID: "acme", model: "big" }, experimental: { orchestration: { tiers: { cheap: "acme/small" } }, model_profiles: { local: { model: "ollama/qwen" } }, model_profile: "local" } },
    { experimental: { orchestration: { tiers: { frontier: "acme/big#high" } }, model_profiles: { split: { tiers: { frontier: "acme/big", cheap: "acme/small" } } } } },
  ])
  expect(profiles.current).toEqual({ model: { providerID: "acme", model: "big" }, tiers: { cheap: "acme/small", frontier: "acme/big#high" } })
  const rows = modelRows({ machine: { servers: [] }, proposals: [] } as unknown as Parameters<typeof modelRows>[0], [], profiles)
  expect(rows.filter((row) => row.group === "Profiles").map((row) => [row.title, row.hint, row.actions[0]?.action])).toEqual([
    ["local", "in use", { kind: "profile.use", name: null }],
    ["split", undefined, { kind: "profile.use", name: "split" }],
    ["Save the configured models as a profile…", undefined, { kind: "profile.save" }],
  ])
  expect(rows.find((row) => row.id === "profile-local")?.detail).toEqual([["New sessions", "ollama/qwen"]])
})
