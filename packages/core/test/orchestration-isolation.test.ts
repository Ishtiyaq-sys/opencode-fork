import { describe, expect, test } from "bun:test"
import fs from "fs"
import os from "os"
import path from "path"
import { OrchestrationIsolation } from "@opencode/core/orchestration/isolation"

describe("S8, I10: where a worker runs follows how much its write scope can damage", () => {
  test.each([
    [["src/pay/*.ts"], "low"],
    [["src/pay/a.ts", "src/pay/b.ts"], "low"],
    [["src/a/*.ts", "src/b/*.ts", "src/c/*.ts", "src/d/*.ts"], "medium"],
    [["src/**/*.ts"], "medium"],
    [[], "high"],
    [["*"], "high"],
    [["package.json"], "high"],
    [["/etc/hosts"], "high"],
  ] as const)("%j is %s risk", (scope, expected) => {
    expect(OrchestrationIsolation.risk(scope)).toBe(expected)
  })

  test("low risk stays in place unless isolation is on; medium gets a worktree; high gets a container when one exists", () => {
    const low = ["src/pay/*.ts"]
    expect(OrchestrationIsolation.tier({ scope: low, isolateWorkers: false, container: true })).toBe("in-place")
    expect(OrchestrationIsolation.tier({ scope: low, isolateWorkers: true, container: true })).toBe("worktree")
    expect(OrchestrationIsolation.tier({ scope: ["src/**/*.ts"], isolateWorkers: false, container: true })).toBe("worktree")
    expect(OrchestrationIsolation.tier({ scope: [], isolateWorkers: false, container: true })).toBe("container")
    expect(OrchestrationIsolation.tier({ scope: [], isolateWorkers: false, container: false })).toBe("worktree")
  })

  test("the container wrapper mounts only the workspace and keeps the shell's own arguments", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "container-wrapper-"))
    const file = OrchestrationIsolation.containerWrapper({ dir, shell: "/bin/zsh", runtime: "/usr/bin/podman", workspace: "/work/wt it's", image: "bun:1" })
    expect(path.basename(file)).toBe("zsh")
    const text = fs.readFileSync(file, "utf8")
    expect(text).toContain(`exec '/usr/bin/podman' 'run' '--rm' '-i' '-v' '/work/wt it'\\''s:/work/wt it'\\''s' -w "$(pwd)" 'bun:1' /bin/sh "$@"`)
    expect(text.match(/'-v'/g)).toHaveLength(1)
    expect(fs.statSync(file).mode & 0o111).not.toBe(0)
  })
})
