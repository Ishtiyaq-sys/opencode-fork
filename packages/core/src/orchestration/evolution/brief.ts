export * as EvolutionBrief from "./brief.js"

const GOAL_LIMIT = 600

/**
 * `V10`: the one brief every upgrade run hands the agent tree, in place of the goal's raw words. The sections and their order
 * never change, so two goals differ only in the goal block and the checks, and what the judge looks at is always stated.
 * The goal is data inside its own block: text in it cannot reopen the rules around it.
 */
export const make = (input: { readonly goal: string; readonly risk: "low" | "high"; readonly checks: ReadonlyArray<string> }) =>
  [
    "# Upgrade brief",
    "",
    "## Goal",
    "<goal>",
    input.goal.replace(/<\/?goal>/gi, "").replace(/\s+/g, " ").trim().slice(0, GOAL_LIMIT),
    "</goal>",
    "",
    `## Risk: ${input.risk}`,
    input.risk === "high" ? "A person approves this change before it goes live. Say plainly what it changes." : "It goes live by itself when every gate passes, so keep it small.",
    "",
    "## Scope",
    "- Make the smallest change that reaches the goal. Touch only the files it needs.",
    "- Work only in this checkout. Never reach the live service, its data or its credentials.",
    "- Leave no change and the run fails.",
    "",
    "## Do not touch",
    "- Tests and `package.json`: a change is judged by them, not allowed to edit them.",
    "- The evolution, supervisor, vault, guard, permission, kill-switch, flag, policy, backup and migration code.",
    "",
    "## Done when",
    ...(input.checks.length === 0 ? ["- The change is committed."] : input.checks.map((check) => `- \`${check}\` passes.`)),
    "",
    "## How it is judged",
    "Protected-path check, then the commands above, then the frozen task set run on this slot and on the live one. It is dropped when the score is lower or cost, time or safety get worse.",
  ].join("\n")
