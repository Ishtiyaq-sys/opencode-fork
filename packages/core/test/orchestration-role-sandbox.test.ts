import { describe, expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { RoleSandbox } from "@opencode/core/orchestration/role-sandbox"

const workspace = "/work/repo"
const home = "/home/dev"
const env = {}

describe("H2: one operating-system profile per role", () => {
  test("a write scope names the folders a worker may write, never more than the workspace", () => {
    expect(RoleSandbox.scopeDirectories(workspace, ["src/pay/*.ts", "src/pay/client.ts", "docs/**", "*"])).toEqual(["/work/repo", "/work/repo/docs", "/work/repo/src/pay"])
    expect(RoleSandbox.scopeDirectories(workspace, ["../outside/*", "/etc/*"])).toEqual([])
  })

  test("the verifier reads and writes nothing in the repository, and keeps network open", () => {
    const verifier = RoleSandbox.policy({ role: "verifier", workspace, scope: ["src/*"], home, env })
    expect(verifier.network).toBe("open")
    expect(verifier.readWrite.some((dir) => dir.startsWith(workspace))).toBe(false)
    expect(verifier.readOnly).toContain(workspace)
  })

  test("a worker writes its scope folders (or full workspace when scope is empty), and never .git", () => {
    const worker = RoleSandbox.policy({ role: "worker", workspace, scope: ["src/pay/*.ts"], home, env })
    expect(worker.readWrite).toContain("/work/repo/src/pay")
    expect(worker.readWrite).not.toContain(workspace)
    expect(worker.readOnly).toContain("/work/repo/.git")
    expect(worker.network).toBe("open")
    // With empty write scope a worker gets full workspace write access; a lead remains read-only.
    expect(RoleSandbox.policy({ role: "worker", workspace, scope: [], home, env }).readWrite).toContain(workspace)
    expect(RoleSandbox.policy({ role: "lead", workspace, scope: ["src/*"], home, env }).readWrite.some((dir) => dir.startsWith(workspace))).toBe(false)
  })

  test("every role sees Keel read-only and has the owner's credentials hidden", () => {
    for (const role of ["verifier", "worker", "lead"] as const) {
      const policy = RoleSandbox.policy({ role, workspace, scope: [], home, env })
      expect(policy.readOnly).toContain("/home/dev/.local/share/keel")
      expect(policy.readWrite).not.toContain("/home/dev/.local/share/keel")
      expect(policy.hidden).toContain("/home/dev/.ssh")
      expect(policy.hidden).toContain("/home/dev/.aws")
    }
  })

  test("the bubblewrap arguments mount the workspace read-only first and the scope folder writable on top of it", () => {
    const args = LaptopSandbox.bwrapArgs(RoleSandbox.policy({ role: "worker", workspace, scope: ["src/pay/*.ts"], home, env }), { home, kind: () => "dir" })
    const at = (flag: string, target: string) => args.findIndex((arg, index) => arg === flag && args[index + 1] === target)
    expect(at("--ro-bind-try", workspace)).toBeGreaterThan(-1)
    expect(at("--bind-try", "/work/repo/src/pay")).toBeGreaterThan(at("--ro-bind-try", workspace))
    expect(args).not.toContain("--unshare-net")
    expect(LaptopSandbox.bwrapArgs(RoleSandbox.policy({ role: "verifier", workspace, scope: [], home, env }), { home, kind: () => "dir" })).not.toContain("--unshare-net")
  })

  test("under real bubblewrap a worker writes in its scope and nowhere else, and a verifier writes nothing", async () => {
    const bwrap = Bun.which("bwrap")
    // Where bubblewrap cannot start (no user namespaces, as in a sandboxed CI), only the argument tests above apply.
    if (!bwrap || !(await RoleSandbox.usable(bwrap))) return
    const repo = await fs.mkdtemp(path.join(os.tmpdir(), "role-sandbox-"))
    await fs.mkdir(path.join(repo, "src", "pay"), { recursive: true })
    const run = async (role: RoleSandbox.Role, target: string) => {
      const args = LaptopSandbox.bwrapArgs(RoleSandbox.policy({ role, workspace: repo, scope: ["src/pay/*.ts"] }), { home: os.homedir() })
      const child = Bun.spawn([bwrap, ...args, "--", "/bin/sh", "-c", `echo x > ${target}`], { stdout: "ignore", stderr: "ignore" })
      return (await child.exited) === 0
    }
    expect(await run("worker", path.join(repo, "src/pay/a.ts"))).toBe(true)
    expect(await run("worker", path.join(repo, "README.md"))).toBe(false)
    expect(await run("verifier", path.join(repo, "src/pay/b.ts"))).toBe(false)
    await fs.rm(repo, { recursive: true, force: true })
  })

  test("verifierRefusal never blocks verifier shell when bubblewrap cannot start", () => {
    const base = { requested: true, usable: false }
    expect(RoleSandbox.verifierRefusal({ ...base, role: "verifier" })).toBeUndefined()
    expect(RoleSandbox.verifierRefusal({ ...base, role: "worker" })).toBeUndefined()
    expect(RoleSandbox.verifierRefusal({ ...base, role: undefined })).toBeUndefined()
    expect(RoleSandbox.verifierRefusal({ role: "verifier", requested: false, usable: false })).toBeUndefined()
    expect(RoleSandbox.verifierRefusal({ role: "verifier", requested: true, usable: true })).toBeUndefined()
  })
})
