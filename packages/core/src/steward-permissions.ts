export * as StewardPermissions from "./steward-permissions.js"

import type { Permission } from "@opencode/schema/permission"

/**
 * What an unattended pull-request watch may run (`CH-62`). The last matching rule wins, so the allows come first and
 * the denies after them: whatever a deny names stays denied even when a broader allow also matches. A request no rule
 * names is not allowed, because the watch has nobody to ask. Merging, approving, auto-merge, force or `+` pushes, branch
 * deletes, reset, stash, checkout, rebase and any `gh api` call that is not a plain read are never allowed.
 */
const allow = (resource: string): Permission.Rule => ({ action: "shell", resource, effect: "allow" })
const deny = (resource: string): Permission.Rule => ({ action: "shell", resource, effect: "deny" })

export const rules: Permission.Ruleset = [
  // Read the pull request, its checks and the repository.
  ...[
    "gh pr view*",
    "gh pr checks*",
    "gh pr list*",
    "gh pr diff*",
    "gh pr status*",
    "gh run view*",
    "gh run list*",
    "gh repo view*",
    "gh api *",
    "git status*",
    "git diff*",
    "git log*",
    "git show*",
    "git branch --show-current",
    "git rev-parse*",
    "git remote -v",
    "git fetch*",
  ].map(allow),
  // Bring the base in without rewriting history and reply on the pull request. A push goes only through the gate script,
  // which refuses unless the checks pass on the exact head and the diff does not weaken them (S3, S7).
  ...["git merge origin/*", "bun */scripts/steward-reply.ts*", "bun */scripts/steward-push.ts*"].map(allow),
  // Run the project's own checks and move around the repository; edits are a separate action.
  ...["cd *", "bun typecheck*", "bun test*", "bun run check*", "bun run test*", "bun run lint*", "bun run typecheck*", "npm test*", "npm run test*", "npm run lint*", "npm run typecheck*", "pytest*", "cargo test*", "go test*"].map(allow),
  ...[
    "gh pr merge*",
    "gh pr review*",
    "gh pr close*",
    "gh pr ready*",
    // A reply goes through the reply script (one ask, one send, one verified receipt), never raw.
    "gh pr comment*",
    "gh issue comment*",
    "gh * --auto*",
    "gh api * -X *",
    "gh api * --method *",
    "gh api * -f *",
    "gh api * -F *",
    "gh api * --field *",
    "gh api * --raw-field *",
    "gh api * --input *",
    // A raw push is never allowed; the gate script is the only way out.
    "git push*",
    "git push*--force*",
    "git push* -f*",
    "git push*+*",
    "git push*--delete*",
    "git push* :*",
    "git push*--mirror*",
    "git branch -d*",
    "git branch -D*",
    "git branch --delete*",
    "git reset*",
    "git stash*",
    "git checkout*",
    "git switch*",
    "git rebase*",
    "git clean*",
    "git merge --*",
  ].map(deny),
]
