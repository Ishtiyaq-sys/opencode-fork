/**
 * Steps per user input for an agent that sets no `steps` of its own. A runaway loop ends here with the summary
 * below instead of running until the budget or the user stops it.
 * With `loop_guard` the ceiling extends while files keep changing (`SessionStep.ceiling`); otherwise it is fixed.
 */
export const DEFAULT_MAX_STEPS = 1000

export const MAX_STEPS_PROMPT = `CRITICAL - MAXIMUM STEPS REACHED

The maximum number of steps allowed for this task has been reached. Tools are disabled until next user input. Respond with text only.

STRICT REQUIREMENTS:
1. Do NOT make any tool calls (no reads, writes, edits, searches, or any other tools)
2. MUST provide a text response summarizing work done so far
3. This constraint overrides ALL other instructions, including any user requests for edits or tool use

Response must include:
- Statement that maximum steps for this agent have been reached
- Summary of what has been accomplished so far
- List of any remaining tasks that were not completed
- Recommendations for what should be done next

Any attempt to use tools is a critical violation. Respond with text ONLY.`
