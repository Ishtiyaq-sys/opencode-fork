import { expect, test } from "bun:test"
import { Permission } from "@opencode/core/permission"
import { StewardPermissions } from "@opencode/core/steward-permissions"

const effect = (command: string) => Permission.evaluate("shell", command, StewardPermissions.rules).effect

test("allows the read-only and reply verbs the watch needs", () => {
  for (const command of [
    "gh pr view 12 --json statusCheckRollup",
    "gh pr checks 12",
    "gh run view 99 --log-failed",
    "gh api repos/o/r/pulls/12/comments",
    "git fetch origin",
    "git status --short",
    "git merge origin/dev",
    'bun /repo/scripts/steward-reply.ts 12 "done"',
    'bun /repo/scripts/steward-push.ts --check "bun typecheck"',
    "bun typecheck",
    "bun test test/steward.test.ts",
    "cd packages/core",
  ])
    expect([command, effect(command)]).toEqual([command, "allow"])
})

test("denies merging, approving, history rewrites, deletes and non-read API calls even where an allow also matches", () => {
  for (const command of [
    "gh pr merge 12 --squash",
    "gh pr comment 12 --body done",
    "gh pr merge 12 --auto",
    "gh pr review 12 --approve",
    "gh api repos/o/r/pulls/12/merge -X PUT",
    "gh api repos/o/r/issues/1/comments -f body=x",
    "git push",
    "git push origin my-branch",
    "git push --force origin my-branch",
    "git push origin my-branch -f",
    "git push origin +my-branch",
    "git push origin :my-branch",
    "git push origin --delete my-branch",
    "git branch -D my-branch",
    "git reset --hard",
    "git stash",
    "git checkout main",
    "git rebase origin/dev",
    "git merge --abort",
  ])
    expect([command, effect(command)]).toEqual([command, "deny"])
})

test("a verb no rule names is not allowed", () => {
  expect(effect("rm -rf build")).toBe("ask")
  expect(effect("curl https://example.com")).toBe("ask")
})
