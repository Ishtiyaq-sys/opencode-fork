import { expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { DerivedChecks } from "@opencode/core/derived-checks"

const project = async (files: Record<string, string>) => {
  const dir = await fs.mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), "derived-"))
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true })
      await Bun.write(path.join(dir, name), content)
    }),
  )
  return dir
}

test("derives checks from package scripts, workflows and AGENTS.md, without duplicates", async () => {
  const dir = await project({
    "package.json": JSON.stringify({ scripts: { test: "x", typecheck: "y", dev: "z" } }),
    ".github/workflows/ci.yml": "jobs:\n  a:\n    steps:\n      - run: bun run typecheck\n      - run: echo hi\n      - run: cargo test\n",
    "AGENTS.md": "- Run `bun run check` from the root.\n- Start with `bun run dev`.\n",
  })
  expect((await DerivedChecks.derive(dir)).map((check) => `${check.command} <- ${check.source}`)).toEqual([
    "bun run typecheck <- package.json scripts.typecheck",
    "bun run test <- package.json scripts.test",
    "cargo test <- .github/workflows/ci.yml",
    "bun run check <- AGENTS.md",
  ])
})

test("a project with nothing says so", async () => {
  const dir = await project({ "README.md": "hi" })
  const checks = await DerivedChecks.derive(dir)
  expect(checks).toEqual([])
  expect(DerivedChecks.render(checks)).toContain("none found")
})

test("an unreadable package.json yields no scripts instead of failing", async () => {
  expect(await DerivedChecks.derive(await project({ "package.json": "{nope" }))).toEqual([])
})

test("flags a diff that removes assertions, skips a test or touches CI", () => {
  const diff = [
    "+++ b/.github/workflows/ci.yml",
    "+++ b/test/a.test.ts",
    "-  expect(a).toBe(1)",
    "-  expect(b).toBe(2)",
    "+  expect(a).toBe(1)",
    '+test.skip("later", () => {})',
  ].join("\n")
  expect(DerivedChecks.weakens(diff)).toEqual(["changes CI configuration under .github/", "removes more assertions than it adds", "skips a test"])
  expect(DerivedChecks.weakens("+++ b/src/a.ts\n-  const a = 1\n+  const a = 2")).toEqual([])
})

test("workingDiff reads uncommitted changes in a git checkout and is empty elsewhere", async () => {
  const dir = await project({ "a.test.ts": "expect(1).toBe(1)\n" })
  const git = (...args: string[]) =>
    Bun.spawnSync(["git", "-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: dir })
  git("init", "-q")
  git("add", ".")
  git("commit", "-qm", "init")
  await Bun.write(path.join(dir, "a.test.ts"), 'test.skip("x", () => {})\n')
  const diff = await DerivedChecks.workingDiff(dir)
  expect(DerivedChecks.weakens(diff)).toEqual(["removes more assertions than it adds", "skips a test"])
  expect(await DerivedChecks.workingDiff(await project({}))).toBe("")
})
