export * as Untrusted from "./untrusted.js"

/** Built-in tools whose results come from outside the workspace and the user's control. MCP tools are added by name at run time. */
export const SOURCES: ReadonlySet<string> = new Set(["webfetch", "websearch", "extension_search"])

/**
 * Permission actions that send data out or cannot be taken back. After a session read untrusted content these need the
 * user's approval each time (`S5`, CaMeL-style): edits are left out because the change record can undo them.
 */
export const OUTBOUND: ReadonlySet<string> = new Set(["webfetch", "shell", "subagent", "extension_install"])

/** The tool names MCP servers publish; a call to one reads outside content and may also send data out. */
export const isSource = (tool: string, mcp: ReadonlySet<string>) => SOURCES.has(tool) || mcp.has(tool)

export const isOutbound = (action: string, mcp: ReadonlySet<string>) => OUTBOUND.has(action) || mcp.has(action)

export const reason = (source: string, action: string) =>
  `This session read untrusted content with ${source}. ${action} could send it somewhere or act on it, so it needs your approval.`
