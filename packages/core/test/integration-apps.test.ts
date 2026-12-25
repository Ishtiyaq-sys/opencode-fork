import { describe, expect, test } from "bun:test"
import { Apps } from "@opencode/core/integration/apps"

const gmailActivepieces: Apps.ProviderApp = {
  app: "gmail",
  title: "Gmail",
  provider: "activepieces",
  method: "oauth",
  trust: "verified",
  actions: [
    { slug: "gmail.send_email", title: "Send email", effect: "destructive" },
    { slug: "gmail.list_messages", title: "Search email", effect: "read" },
  ],
}
const githubNative: Apps.ProviderApp = { app: "github", title: "GitHub", provider: "native", method: "cli", trust: "official" }
const githubActivepieces: Apps.ProviderApp = { app: "github", title: "GitHub", provider: "activepieces", method: "oauth", trust: "verified" }

describe("Apps.catalog", () => {
  test("one entry per app across providers, native preferred, with detected apps pinned", () => {
    const entries = Apps.catalog({
      apps: [githubActivepieces, githubNative, gmailActivepieces],
      accounts: [],
      detected: [
        { kind: "app", id: "supabase", title: "Supabase", confidence: "confirmed", reason: "supabase/config.toml" },
        { kind: "app", id: "github", title: "GitHub", confidence: "confirmed", reason: ".git/config" },
      ],
    })
    expect(entries.map((e) => e.id)).toEqual(["github", "supabase", "gmail"])
    const github = entries[0]!
    expect(github.providers.map((p) => p.provider)).toEqual(["native", "activepieces"])
    expect(github.detected?.confidence).toBe("confirmed")
    expect(github.category).toBe("development")
    expect(entries[1]!.providers).toEqual([])
    expect(entries[1]!.state).toBe("available")
  })

  test("only a verified active account makes an app connected, and accounts of another workspace stay hidden", () => {
    const entries = Apps.catalog({
      apps: [gmailActivepieces],
      accounts: [
        { id: "ap:1", app: "gmail", provider: "activepieces", status: "active", label: "work", workspace: "/clients/acme" },
        { id: "ap:2", app: "gmail", provider: "activepieces", status: "active", label: "personal" },
      ],
      detected: [],
      workspace: "/home/me/project",
    })
    expect(entries[0]!.accounts.map((a) => a.id)).toEqual(["ap:2"])
    expect(entries[0]!.state).toBe("needs-attention")
    const verified = Apps.catalog({
      apps: [gmailActivepieces],
      accounts: [{ id: "ap:2", app: "gmail", provider: "activepieces", status: "active", verifiedAt: 1 }],
      detected: [],
    })
    expect(verified[0]!.state).toBe("connected")
  })
})

describe("Apps.transition", () => {
  test("follows the connection lifecycle and refuses invalid jumps", () => {
    expect(Apps.transition("initiated", "authorized")).toBe("authorized")
    expect(Apps.transition("authorized", "verified")).toBe("active")
    expect(Apps.transition("active", "expired")).toBe("expired")
    expect(Apps.transition("expired", "refreshed")).toBe("authorized")
    expect(Apps.transition("active", "revoked")).toBe("revoked")
    expect(Apps.transition("revoked", "verified")).toBeUndefined()
    expect(Apps.transition("initiated", "verified")).toBeUndefined()
  })
})

describe("Apps.manifests", () => {
  test("registers each verified account as its own app capability, run through the gateway's MCP tools", () => {
    const entries = Apps.catalog({
      apps: [gmailActivepieces],
      accounts: [{ id: "ap:2", app: "gmail", provider: "activepieces", status: "active", verifiedAt: 1, identity: "me@example.com" }],
      detected: [],
    })
    const [m] = Apps.manifests(entries)
    expect(m?.id).toBe("app:gmail:activepieces:ap:2")
    expect(m?.kind).toBe("app")
    expect(m?.account).toBe("me@example.com")
    expect(m?.effects?.["app.gmail.gmail.send_email"]).toBe("destructive")
    expect(m?.tools).toEqual(["activepieces_*"])
  })
})

describe("Apps.Activepieces mapping", () => {
  test("keeps pieces that sign in, marks hosted OAuth, and maps connection statuses", () => {
    const apps = Apps.Activepieces.apps(
      [
        { name: "@activepieces/piece-gmail", displayName: "Gmail", categories: ["COMMUNICATION"], actions: 9, auth: { type: "OAUTH2" } },
        { name: "@activepieces/piece-zoom", displayName: "Zoom", auth: { type: "OAUTH2" } },
        { name: "@activepieces/piece-openai", displayName: "OpenAI", categories: ["ARTIFICIAL_INTELLIGENCE"], auth: { type: "SECRET_TEXT" } },
        { name: "@activepieces/piece-http", displayName: "HTTP" },
      ],
      new Set(["@activepieces/piece-gmail"]),
    )
    expect(apps.map((a) => a.app)).toEqual(["gmail", "zoom", "openai"])
    expect(apps[0]).toMatchObject({ provider: "activepieces", method: "oauth", category: "communication" })
    expect(apps[0]!.description).toContain("with your account")
    expect(apps[1]!.description).toContain("your own OAuth app")
    expect(apps[2]).toMatchObject({ method: "key", category: "ai" })
    const accounts = Apps.Activepieces.accounts(
      [
        { externalId: "x1", displayName: "Work mail", pieceName: "@activepieces/piece-gmail", status: "ACTIVE" },
        { externalId: "x2", pieceName: "@activepieces/piece-google-drive", status: "ERROR" },
      ],
      5,
    )
    expect(accounts[0]).toMatchObject({ id: "ap:x1", app: "gmail", status: "active", label: "Work mail", verifiedAt: 5 })
    expect(accounts[1]).toMatchObject({ id: "ap:x2", app: "google-drive", status: "failed" })
    expect(accounts[1]!.verifiedAt).toBeUndefined()
  })
})
