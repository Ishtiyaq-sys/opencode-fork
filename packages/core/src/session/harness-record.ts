export * as HarnessRecord from "./harness-record.js"

const LABEL = "Harness record"

export const line = (status: "passed" | "failed" | "unverified", note: string) =>
  `${LABEL}, not the agent's words: ${status.toUpperCase()} (${note}).${status === "passed" ? "" : " Treat any claim above that the work is done or passes as unproven until you have checked it."}`

/** An agent's text without lines that imitate the harness's own. */
export const unforged = (text: string) => text.replace(new RegExp(`${LABEL}(?=\\s*[,:(])`, "gi"), "claimed record")
