---
name: prompt-improver
description: Turns vague prompts into precise, repo-grounded ones. Use when a prompt has been judged too vague to act on (no clear target, scope or context), or when asked to improve a prompt; researches across the whole repository, asks 1-3 grounded questions, writes an improved prompt that keeps the original, then executes it (or stops after the rewrite when asked).
---

# Prompt Improver Skill

Ported to OpenCode from [severity1/claude-code-prompt-improver](https://github.com/severity1/claude-code-prompt-improver) (MIT), with two additions: an **Improved prompt** step and repo-wide research for multi-file projects.

## Purpose

Turn a vague, ambiguous prompt into a precise, actionable one through research across the repository and a few targeted questions, then show that improved prompt before acting on it.

The user's own message is never edited or replaced. The improved prompt is written next to it, built only from the user's words, their answers and what you found.

## Tools in OpenCode

The references were written for Claude Code. Use these OpenCode tools in their place:

| Reference says | Use in OpenCode |
|---|---|
| AskUserQuestion / question tool | `question` |
| Task / Explore | `subagent` with the `explore` agent |
| TodoWrite | `todowrite` |
| Glob, Grep, Read | `glob`, `grep`, `read` |
| WebFetch, WebSearch | `webfetch`, `websearch` |
| Bash | `shell` |

If one of these tools is missing or denied for the current agent, do the same job with what is available. If there is no `question` tool, write the questions as a short numbered list with lettered options, then stop and wait for the user's reply.

## Core Workflow

Five phases: research, questions, clarify, **improved prompt**, execute.

### Phase 1: Research the whole repository

Research only what the prompt leaves open, and send lookups that do not depend on each other together in one step.

1. **Check the conversation first.** Skip exploration the conversation already answers.
2. **Start from what the plugin attached.**
   - **Likely relevant:** files whose path, functions, classes or routes match the prompt's words, with line numbers (L12), their tests and the files that import them. It is a keyword match: open the top entries with `read` to confirm, and drop the ones that do not fit.
   - **Commands:** the project's own test, lint, typecheck and build commands. Use them in Done when instead of guessing.
   - **Rules files:** AGENTS.md, CONTRIBUTING.md and similar. Read the relevant parts before writing Constraints.
   - **Repo map:** layout, packages, manifests, file types, test folders, recently committed and uncommitted files. Uncommitted and recently committed files are often what "the bug" or "this feature" refers to. Do not re-list the tree.
3. **Search across files, not inside one.** `grep` the words, identifiers, error messages and routes from the prompt across the whole repo; `glob` for likely file names.
4. **Follow the code between files:** entry points, imports and callers of the symbols you found, the tests that cover them, and config or schema files they read. In a monorepo, note which package each hit belongs to and how packages depend on each other.
5. **Check history:** `git log -n 20 --oneline`, `git diff` / `git diff --staged` and `git log -p -- <file>` (via `shell`) for what changed recently.
6. **Fan out only for big, separate areas:** when two or more areas (for example `packages/api` and `apps/web`) each need many files read, send them to parallel `explore` subagents. Give each the exact paths, symbols and errors to check, because a subagent cannot see this conversation, and ask for paths with line numbers back.
7. **Gather other context** as needed: local docs with `read`, online docs with `webfetch`, current practice with `websearch`.
8. **Stop when you can name the files.** Research is done when you can point to the files and functions involved (path:line) and the tests that prove the change, or when what is left is a choice only the user can make.

Rules:
- Skip research for what the conversation or the attached files already show.
- Questions come from findings, not assumptions or general knowledge.
- Keep the main context small: let `explore` subagents do broad reads and bring back conclusions.

More: [references/repo-research.md](references/repo-research.md) and [references/research-strategies.md](references/research-strategies.md)

### Phase 2: Generate Targeted Questions

Write 1-3 questions that settle the ambiguity. Skip this phase if research already settled it.

- **Grounded:** every option comes from research, and names files where it can.
- **Specific:** no vague options like "Other approach" (OpenCode adds a free-text answer on its own).
- **Multiple choice:** 2-4 concrete options per question.
- **Focused:** one decision per question.
- **Contextual:** a short note on each option's trade-off.

Ask only what would lead to different work. If one reading is clearly likelier, take it and mark it "assumed".

If you recommend an option, put it first and add "(Recommended)" to its label.

More: [references/question-patterns.md](references/question-patterns.md)

### Phase 3: Get Clarification

Ask with the `question` tool, all questions in one call:

```json
{
  "questions": [
    {
      "question": "Which bug should I fix?",
      "header": "Bug",
      "multiple": false,
      "options": [
        { "label": "Login failure", "description": "auth.ts:145 swallows the error; test_auth fails" },
        { "label": "Session timeout", "description": "session.ts:89 uses a hard-coded 5 min expiry" }
      ]
    }
  ]
}
```

- `header`: a very short label (keep it under 12 characters for narrow terminals)
- `multiple`: `true` only when choices are not mutually exclusive
- `options`: 2-4 choices, each with a 1-5 word `label` and a `description`

If the user dismisses the questions, do not guess: say in one line what you still need.

### Phase 4: Write the Improved Prompt

Show the improved prompt before you start the work:

```
**Improved prompt**
Goal: (one sentence)
Where: (files, functions or packages, as path or path:line)
Change: (what to do; one line per file or step when several files are involved)
Constraints: (conventions, APIs, versions to respect; what not to touch)
Done when: (tests to run or add, behaviour to check)
```

Rules:
- Keep the user's intent and wording where it was clear. Add precision, not new features.
- Name symbols, not only files: `path:line symbol()` for functions, the route for endpoints (POST /auth/login), the type for shared types.
- For a change that crosses packages, include the importers that must change too (the "used by" entries you confirmed).
- Every path and symbol must be one you saw. Never invent a file.
- Put unresolved assumptions in Constraints, marked "assumed".
- For a multi-file change, list the files in the order you will change them, including tests and any shared types or config.
- If the plugin's instruction says to confirm first, ask with the `question` tool ("Run improved prompt (Recommended)", "Run my original prompt", "Stop") and follow the answer.

### Phase 5: Execute

Carry out the improved prompt, as if it had been the request from the start. Keep to the files and checks it names; if you find you must touch another file, say so in one line and why.

## Improve-only mode (`/improve`)

When the message starts with "Improve this prompt without carrying it out:", do phases 1-4 with read-only tools only, then reply with one line on what you changed and the improved prompt in a single fenced code block, so it can be copied. Do not edit, create or delete files, and do not start the work.

## Examples

### Vague prompt in a monorepo

**Prompt:** "fix the login bug"
**Research:** the repo map shows `apps/web` and `packages/api`; `src/lib/auth.ts` is uncommitted. `grep "login"` finds `apps/web/src/pages/login.tsx` and `packages/api/src/routes/auth.ts:88`, where a failed token refresh returns 200 with an empty body; `apps/web/test/login.test.tsx` fails.
**Question:** Which side should change? API returns 401 (Recommended) / Web treats empty body as failure
**Answer:** API returns 401
**Improved prompt:**
Goal: make a failed login show an error instead of a blank page.
Where: packages/api/src/routes/auth.ts:88, apps/web/src/lib/auth.ts
Change: return 401 with `{error}` from the refresh branch in auth.ts:88; in apps/web/src/lib/auth.ts, surface 401 as a login error.
Constraints: keep the response shape used by other routes in packages/api/src/routes.
Done when: apps/web/test/login.test.tsx passes and a new API test covers the 401.
**Execution:** make those two changes and run both test suites.

### Clear prompt (skill not loaded)

"Refactor getUserById in src/api/users.ts to use async/await instead of promises" names the target, the action and the result, so the agent proceeds without this skill.

More: [references/examples.md](references/examples.md)

## Key Principles

1. Start from the attached files and the repo map, then ask only what they cannot answer.
2. Ground every question and every path in findings.
3. Be specific and keep to 1-3 questions.
4. Show the improved prompt; keep the user's original as it is.
5. Execute the improved prompt, or stop after it in improve-only mode.

Load the references only when you need more detail on a phase.
