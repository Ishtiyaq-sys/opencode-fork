export * as DevMcp from "./dev-mcp.js"

/**
 * Developer MCP servers (error tracking, issues, database, design). All start disabled: an entry costs nothing until the person
 * enables it, signs in, or sets the named variable. Remote ones sign in with OAuth from the client, so no token is stored.
 */
export type Server =
  | { readonly type: "remote"; readonly url: string; readonly enabled: false }
  | { readonly type: "local"; readonly command: ReadonlyArray<string>; readonly environment: Readonly<Record<string, string>>; readonly enabled: false }

export const servers: Readonly<Record<string, Server>> = {
  sentry: { type: "remote", url: "https://mcp.sentry.dev/mcp", enabled: false },
  linear: { type: "remote", url: "https://mcp.linear.app/mcp", enabled: false },
  // Read-only by default through --readonly; the person removes it to let the model write.
  database: {
    type: "local",
    command: ["npx", "-y", "@bytebase/dbhub@2.1.0", "--readonly", "--dsn", "{env:DATABASE_URL}"],
    environment: { DATABASE_URL: "{env:DATABASE_URL}" },
    enabled: false,
  },
  figma: {
    type: "local",
    command: ["npx", "-y", "figma-developer-mcp@0.13.2", "--stdio"],
    environment: { FIGMA_API_KEY: "{env:FIGMA_API_KEY}" },
    enabled: false,
  },
}

/** The servers not already in the config, so a person's own entry for the same name is never overwritten. */
export const missing = (existing: Readonly<Record<string, unknown>> | undefined) =>
  Object.entries(servers).filter(([name]) => existing?.[name] === undefined)
