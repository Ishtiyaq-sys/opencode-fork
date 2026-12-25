import { expect, test } from "bun:test"
import { duration } from "@opencode/util/duration"

test("formats elapsed time, and never as 60.0s", () => {
  expect([850, 12_400, 59_949, 59_950, 59_999, 60_000, 185_000, 7_800_000, 100_800_000].map(duration)).toEqual([
    "850ms",
    "12.4s",
    "59.9s",
    "1m 0s",
    "1m 0s",
    "1m 0s",
    "3m 5s",
    "2h 10m",
    "1d 4h",
  ])
})
