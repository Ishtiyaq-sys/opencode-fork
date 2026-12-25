# Software engineering (`software`)

Static snapshot. Live provider status: `keel playbook software` or `keel capabilities --domain software`.

## Procedure
1. Read the code you will touch; use LSP/ast-grep/graphify before reading whole files.
2. Reproduce first (failing test or script). Fix the root cause once in shared code; grep every caller.
3. Run the project's tests/linters; quote results. Run `keel check tests-weakened .` and `keel check stubs .` before claiming done.
4. Keep the diff in scope (Ponytail if active). No fake functionality, no placeholder returns.

## Providers
- `LSP (native)`: type errors after every edit; definitions/references (needs a code-intelligence plugin + server binary for the language)
- `ast-grep`: structural search/rewrite
- `rg`: text search
- `graphify`: repo architecture graph (user skill)
- `skill/systematic-debugging`: only on request or after 2 failed fixes
- `skill/test-driven-development`: only when asked for TDD
- `skill/improve-codebase-architecture`: architecture refactor
- `skill/git-guardrails-claude-code`: block destructive git

## Verify with
`keel check tests-weakened`, `keel check stubs`, `keel check fresh`

## Needs the user's go-ahead
git push/force, dependency installs outside the project, deleting files outside the task scope
