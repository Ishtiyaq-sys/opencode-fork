# Researching a Multi-File Repository

New in the OpenCode port (not in the original skill). Use it when the prompt could touch more than one file or package.

## Table of Contents

- [Read the repo map](#read-the-repo-map)
- [From words to files](#from-words-to-files)
- [Follow the connections](#follow-the-connections)
- [Monorepos and workspaces](#monorepos-and-workspaces)
- [Parallel explore subagents](#parallel-explore-subagents)
- [When to stop](#when-to-stop)
- [From findings to the improved prompt](#from-findings-to-the-improved-prompt)

## Read the repo map

The plugin attaches a "Likely relevant" list for the prompt, for example:

```
Likely relevant (keyword match on paths, symbols and routes; L = line):
- packages/api/src/routes/auth.ts | POST /auth/login L6 | tests: packages/api/test/auth.test.ts | used by: packages/api/src/index.ts
- apps/web/src/lib/auth.ts | login() L3 | tests: apps/web/test/login.test.tsx | used by: apps/web/src/pages/login.tsx
```

Read the top entries first; "used by" tells you which callers a change could break, and "tests" where the proof goes. It is a keyword match, so confirm with `read` and widen with `grep` when it misses.

It also attaches a map like this:

```
Repo map (prompt-improver, 412 files, root /work/shop). Start research here, then confirm with grep, glob and read.
Commands (use them in Done when): test: `pnpm run test`; lint: `pnpm run lint`; typecheck: `pnpm run typecheck`
Rules files (read them for Constraints): AGENTS.md, CONTRIBUTING.md
Manifests and docs: package.json, pnpm-workspace.yaml, README.md, apps/web/package.json, packages/api/package.json
Packages: apps/web (180), packages/api (140), packages/shared (35)
File types: ts 260, tsx 90, json 22, md 12
Layout:
- apps/ 180 files: web/ 180
- packages/ 175 files: api/ 140, shared/ 35
Tests: 64 files, mostly in packages/api/test (30), apps/web/test (22)
Recently committed: packages/api/src/routes/auth.ts, apps/web/src/pages/login.tsx
Uncommitted changes right now: apps/web/src/lib/auth.ts (M)
```

Use it to choose where to search:
- **Packages** tell you which workspaces exist and how big they are.
- **Manifests** name the build tools and test runners; read the one for the package you will touch.
- **Recently committed / uncommitted** files are the first suspects for "the bug", "this", "what I was working on".
- **Tests** tell you where the proof for a change should go.

The map is a summary, not a source: confirm anything you rely on with `read`.

## From words to files

| Prompt mentions | Search |
|---|---|
| An error message | `grep` the literal text (a stable fragment of it) across the repo |
| A feature ("login", "checkout") | `grep -i` the word in routes, components, handlers; `glob` `**/*login*` |
| A symbol (`getUser`) | `grep` the definition (`function getUser`, `getUser =`, `def get_user`) and the call sites |
| A page or URL | `grep` the route path (`"/login"`) to find the route table and handler |
| "the tests" | the test files next to the changed code, or the package's test dir from the map |
| "this" / "it" | uncommitted files (`git diff --stat`) and the last commits (`git log -n 5 --stat`) |

## Follow the connections

For each file you found:
1. **Who calls it:** `grep` the exported names across the repo.
2. **What it calls:** read its imports; open the ones in this repo.
3. **What tests it:** `grep` the module name in test directories.
4. **What configures it:** env files, config modules, schema or migration files it reads.
5. **What changed:** `git log -p -n 3 -- <file>` for recent edits and their reasons.

Stop following a chain when it leaves the area the prompt is about.

## Monorepos and workspaces

- Read the root manifest for the workspace list (`pnpm-workspace.yaml`, `package.json` "workspaces", `go.work`, Cargo `[workspace]`, `settings.gradle`).
- A change to a shared package (types, utils, schema) affects every package that imports it: `grep` the package name to list them.
- Note each package's own test command from its manifest; the improved prompt's "Done when" should name the right one.
- Keep cross-package changes in dependency order: shared first, then the API, then the clients.

## Parallel explore subagents

For a large repo, split the search by area and run `explore` subagents in parallel. Each brief should stand alone:

```
Area: packages/api only.
Find: where a failed token refresh is handled after POST /auth/refresh; the response it returns; the tests covering it.
Known so far: apps/web/src/lib/auth.ts expects 401 on failure (line 40).
Return: file paths with line numbers and a two-line summary. Do not edit anything.
```

Then merge the answers in the main session. Do not send a subagent work the map or one `grep` can answer.

## When to stop

Stop researching when one of these is true:
- You can name every file to change (path:line) and the test that proves it.
- The remaining ambiguity is a choice only the user can make (which behaviour, which scope): ask it.
- Two searches in a row found nothing new.

## From findings to the improved prompt

- **Where** lists the files in the order you will change them, with line numbers for the key spots.
- **Change** has one line per file for a multi-file change.
- **Constraints** names conventions seen in neighbouring files (response shape, error style, naming) and anything the user said not to touch.
- **Done when** names the exact tests to run or add, using the package's own test command.
