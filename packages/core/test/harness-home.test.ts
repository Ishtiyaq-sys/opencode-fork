import { afterEach, describe, expect, test } from "bun:test"
import path from "path"
import { OrchestrationHome } from "@opencode/core/orchestration/home"
import { LaptopMacro } from "@opencode/core/orchestration/laptop/macro"
import { tmpdir } from "./fixture/tmpdir"

const previous = process.env.OPENCODE_HARNESS_HOME
afterEach(() => (previous === undefined ? delete process.env.OPENCODE_HARNESS_HOME : (process.env.OPENCODE_HARNESS_HOME = previous)))

describe("the harness home", () => {
  test("an absolute path is used, a relative one is refused, and the macro registry agrees", () => {
    process.env.OPENCODE_HARNESS_HOME = path.resolve("/tmp/harness-home-test")
    expect(OrchestrationHome.dir()).toBe("/tmp/harness-home-test")
    expect(LaptopMacro.home()).toBe("/tmp/harness-home-test")
    process.env.OPENCODE_HARNESS_HOME = "[object Object]"
    expect(() => OrchestrationHome.dir()).toThrow("absolute path")
    expect(() => LaptopMacro.home()).toThrow("absolute path")
  })

  test("the supervisor refuses a relative home before it writes anything", async () => {
    await using cwd = await tmpdir()
    const run = Bun.spawnSync(["bun", path.join(import.meta.dir, "../src/orchestration/supervisor/revive.ts"), "status"], {
      cwd: cwd.path,
      env: { ...process.env, OPENCODE_HARNESS_HOME: "[object Object]" },
    })
    expect(run.exitCode).not.toBe(0)
    expect(run.stderr.toString()).toContain("absolute path")
    expect(await Bun.file(path.join(cwd.path, "[object Object]")).exists()).toBe(false)
  })
})
