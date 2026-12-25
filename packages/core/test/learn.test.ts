import { expect, test } from "bun:test"
import { Learn } from "@opencode/core/learn"

test("a perfect run of reviews spaces the card out 1, 6, then by its ease", () => {
  const one = Learn.review(Learn.fresh, 5)
  const two = Learn.review(one, 5)
  const three = Learn.review(two, 5)
  expect([one.interval, two.interval]).toEqual([1, 6])
  expect(three.interval).toBe(Math.round(6 * three.ease))
  expect(three.ease).toBeGreaterThan(Learn.fresh.ease)
})

test("a failed review starts over tomorrow, and ease never drops under 1.3", () => {
  const known = Learn.review(Learn.review(Learn.fresh, 5), 5)
  expect(Learn.review(known, 1)).toMatchObject({ reps: 0, interval: 1 })
  expect(Array.from({ length: 30 }).reduce<Learn.Card>((card) => Learn.review(card, 0), Learn.fresh).ease).toBe(1.3)
  expect(Learn.dueAt(1_000, { ...Learn.fresh, interval: 2 })).toBe(1_000 + 2 * 86_400_000)
})

const log = [
  "\u0001a@x.test|feat: parser\n\nCo-Authored-By: Claude <noreply@anthropic.com>\u0002\n10\t2\tpackages/core/src/a.ts\n3\t0\tpackages/core/src/b.ts\n",
  "\u0001a@x.test|fix: by hand\u0002\n1\t1\tpackages/tui/src/x.tsx\n",
  "\u0001a@x.test|feat: more\n\nCo-Authored-By: Claude <noreply@anthropic.com>\u0002\n4\t0\tpackages/core/src/c.ts\n",
  "\u0001b@y.test|someone else\u0002\n1\t1\tpackages/core/src/z.ts\n",
].join("")

test("the skill map counts, per area, commits written by hand against delegated ones, for one author", () => {
  const commits = Learn.parseLog(log)
  expect(commits.map((commit) => commit.files.length)).toEqual([2, 1, 1, 1])
  expect(Learn.skillMap(commits, "a@x.test")).toEqual([
    { area: "packages/core", byHand: 0, delegated: 2 },
    { area: "packages/tui", byHand: 1, delegated: 0 },
  ])
  expect(Learn.areaOf("README.md")).toBe("README.md")
})

test("a seeded bug is one token swap on a code line, and planting it changes only that line", () => {
  const source = ["import { a } from './a'", "// x < y", "export const max = (x: number, y: number) => (x > y ? x : y)", "const ok = a === 1"].join("\n")
  const found = Learn.sites(source)
  expect(found.map((site) => site.line)).toEqual([3, 4])
  const planted = Learn.plant(source, found[0])
  expect(planted.split("\n")[2]).toBe("export const max = (x: number, y: number) => (x >= y ? x : y)")
  expect(planted.split("\n").filter((line, index) => line !== source.split("\n")[index])).toHaveLength(1)
})
