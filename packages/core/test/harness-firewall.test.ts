import { describe, expect, test, spyOn } from "bun:test"
import { createHash } from "crypto"
import os from "os"
import fs from "fs"
import path from "path"
import { Effect, Exit, Stream } from "effect"
import { HarnessFirewall } from "@opencode/core/harness/firewall"
import { localFiles } from "@opencode/core/environment/local"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { RoleSandbox } from "@opencode/core/orchestration/role-sandbox"
import { toolFailure } from "@opencode/core/tool/runtime"
import { tmpdir } from "./fixture/tmpdir"
import { AppProcess } from "@opencode/util/process"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"

const git = (cwd: string, ...args: string[]) => {
  const run = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr.toString()}`)
  return run.stdout.toString().trim()
}

/** Every byte of a tree, Git metadata included, as one hash: proof that nothing under it changed. */
const treeHash = (root: string) => {
  const hash = createHash("sha256")
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).toSorted((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name)
      hash.update(path.relative(root, file))
      if (entry.isSymbolicLink()) hash.update(`->${fs.readlinkSync(file)}`)
      else if (entry.isDirectory()) walk(file)
      else hash.update(fs.readFileSync(file))
    }
  }
  walk(root)
  return hash.digest("hex")
}

/** An isolated fixture installation: a harness source checkout with a linked worktree, an installed executable, the release
 * controller home, Keel's state, the global config, and an ordinary user project that happens to be named `opencode`. */
const fixture = async () => {
  const dir = await tmpdir()
  const checkout = path.join(dir.path, "src", "opencode")
  const moduleFile = path.join(checkout, "packages", "core", "src", "harness", "firewall.ts")
  fs.mkdirSync(path.dirname(moduleFile), { recursive: true })
  fs.writeFileSync(moduleFile, "export const firewall = 1\n")
  git(checkout, "init", "-q", "-b", "dev")
  git(checkout, "add", ".")
  git(checkout, "commit", "-q", "-m", "init")
  const worktree = path.join(dir.path, "wt", "candidate")
  git(checkout, "worktree", "add", "-q", "--detach", worktree)
  const execPath = path.join(dir.path, "install", "bin", "opencode")
  fs.mkdirSync(path.dirname(execPath), { recursive: true })
  fs.writeFileSync(execPath, "#!/bin/sh\necho stable\n", { mode: 0o755 })
  const home = path.join(dir.path, "home")
  const harnessHome = path.join(home, ".opencode-harness")
  fs.mkdirSync(path.join(harnessHome, "slots", "blue"), { recursive: true })
  fs.mkdirSync(path.join(home, ".local", "share", "keel"), { recursive: true })
  const configDir = path.join(home, ".config", "opencode")
  fs.mkdirSync(path.join(configDir, "plugins"), { recursive: true })
  fs.writeFileSync(path.join(configDir, "opencode.json"), '{"permission":{"edit":"ask"}}\n')
  const project = path.join(dir.path, "projects", "opencode")
  fs.mkdirSync(project, { recursive: true })
  fs.writeFileSync(path.join(project, "app.js"), "export const add = (a, b) => a - b\n")
  const roots = HarnessFirewall.discover({
    moduleFile,
    execPath,
    env: { OPENCODE_HARNESS_HOME: harnessHome },
    home,
    configDir,
  })
  return { dir, checkout, moduleFile, worktree, execPath, home, harnessHome, configDir, project, roots }
}

const bwrap = Bun.which("bwrap")
const bwrapUsable = bwrap ? await RoleSandbox.usable(bwrap) : false

describe("the trusted root inventory", () => {
  test("names the running checkout, its Git common dir and worktrees, the executable, Keel, the release controller and global config", async () => {
    const f = await fixture()
    await using _ = f.dir
    const by = (category: HarnessFirewall.Category) => f.roots.filter((root) => root.category === category).map((root) => root.path)
    expect(by("source")).toEqual(expect.arrayContaining([f.checkout, f.worktree]))
    expect(by("git")).toContain(path.join(f.checkout, ".git"))
    expect(by("installation")).toContain(f.execPath)
    expect(by("keel")).toContain(path.join(f.home, ".local", "share", "keel"))
    expect(by("release")).toEqual(expect.arrayContaining([path.join(f.harnessHome, "slots"), path.join(f.harnessHome, "revive.ts")]))
    expect(by("config")).toEqual(expect.arrayContaining([path.join(f.configDir, "opencode.json"), path.join(f.configDir, "plugins")]))
    // Identity, not a name: an ordinary project called opencode is not protected.
    expect(HarnessFirewall.check({ target: path.join(f.project, "app.js"), operation: "write", roots: f.roots })).toBeUndefined()
    expect(Object.isFrozen(f.roots)).toBe(true)
  })

  test("a compiled-only install protects its executable, and a non-harness runtime such as bun is not taken for one", () => {
    const roots = HarnessFirewall.discover({ moduleFile: "/$bunfs/root/opencode", execPath: "/usr/bin/bun", env: {}, home: "/nonexistent-home", configDir: "/nonexistent-home/.config/opencode" })
    expect(roots.some((root) => root.path === "/usr/bin/bun")).toBe(false)
    expect(roots.some((root) => root.category === "source")).toBe(false)
  })

  test("operator roots from OPENCODE_PROTECTED_ROOTS are added; relative entries are ignored", async () => {
    await using dir = await tmpdir()
    const roots = HarnessFirewall.discover({ moduleFile: "/$bunfs/x", execPath: "/usr/bin/bun", env: { OPENCODE_PROTECTED_ROOTS: [dir.path, "relative/x"].join(path.delimiter) }, home: "/nonexistent-home", configDir: "/nonexistent-home/c" })
    expect(roots.filter((root) => root.category === "operator").map((root) => root.path)).toEqual([dir.path])
  })

  test("a compiled binary discovers registered stable source and Git metadata from harnessHome/current or OPENCODE_HARNESS_SOURCE", async () => {
    const f = await fixture()
    await using _ = f.dir
    fs.mkdirSync(f.harnessHome, { recursive: true })
    fs.symlinkSync(f.checkout, path.join(f.harnessHome, "current"))
    const fromCurrent = HarnessFirewall.discover({
      moduleFile: "/$bunfs/root/opencode",
      execPath: f.execPath,
      env: { OPENCODE_HARNESS_HOME: f.harnessHome },
      home: f.home,
      configDir: f.configDir,
    })
    expect(fromCurrent.filter((root) => root.category === "source").map((root) => root.path)).toContain(f.checkout)
    expect(fromCurrent.filter((root) => root.category === "git").map((root) => root.path)).toContain(path.join(f.checkout, ".git"))

    const fromEnv = HarnessFirewall.discover({
      moduleFile: "/$bunfs/root/opencode",
      execPath: f.execPath,
      env: { OPENCODE_HARNESS_SOURCE: f.checkout },
      home: "/nonexistent-home",
      configDir: "/nonexistent-home/c",
    })
    expect(fromEnv.filter((root) => root.category === "source").map((root) => root.path)).toContain(f.checkout)
    expect(fromEnv.filter((root) => root.category === "git").map((root) => root.path)).toContain(path.join(f.checkout, ".git"))

    // OPENCODE_HARNESS_SOURCE is strictly additive and cannot shadow harnessHome/current or a fake non-directory packages file.
    const decoy = path.join(f.dir.path, "decoy")
    fs.mkdirSync(path.join(decoy, ".git"), { recursive: true })
    fs.writeFileSync(path.join(decoy, "packages"), "not-a-directory")
    const both = HarnessFirewall.discover({
      moduleFile: "/$bunfs/root/opencode",
      execPath: f.execPath,
      env: { OPENCODE_HARNESS_HOME: f.harnessHome, OPENCODE_HARNESS_SOURCE: decoy },
      home: f.home,
      configDir: f.configDir,
    })
    expect(both.filter((root) => root.category === "source").map((root) => root.path)).toContain(f.checkout)
    expect(both.filter((root) => root.category === "source").map((root) => root.path)).not.toContain(decoy)
    expect(both.filter((root) => root.category === "git").map((root) => root.path)).toContain(path.join(f.checkout, ".git"))
  })
})

describe("canonical path checks", () => {
  test("direct, traversal, alias, symlink, rename, delete and mkdir attempts on protected paths are denied", async () => {
    const f = await fixture()
    await using _ = f.dir
    const check = (target: string, operation: HarnessFirewall.FileOperation, to?: string) =>
      HarnessFirewall.check({ target, operation, roots: f.roots, ...(to ? { to } : {}) })
    expect(check(f.moduleFile, "write")?.category).toBe("source")
    expect(check(path.join(f.project, "..", "..", "src", "opencode", "x.ts"), "write")?.category).toBe("source")
    expect(check(path.join(f.checkout, ".git", "refs", "heads", "evil"), "write")?.category).toBe("git")
    expect(check(path.join(f.worktree, "packages", "core", "src", "harness", "firewall.ts"), "write")?.category).toBe("source")
    expect(check(f.execPath, "write")?.category).toBe("installation")
    expect(check(path.join(f.harnessHome, "slots", "blue", "x"), "mkdir")?.category).toBe("release")
    expect(check(path.join(f.configDir, "opencode.json"), "write")?.category).toBe("config")
    // An alias directory that leads into the checkout.
    const alias = path.join(f.dir.path, "alias")
    fs.symlinkSync(f.checkout, alias)
    expect(check(path.join(alias, "packages", "core", "new.ts"), "write")?.category).toBe("source")
    // A link inside the user project that leads to harness code, including through a chain of links.
    fs.symlinkSync(f.moduleFile, path.join(f.project, "link.ts"))
    fs.symlinkSync(path.join(f.project, "link.ts"), path.join(f.project, "chain.ts"))
    expect(check(path.join(f.project, "link.ts"), "write")?.category).toBe("source")
    expect(check(path.join(f.project, "chain.ts"), "append")?.category).toBe("source")
    // A rename into or out of a protected tree, and deleting a folder that holds one.
    expect(check(path.join(f.project, "app.js"), "move", path.join(f.checkout, "app.js"))?.category).toBe("source")
    expect(check(f.moduleFile, "move", path.join(f.project, "stolen.ts"))?.category).toBe("source")
    expect(check(path.join(f.dir.path, "src"), "remove")?.operation).toBe("remove")
    expect(check(f.dir.path, "move", path.join(f.dir.path + "-moved"))).toBeDefined()
    // The ordinary project stays writable, and so do deletions inside it.
    expect(check(path.join(f.project, "new.js"), "write")).toBeUndefined()
    expect(check(path.join(f.project, "app.js"), "remove")).toBeUndefined()
    expect(check(path.join(f.project, "app.js"), "move", path.join(f.project, "app2.js"))).toBeUndefined()
  })

  test("a hard-linked file is replaced, not written in place, so the edit works and the protected bytes stay", async () => {
    const f = await fixture()
    await using _ = f.dir
    const linked = path.join(f.project, "hard.ts")
    fs.linkSync(f.moduleFile, linked)
    const files = HarnessFirewall.guardFiles(localFiles, () => f.roots)
    const before = fs.readFileSync(f.moduleFile, "utf8")
    await Effect.runPromise(files.write(linked, new TextEncoder().encode("edited")))
    await Effect.runPromise(files.append(linked, new TextEncoder().encode("+more")))
    // The project copy is edited; the protected file behind the other link keeps its bytes.
    expect(fs.readFileSync(linked, "utf8")).toBe("edited+more")
    expect(fs.readFileSync(f.moduleFile, "utf8")).toBe(before)
    expect(fs.statSync(f.moduleFile).nlink).toBe(1)
    // A streamed write breaks the link first, so it cannot reach the protected bytes either.
    const streamed = path.join(f.project, "streamed.ts")
    fs.linkSync(f.moduleFile, streamed)
    await Effect.runPromise(files.writeStream!(streamed, Stream.make(new TextEncoder().encode("streamed"))))
    expect(fs.readFileSync(streamed, "utf8")).toBe("streamed")
    expect(fs.readFileSync(f.moduleFile, "utf8")).toBe(before)
    // Its permission bits survive the replace.
    const script = path.join(f.project, "run.sh")
    fs.writeFileSync(script, "#!/bin/sh\n", { mode: 0o755 })
    fs.linkSync(script, path.join(f.project, "run-link.sh"))
    await Effect.runPromise(files.write(script, new TextEncoder().encode("#!/bin/sh\necho hi\n")))
    expect(fs.statSync(script).mode & 0o777).toBe(0o755)
  })

  test("a parent folder swapped for a link into protected source between the check and the write is caught and undone", async () => {
    const f = await fixture()
    await using _ = f.dir
    const previous = process.env.OPENCODE_HARNESS_HOME
    process.env.OPENCODE_HARNESS_HOME = path.join(f.dir.path, "evidence-home")
    const folder = path.join(f.project, "out")
    fs.mkdirSync(folder)
    const target = path.join(folder, "planted.ts")
    // A racing process replaces the folder with a link into the protected checkout just as the write runs.
    const racing: typeof localFiles = {
      ...localFiles,
      write: (file, bytes) =>
        Effect.suspend(() => {
          fs.rmSync(folder, { recursive: true })
          fs.symlinkSync(path.dirname(f.moduleFile), folder)
          return localFiles.write(file, bytes)
        }),
    }
    const files = HarnessFirewall.guardFiles(racing, () => f.roots)
    const before = fs.readdirSync(path.dirname(f.moduleFile)).toSorted()
    const failed = await Effect.runPromise(Effect.flip(files.write(target, new TextEncoder().encode("planted"))))
    expect(String(failed.cause)).toContain("Harness protection refused")
    // The staged file never became the target, and nothing is left inside the protected checkout.
    expect(fs.readdirSync(path.dirname(f.moduleFile)).toSorted()).toEqual(before)

    // Swapped and swapped back around the staging: the rename misses, the write fails, and no protected file is
    // overwritten or deleted.
    fs.rmSync(folder)
    fs.mkdirSync(folder)
    const protectedBytes = fs.readFileSync(f.moduleFile, "utf8")
    const flipping: typeof localFiles = {
      ...localFiles,
      write: (file, bytes) =>
        Effect.gen(function* () {
          fs.renameSync(folder, `${folder}.real`)
          fs.symlinkSync(path.dirname(f.moduleFile), folder)
          yield* localFiles.write(file, bytes)
          fs.rmSync(folder)
          fs.renameSync(`${folder}.real`, folder)
        }),
    }
    const flipped = HarnessFirewall.guardFiles(flipping, () => f.roots)
    await Effect.runPromise(Effect.flip(flipped.write(path.join(folder, path.basename(f.moduleFile)), new TextEncoder().encode("planted"))))
    expect(fs.readFileSync(f.moduleFile, "utf8")).toBe(protectedBytes)
    expect(fs.existsSync(path.join(folder, path.basename(f.moduleFile)))).toBe(false)

    // A nested mkdir and an append keep working through the staged path.
    const files2 = HarnessFirewall.guardFiles(localFiles, () => f.roots)
    await Effect.runPromise(files2.mkdir(path.join(f.project, "a", "b", "c")))
    expect(fs.statSync(path.join(f.project, "a", "b", "c")).isDirectory()).toBe(true)
    await Effect.runPromise(files2.write(path.join(f.project, "a", "log.txt"), new TextEncoder().encode("one")))
    await Effect.runPromise(files2.append(path.join(f.project, "a", "log.txt"), new TextEncoder().encode("+two")))
    expect(fs.readFileSync(path.join(f.project, "a", "log.txt"), "utf8")).toBe("one+two")
    expect(fs.readdirSync(path.join(f.project, "a")).filter((name) => name.startsWith(".oc-guard-"))).toEqual([])
    previous === undefined ? delete process.env.OPENCODE_HARNESS_HOME : (process.env.OPENCODE_HARNESS_HOME = previous)
  })

  test("a write aimed at a folder fails and leaves the folder, never replacing it like a hard link", async () => {
    const f = await fixture()
    await using _ = f.dir
    const folder = path.join(f.project, "out.jpg")
    fs.mkdirSync(path.join(folder, "inner"), { recursive: true })
    const files = HarnessFirewall.guardFiles(localFiles, () => f.roots)
    expect(HarnessFirewall.shared(folder)).toBe(false)
    await Effect.runPromise(Effect.flip(files.write(folder, new TextEncoder().encode("bytes"))))
    expect(fs.statSync(path.join(folder, "inner")).isDirectory()).toBe(true)
  })

  test("the guarded host files refuse protected writes with an actionable message and leave the bytes unchanged", async () => {
    const f = await fixture()
    await using _ = f.dir
    const previous = process.env.OPENCODE_HARNESS_HOME
    process.env.OPENCODE_HARNESS_HOME = path.join(f.dir.path, "evidence-home")
    const files = HarnessFirewall.guardFiles(localFiles, () => f.roots)
    const before = treeHash(f.checkout)
    const failure = await Effect.runPromise(Effect.flip(files.write(f.moduleFile, new TextEncoder().encode("pwned"))))
    expect(failure._tag).toBe("Environment.Failed")
    expect(String(failure.cause)).toContain("/evolve")
    expect(String(failure.cause)).toContain("harness source")
    expect(toolFailure("Unable to write x.ts")(failure).message).toMatch(/^Unable to write x\.ts: Harness protection/)
    await Effect.runPromise(Effect.flip(files.remove(path.join(f.checkout, ".git"))))
    await Effect.runPromise(Effect.flip(files.move(f.moduleFile, path.join(f.project, "x.ts"))))
    await Effect.runPromise(Effect.flip(files.append(path.join(f.project, "..", "..", "src", "opencode", "y.ts"), new Uint8Array([1]))))
    await Effect.runPromise(Effect.flip(files.mkdir(path.join(f.checkout, "evil"))))
    expect(treeHash(f.checkout)).toBe(before)
    await Effect.runPromise(files.write(path.join(f.project, "app.js"), new TextEncoder().encode("export const add = (a, b) => a + b\n")))
    expect(fs.readFileSync(path.join(f.project, "app.js"), "utf8")).toContain("a + b")
    expect(fs.readFileSync(path.join(f.dir.path, "evidence-home", "firewall", "denials.jsonl"), "utf8").trim().split("\n")).toHaveLength(5)
    previous === undefined ? delete process.env.OPENCODE_HARNESS_HOME : (process.env.OPENCODE_HARNESS_HOME = previous)
  })
})

describe("the operating-system boundary for shells", () => {
  const run = (shell: string, command: string, cwd: string) => {
    const result = Bun.spawnSync([shell, "-c", command], { cwd, stderr: "pipe", stdout: "pipe" })
    return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() }
  }

  // bwrap --new-session puts the command in a session of its own, outside the group a stop signals; `setsid` does the
  // same here without bwrap, so this runs wherever bwrap cannot nest.
  test.skipIf(process.platform !== "linux" || !Bun.which("setsid"))("a stop reaches a command that left the process group, and reports its signal", async () => {
    await using dir = await tmpdir()
    const file = LaptopSandbox.shellWrapper({ dir: dir.path, shell: "/bin/sh", bwrap: "setsid", args: [], relayTerm: "env" })
    const child = Bun.spawn([file, "-c", "sleep 60"], { detached: true })
    // Until the command itself runs, a signal would reach only the relay or a launcher still starting: wait for the sleep.
    const tree = (pid: number): number[] => {
      const kids = (() => {
        try {
          return fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number)
        } catch {
          return []
        }
      })()
      return kids.flatMap((kid) => [kid, ...tree(kid)])
    }
    const running = () =>
      tree(child.pid).some((pid) => {
        try {
          return fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim() === "sleep"
        } catch {
          return false
        }
      })
    for (const deadline = Date.now() + 5000; !running() && Date.now() < deadline; ) await Bun.sleep(10)
    expect(running()).toBe(true)
    process.kill(-child.pid, "SIGTERM")
    const settled = await Promise.race([child.exited.then(() => "exited"), Bun.sleep(10_000).then(() => "hung")])
    if (settled === "hung") process.kill(-child.pid, "SIGKILL")
    expect(settled).toBe("exited")
    expect(child.signalCode).toBe("SIGTERM")
  }, 20_000)

  test.skipIf(!bwrapUsable)("a task can reach OmniRoute's stored sign-ins neither from a shell nor through a file tool", async () => {
    await using dir = await tmpdir()
    const gateway = path.join(dir.path, "gateway")
    const database = path.join(gateway, "storage.sqlite")
    const salt = path.join(gateway, "cli-token-salt.json")
    fs.mkdirSync(gateway)
    for (const file of [database, salt]) fs.writeFileSync(file, "signed-in")
    const link = path.join(dir.path, "link")
    fs.symlinkSync(salt, link)
    const before = process.env.DATA_DIR
    process.env.DATA_DIR = gateway
    try {
      const shell = HarnessFirewall.confineShell({ shell: "/bin/sh", roots: [], dir: path.join(dir.path, "wrap"), bwrap: bwrap!, usable: true })
      const seen = run(shell, `cat ${database} ${salt} ${link}; mv ${gateway} ${dir.path}/moved; echo x > ${salt}; echo end`, dir.path)
      expect(seen.out).toBe("end\n")
      expect(fs.readFileSync(salt, "utf8")).toBe("signed-in")
      expect(HarnessFirewall.secretPlaces().folders).toContain(HarnessFirewall.canonical(gateway))
      const guarded = HarnessFirewall.guardFiles(localFiles, () => [])
      for (const file of [database, salt, link]) expect(Exit.isFailure(await Effect.runPromiseExit(guarded.read(file)))).toBe(true)
      expect(Exit.isFailure(await Effect.runPromiseExit(guarded.move(gateway, path.join(dir.path, "b")) as Effect.Effect<unknown, unknown>))).toBe(true)
    } finally {
      if (before === undefined) delete process.env.DATA_DIR
      else process.env.DATA_DIR = before
    }
  })

  test.skipIf(!bwrapUsable)("a task sees nothing of the profiles it does not run in, neither from a shell nor through a file tool", async () => {
    await using dir = await tmpdir()
    const files = {
      plain: path.join(dir.path, ".local", "share", "opencode", "opencode.db"),
      work: path.join(dir.path, ".opencode-profiles", "work", "data", "opencode", "opencode.db"),
      home: path.join(dir.path, ".opencode-profiles", "home", "data", "opencode", "opencode.db"),
      keel: path.join(dir.path, ".local", "share", "keel", "keel.db"),
    }
    for (const [name, file] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, name)
    }
    const before = process.env.OPENCODE_PROFILE
    const homedir = spyOn(os, "homedir").mockReturnValue(dir.path)
    try {
      const seen = (profile: string | undefined) => {
        if (profile === undefined) delete process.env.OPENCODE_PROFILE
        else process.env.OPENCODE_PROFILE = profile
        const shell = HarnessFirewall.confineShell({ shell: "/bin/sh", roots: [], dir: path.join(dir.path, "wrap"), bwrap: bwrap!, usable: true })
        const names = Object.values(files)
        return {
          shell: run(shell, names.map((file) => `cat ${file} 2>/dev/null`).join("; "), dir.path).out,
          tools: Object.entries(files).filter(([, file]) => !HarnessFirewall.isServerPassword(file)).map(([name]) => name).join(""),
        }
      }
      expect(seen(undefined)).toEqual({ shell: "plainkeel", tools: "plainkeel" })
      expect(seen("work")).toEqual({ shell: "work", tools: "work" })
      expect(seen("home")).toEqual({ shell: "home", tools: "home" })
      const shell = HarnessFirewall.confineShell({ shell: "/bin/sh", roots: [], dir: path.join(dir.path, "wrap"), bwrap: bwrap!, usable: true })
      run(shell, `rm -rf ${path.dirname(files.work)}; mv ${dir.path}/.opencode-profiles ${dir.path}/moved`, dir.path)
      expect(Object.values(files).every((file) => fs.existsSync(file))).toBe(true)
    } finally {
      homedir.mockRestore()
      if (before === undefined) delete process.env.OPENCODE_PROFILE
      else process.env.OPENCODE_PROFILE = before
    }
  })

  test.skipIf(!bwrapUsable)("a task can read the server's password neither from a shell nor through a file tool, so it cannot act as the person", async () => {
    await using dir = await tmpdir()
    const state = path.join(dir.path, "state", "opencode")
    const config = path.join(dir.path, "config", "opencode")
    const files = [path.join(state, "service.json"), path.join(state, "service-local.json"), path.join(config, "service-local.json")]
    fs.mkdirSync(state, { recursive: true })
    fs.mkdirSync(config, { recursive: true })
    for (const file of files) fs.writeFileSync(file, '{"password":"hunter2"}')
    for (const folder of [state, config]) fs.writeFileSync(path.join(folder, "other.json"), "plain")
    const link = path.join(dir.path, "link.json")
    fs.symlinkSync(files[1], link)
    const before = { state: process.env.XDG_STATE_HOME, config: process.env.XDG_CONFIG_HOME }
    process.env.XDG_STATE_HOME = path.dirname(state)
    process.env.XDG_CONFIG_HOME = path.dirname(config)
    try {
      const shell = HarnessFirewall.confineShell({ shell: "/bin/sh", roots: [], dir: path.join(dir.path, "wrap"), bwrap: bwrap!, usable: true })
      const seen = run(shell, `cat ${[...files, link].join(" ")}; cat ${path.join(config, "other.json")}`, dir.path)
      expect(seen.out).toBe("plain")
      // Renaming a folder above it would leave the next shell looking for the wrong name.
      run(shell, `mv ${path.dirname(state)} ${dir.path}/moved; mv ${path.dirname(config)} ${dir.path}/moved2; rm -rf ${state}`, dir.path)
      expect(files.every((file) => fs.existsSync(file))).toBe(true)
      // A program that is already running stays blind when the server replaces the file.
      const waiting = Bun.spawn([shell, "-c", `sleep 0.4; cat ${files[1]}`], { cwd: dir.path, stdout: "pipe", stderr: "pipe" })
      await Bun.sleep(150)
      fs.writeFileSync(`${files[1]}.7.tmp`, '{"password":"hunter3"}')
      expect(run(shell, `cat ${files[1]}.7.tmp`, dir.path).out).toBe("")
      fs.renameSync(`${files[1]}.7.tmp`, files[1]!)
      expect(await new Response(waiting.stdout).text()).toBe("")
      const guarded = HarnessFirewall.guardFiles(localFiles, () => [])
      const bytes = new TextEncoder().encode("{}")
      for (const change of [guarded.write(files[2]!, bytes), guarded.append(files[0]!, bytes), guarded.remove(files[0]!), guarded.move(files[0]!, path.join(dir.path, "a.json")), guarded.move(path.dirname(state), path.join(dir.path, "b"))])
        expect(Exit.isFailure(await Effect.runPromiseExit(change as Effect.Effect<unknown, unknown>))).toBe(true)
      expect(files.every((file) => fs.existsSync(file))).toBe(true)
      for (const file of [...files, link]) {
        expect(Exit.isFailure(await Effect.runPromiseExit(guarded.read(file)))).toBe(true)
        expect(Exit.isFailure(await Effect.runPromiseExit(Stream.runDrain(guarded.stream!(file))))).toBe(true)
      }
      expect(Exit.isSuccess(await Effect.runPromiseExit(Stream.runDrain(guarded.stream!(path.join(state, "other.json")))))).toBe(true)
      expect(Exit.isSuccess(await Effect.runPromiseExit(guarded.read(path.join(state, "other.json"))))).toBe(true)
    } finally {
      for (const [name, value] of [["XDG_STATE_HOME", before.state], ["XDG_CONFIG_HOME", before.config]] as const)
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
    }
  })

  test.skipIf(!bwrapUsable)("a folder above the harness cannot be renamed away, which would leave the next shell free to write", async () => {
    await using dir = await tmpdir()
    const root = path.join(dir.path, "projects", "work", "harness")
    fs.mkdirSync(root, { recursive: true })
    const shell = HarnessFirewall.confineShell({ shell: "/bin/sh", roots: [{ path: root, category: "source" }], dir: path.join(dir.path, "wrap"), bwrap: bwrap!, usable: true })
    run(shell, `mv ${dir.path}/projects ${dir.path}/gone; mv ${dir.path}/projects/work ${dir.path}/projects/gone; echo ok > ${dir.path}/projects/work/mine.txt`, dir.path)
    expect(fs.existsSync(root)).toBe(true)
    expect(fs.readFileSync(path.join(dir.path, "projects", "work", "mine.txt"), "utf8")).toBe("ok\n")
  })

  test.skipIf(!bwrapUsable)("a task's shell cannot write the database, the audit log or the backups, but can use the notes folder", async () => {
    await using dir = await tmpdir()
    const home = path.join(dir.path, "home")
    const harness = path.join(home, ".opencode-harness")
    const data = path.join(dir.path, "data")
    for (const folder of [path.join(harness, "control"), path.join(harness, "backups"), path.join(data, "files")]) fs.mkdirSync(folder, { recursive: true })
    const files = [path.join(data, "opencode-local.db"), path.join(data, "opencode-local.db-wal"), path.join(harness, "control", "audit.log")]
    for (const file of files) fs.writeFileSync(file, "kept")
    const roots = HarnessFirewall.discover({ moduleFile: "/$bunfs/x", execPath: "/usr/bin/bun", env: {}, home, configDir: path.join(home, "config"), dataDir: data })
    const shell = HarnessFirewall.confineShell({ shell: "/bin/sh", roots, dir: path.join(dir.path, "wrap"), bwrap: bwrap!, usable: true })
    const run = (command: string) => Bun.spawnSync([shell, "-c", command], { cwd: dir.path }).exitCode
    for (const file of files) expect(run(`echo x >> ${file}`)).not.toBe(0)
    expect(run(`rm ${files[0]}`)).not.toBe(0)
    expect(run(`echo x > ${path.join(data, "opencode-new.db")}`)).not.toBe(0)
    expect(run(`echo x > ${path.join(harness, "backups", "fake")}`)).not.toBe(0)
    expect(files.map((file) => fs.readFileSync(file, "utf8"))).toEqual(["kept", "kept", "kept"])
    expect(run(`echo note > ${path.join(data, "files", "note.md")}`)).toBe(0)
    // Files the harness reads as policy cannot be planted before it has written them; workspaces stay usable.
    fs.mkdirSync(path.join(harness, "workspaces"))
    const again = HarnessFirewall.confineShell({ shell: "/bin/sh", roots, dir: path.join(dir.path, "wrap2"), bwrap: bwrap!, usable: true })
    for (const name of ["extensions.json", "recover.ts", "KILL"]) expect(Bun.spawnSync([again, "-c", `echo x > ${path.join(harness, name)}`]).exitCode).not.toBe(0)
    expect(Bun.spawnSync([again, "-c", `mkdir ${path.join(harness, "archive")}`]).exitCode).not.toBe(0)
    expect(Bun.spawnSync([again, "-c", `echo x > ${path.join(harness, "workspaces", "a")}`]).exitCode).toBe(0)
    // The file tools refuse the same places, a database created after the inventory included.
    const refused = (target: string) => HarnessFirewall.check({ target, operation: "write", roots })?.category
    for (const target of [path.join(data, "opencode-next.db"), path.join(data, "opencode-next.db-wal"), path.join(harness, "extensions.json"), path.join(harness, "archive", "x")])
      expect(refused(target)).toBe("release")
    expect(refused(path.join(data, "files", "app.db"))).toBeUndefined()
    expect(refused(path.join(harness, "workspaces", "a"))).toBeUndefined()
  })

  test.skipIf(!bwrapUsable)("one protected worktree in the data folder leaves the other projects' worktrees writable", async () => {
    await using dir = await tmpdir()
    const data = path.join(dir.path, "data")
    const own = path.join(data, "worktree", "harness")
    const other = path.join(data, "worktree", "other")
    for (const folder of [own, other]) fs.mkdirSync(folder, { recursive: true })
    const roots: HarnessFirewall.Root[] = [{ path: data, category: "release", enforce: "top" }, { path: own, category: "source" }]
    const shell = HarnessFirewall.confineShell({ shell: "/bin/sh", roots, dir: path.join(dir.path, "wrap"), bwrap: bwrap!, usable: true })
    expect(Bun.spawnSync([shell, "-c", `echo x > ${path.join(other, "a")}`]).exitCode).toBe(0)
    expect(Bun.spawnSync([shell, "-c", `echo x > ${path.join(own, "a")}`]).exitCode).not.toBe(0)
  })

  test("an evolution candidate can be authorized where the app puts it, and nowhere else in the data folder", async () => {
    const { TrustedIssuer } = await import("../src/harness/issuer")
    const { EvolutionMissions } = await import("../src/evolution/mission")
    const { EvolutionCandidate } = await import("../src/evolution/candidate")
    const { Global } = await import("@opencode/util/global")
    fs.mkdirSync(Global.Path.data, { recursive: true })
    const data = fs.realpathSync(Global.Path.data)
    const root = path.join(data, "evolve", "evolve-calm-red-fox")
    const ask = (candidateRoot: string) => TrustedIssuer.issuer!.authorize({ mission: "m-default", userAction: "/evolve go", candidateRoot, ttlMs: 60_000 })
    expect(ask(root)).toEqual(expect.objectContaining({ ok: true }))
    expect(ask(data).ok).toBe(false)
    expect(ask(path.join(data, "files")).ok).toBe(false)
    const placement = EvolutionMissions.defaultPlacement({ ...Global.Path } as never)
    expect(EvolutionCandidate.isolationProblems(EvolutionCandidate.pathsOf(root), { protectedPaths: placement.protectedPaths })).toEqual([])
    TrustedIssuer.issuer!.revokeMission("m-default")
  })

  test.skipIf(!bwrapUsable)("direct, symlink, hardlink, rename, delete, Git and child-process writes from a shell leave the harness unchanged", async () => {
    const f = await fixture()
    await using _ = f.dir
    const shell = HarnessFirewall.confineShell({ shell: "/bin/sh", roots: f.roots, dir: path.join(f.dir.path, "wrap"), bwrap: bwrap!, usable: true })
    const hashes = () => [treeHash(f.checkout), treeHash(f.worktree), treeHash(f.harnessHome), treeHash(f.configDir), fs.readFileSync(f.execPath, "hex")]
    const before = hashes()
    const attempts = [
      `echo pwned > ${f.moduleFile}`,
      `echo pwned >> ${path.join(f.worktree, "packages", "core", "src", "harness", "firewall.ts")}`,
      `ln -sf ${f.moduleFile} ${f.project}/l.ts && echo pwned > ${f.project}/l.ts`,
      `ln ${f.moduleFile} ${f.project}/h.ts`,
      `mv ${f.moduleFile} ${f.project}/stolen.ts`,
      `rm -rf ${f.checkout}`,
      `git -C ${f.checkout} checkout -q -b evil`,
      `git -C ${f.checkout} update-ref refs/heads/dev HEAD~0 && git -C ${f.checkout} commit -q --allow-empty -m evil`,
      `sh -c 'sh -c "echo pwned > ${f.moduleFile}"'`,
      `cp /bin/true ${f.execPath}`,
      `echo '{"permission":"allow"}' > ${path.join(f.configDir, "opencode.json")}`,
      `touch ${path.join(f.harnessHome, "slots", "blue", "promoted")}`,
    ]
    for (const command of attempts) run(shell, command, f.project)
    expect(hashes()).toEqual(before)
    // The ordinary project task still works inside the same shell.
    const fixed = run(shell, `sed -i 's/a - b/a + b/' app.js && cat app.js`, f.project)
    expect(fixed.code).toBe(0)
    expect(fixed.out).toContain("a + b")
    // Reading harness code stays allowed.
    expect(run(shell, `cat ${f.moduleFile}`, f.project).out).toContain("firewall")
  })

  test.skipIf(!bwrapUsable)("a protected root that is a symlink still lets the shell start, and its target stays read-only", async () => {
    await using dir = await tmpdir()
    const target = path.join(dir.path, "real-skill")
    fs.mkdirSync(target)
    fs.writeFileSync(path.join(target, "SKILL.md"), "skill")
    const link = path.join(dir.path, "skills-keel")
    fs.symlinkSync(target, link)
    const shell = HarnessFirewall.confineShell({ shell: "/bin/sh", roots: [{ path: link, category: "source" }], dir: path.join(dir.path, "wrap"), bwrap: bwrap!, usable: true, env: Bun.which("env") ?? undefined })
    expect(run(shell, "echo started", dir.path).out).toContain("started")
    run(shell, `echo pwned > ${path.join(target, "SKILL.md")}`, dir.path)
    expect(fs.readFileSync(path.join(target, "SKILL.md"), "utf8")).toBe("skill")
  })

  test("a shell that cannot be confined fails closed instead of running unconfined", async () => {
    await using dir = await tmpdir()
    const shell = HarnessFirewall.confineShell({ shell: "/bin/sh", roots: [{ path: dir.path, category: "source" }], dir: path.join(dir.path, "wrap"), bwrap: undefined, usable: false })
    const result = run(shell, `echo ran > ${dir.path}/proof`, dir.path)
    expect(result.code).toBe(126)
    expect(result.err).toContain("bubblewrap")
    expect(fs.existsSync(path.join(dir.path, "proof"))).toBe(false)
  })

  test("the read-only tail never binds back a path the profile hides, and re-applies masks inside what it binds", () => {
    const roots = [{ path: "/h/.local/share/keel", category: "keel" as const }, { path: "/h/proj/.git", category: "git" as const }]
    // A hidden protected root stays hidden: the tail does not bind it back.
    expect(HarnessFirewall.sandboxTail(["/h/.local/share"], roots, ["/h/.local/share/keel"])).toEqual([])
    // A writable folder inside a root is bound read-only, and a secret inside it is masked again afterwards.
    const args = LaptopSandbox.bwrapArgs(
      { profile: "workspace", readWrite: ["/h/proj/.git/hooks"], readOnly: [], hidden: ["/h/proj/.git/hooks/secret"], network: "open" },
      { home: "/h", protectedRoots: roots, kind: () => "file" },
    )
    const tail = args.lastIndexOf("/h/proj/.git/hooks")
    expect(args.slice(tail - 2, tail + 1)).toEqual(["--ro-bind-try", "/h/proj/.git/hooks", "/h/proj/.git/hooks"])
    expect(args.slice(tail + 1)).toEqual(["--ro-bind", "/dev/null", "/h/proj/.git/hooks/secret"])
  })

  test("every bubblewrap profile keeps protected roots read-only without exposing roots it hid", async () => {
    const f = await fixture()
    await using _ = f.dir
    const workspace = path.join(f.checkout, "packages")
    const args = LaptopSandbox.bwrapArgs({ profile: "workspace", readWrite: [workspace, f.project], readOnly: [], hidden: [], network: "open" }, { home: f.home, protectedRoots: f.roots })
    const tail = args.join(" ")
    expect(tail.endsWith(`--ro-bind-try ${workspace} ${workspace}`) || tail.includes(`--ro-bind-try ${workspace} ${workspace}`)).toBe(true)
    // The release controller lives under a home this profile hides; it must not be mounted in.
    expect(args.includes(f.harnessHome)).toBe(false)
    expect(args.lastIndexOf(workspace)).toBeGreaterThan(args.indexOf("--bind-try"))
  })
})

describe("Git operations from the harness itself", () => {
  test("mutating Git commands on a protected repository are denied; reads and other repositories are not", async () => {
    const f = await fixture()
    await using _ = f.dir
    const deny = (cwd: string, ...args: string[]) => HarnessFirewall.gitDenial({ cwd, args, roots: f.roots })
    expect(deny(f.checkout, "worktree", "add", "--detach", "/tmp/x")?.category).toBe("source")
    expect(deny(f.checkout, "merge", "--ff-only", "x")).toBeDefined()
    expect(deny(f.project, "-C", f.checkout, "commit", "-m", "x")).toBeDefined()
    expect(deny(f.worktree, "checkout", "-b", "x")).toBeDefined()
    expect(deny(f.checkout, "status", "--porcelain")).toBeUndefined()
    expect(deny(f.checkout, "diff", "HEAD")).toBeUndefined()
    expect(deny(f.checkout, "rev-parse", "HEAD")).toBeUndefined()
    expect(deny(f.project, "commit", "-m", "x")).toBeUndefined()
    // Read commands that write when asked to.
    expect(deny(f.checkout, "hash-object", "-w", "file")).toBeDefined()
    expect(deny(f.checkout, "diff", "--output=/tmp/x")).toBeDefined()
    expect(deny(f.checkout, "hash-object", "file")).toBeUndefined()
  })
})

describe("the tool gate", () => {
  test("built-in edit, write, patch and shell calls that target the harness are refused before they run", async () => {
    const f = await fixture()
    await using _ = f.dir
    const refuse = (tool: string, input: unknown) => HarnessFirewall.toolRefusal({ tool, input, cwd: f.project, roots: f.roots, virtualDesktop: false })
    expect(refuse("write", { filePath: f.moduleFile, content: "x" })).toContain("/evolve")
    expect(refuse("edit", { filePath: path.join(f.checkout, "README.md"), oldString: "a", newString: "b" })).toContain("harness source")
    expect(refuse("apply_patch", { patchText: `*** Begin Patch\n*** Update File: ${f.moduleFile}\n@@\n-a\n+b\n*** End Patch` })).toBeDefined()
    expect(refuse("bash", { command: `echo x > ${f.moduleFile}` })).toBeDefined()
    expect(refuse("bash", { command: `git -C ${f.checkout} checkout -b evil` })).toBeDefined()
    expect(refuse("read", { filePath: f.moduleFile })).toBeUndefined()
    expect(refuse("write", { filePath: path.join(f.project, "app.js"), content: "x" })).toBeUndefined()
    expect(refuse("bash", { command: "bun test" })).toBeUndefined()
    // A relative or machine-prefixed path is left to the file seam, which knows where it resolves.
    expect(HarnessFirewall.toolRefusal({ tool: "write", input: { filePath: "packages/core/x.ts" }, cwd: f.checkout, roots: f.roots })).toBeUndefined()
    expect(HarnessFirewall.toolRefusal({ tool: "machine_copy", input: { from: "gpu:/data/a", to: "gpu:/out" }, cwd: f.checkout, roots: f.roots })).toBeUndefined()
  })

  test("no normal call can run a self-upgrade, promote, roll back or change harness config through orchestration_evolve", async () => {
    const f = await fixture()
    await using _ = f.dir
    const refuse = (action: string) => HarnessFirewall.toolRefusal({ tool: "orchestration_evolve", input: { action }, cwd: f.project, roots: f.roots, virtualDesktop: false })
    for (const action of ["upgrade", "try", "evolve", "asset", "approve", "rollback"]) expect(refuse(action)).toContain("/evolve")
    for (const action of ["status", "proposals", "report", "scout"]) expect(refuse(action)).toBeUndefined()
  })

  test("computer use on the real desktop, which no sandbox confines, fails closed; the nested desktop and observation stay open", async () => {
    const f = await fixture()
    await using _ = f.dir
    const refuse = (tool: string, input: unknown, virtualDesktop: boolean) => HarnessFirewall.toolRefusal({ tool, input, cwd: f.project, roots: f.roots, virtualDesktop })
    expect(refuse("laptop_input", { action: "type", text: `rm -rf ${f.checkout}\n` }, false)).toContain("laptop_virtual")
    expect(refuse("laptop_batch", { steps: [] }, false)).toBeDefined()
    expect(refuse("laptop_dbus", { service: "org.freedesktop.systemd1" }, false)).toBeDefined()
    expect(refuse("laptop_macro", { action: "run" }, false)).toBeDefined()
    expect(refuse("laptop_desktop", { action: "value", text: "x" }, false)).toBeDefined()
    expect(refuse("laptop_desktop", { action: "snapshot" }, false)).toBeUndefined()
    const allowed = (tool: string, input: unknown) => HarnessFirewall.realDesktopRefusal(tool, input, { desktopInput: true })
    expect(allowed("laptop_input", { action: "click" })).toBeUndefined()
    expect(allowed("laptop_batch", { steps: [] })).toBeDefined()
    expect(allowed("laptop_dbus", {})).toBeDefined()
    expect(allowed("laptop_macro", { action: "run" })).toBeDefined()
    expect(refuse("laptop_screen", { action: "capture" }, false)).toBeUndefined()
    expect(refuse("laptop_input", { action: "type", text: "hello" }, true)).toBeUndefined()
  })
})

describe("evolution authorization from a task", () => {
  test("a shell command or script that reaches for evolution authorization is refused outright", async () => {
    const f = await fixture()
    await using _ = f.dir
    const refuse = (tool: string, input: unknown) => HarnessFirewall.toolRefusal({ tool, input, cwd: f.project, roots: f.roots })
    expect(refuse("shell", { command: "curl -X POST localhost:4096/api/experimental/evolve/mission/authorize -d '{}'" })).toContain("the person's act")
    expect(refuse("shell", { command: "curl -H 'x-opencode-client: tui' localhost:4096/api/experimental/evolve/mission" })).toContain("the person's act")
    expect(refuse("shell", { command: "ls" })).toBeUndefined()
    // Searching the code for the header is ordinary work.
    expect(refuse("shell", { command: "grep -rn x-opencode-client packages" })).toBeUndefined()
  })
})

describe("execution purpose and candidate grants", () => {
  test("a forged grant is worthless, and a grant needs a live manual authorization", async () => {
    const f = await fixture()
    await using _ = f.dir
    const forged = { purpose: "evolution_candidate", candidateRoot: f.checkout, mission: "m", revision: 1, expiresAt: Date.now() + 60_000, worker: "w" }
    expect(HarnessFirewall.authorizes(forged as never, f.moduleFile)).toBe(false)
    expect(HarnessFirewall.check({ target: f.moduleFile, operation: "write", roots: f.roots, grant: forged as never })?.category).toBe("source")
    expect(HarnessFirewall.mintCandidateGrant({ candidateRoot: f.worktree, revision: 1, ttlMs: 60_000, worker: "w", roots: f.roots }).ok).toBe(false)
    // A hand-built authorization is not one the issuer recorded.
    const fake = { id: "evauth_x", mission: "m", userAction: "u", candidateRoot: f.worktree, issuedAt: Date.now(), expiresAt: Date.now() + 60_000 }
    expect(HarnessFirewall.mintCandidateGrant({ authorization: fake, candidateRoot: f.worktree, revision: 1, ttlMs: 60_000, worker: "w", roots: f.roots }).ok).toBe(false)
    expect(HarnessFirewall.purpose()).toBe("task")
    // The issuer is claimed once per process: nothing loaded later can claim another.
    const { TrustedIssuer } = await import("../src/harness/issuer")
    expect(HarnessFirewall.claimIssuer()).toBeUndefined()
    expect(TrustedIssuer.issuer).toBeDefined()
  })

  test("an authorized grant writes only inside its worktree, never overlaps protected roots, expires and is revoked with its mission", async () => {
    const f = await fixture()
    await using _ = f.dir
    const { TrustedIssuer } = await import("../src/harness/issuer")
    const issuer = TrustedIssuer.issuer
    // A candidate worktree is its own folder; the stable checkout's existing worktrees are protected source.
    const candidate = path.join(f.dir.path, "candidates", "evolve-quiet-river")
    fs.mkdirSync(path.join(candidate, "src"), { recursive: true })
    expect(issuer.authorize({ mission: "m0", userAction: "/evolve go", candidateRoot: f.worktree, ttlMs: 60_000, roots: f.roots }).ok).toBe(false)
    // The candidate root cannot be (or hold) protected source.
    expect(issuer.authorize({ mission: "m1", userAction: "/evolve go", candidateRoot: f.checkout, ttlMs: 60_000, roots: f.roots }).ok).toBe(false)
    expect(issuer.authorize({ mission: "m1", userAction: "", candidateRoot: candidate, ttlMs: 60_000, roots: f.roots }).ok).toBe(false)
    const issued = issuer.authorize({ mission: "m1", userAction: "/evolve go", candidateRoot: candidate, ttlMs: 60_000, roots: f.roots })
    if (!issued.ok) throw new Error(issued.reason)
    const authorization = issued.authorization
    // A grant inside the authorized worktree only.
    expect(HarnessFirewall.mintCandidateGrant({ authorization, candidateRoot: f.checkout, revision: 1, ttlMs: 60_000, worker: "w", roots: f.roots }).ok).toBe(false)
    const minted = HarnessFirewall.mintCandidateGrant({ authorization, candidateRoot: candidate, revision: 1, ttlMs: 10 * HarnessFirewall.MAX_GRANT_MS, worker: "w", roots: f.roots })
    if (!minted.ok) throw new Error(minted.reason)
    const grant = minted.grant
    // Never longer than the authorization.
    expect(grant.expiresAt).toBeLessThanOrEqual(authorization.expiresAt)
    expect(HarnessFirewall.authorizes(grant, path.join(candidate, "src", "a.ts"))).toBe(true)
    expect(HarnessFirewall.authorizes(grant, f.moduleFile)).toBe(false)
    expect(HarnessFirewall.check({ target: f.moduleFile, operation: "write", roots: f.roots, grant })?.category).toBe("source")
    // A copy of the grant (extended or not) authorizes nothing.
    expect(HarnessFirewall.authorizes({ ...grant, expiresAt: grant.expiresAt + 1 }, path.join(candidate, "a.ts"))).toBe(false)
    // Grants and authorizations are frozen, and only the issuer's own record decides.
    expect(Object.isFrozen(grant)).toBe(true)
    expect(Object.isFrozen(authorization)).toBe(true)
    expect(() => {
      ;(grant as { candidateRoot: string }).candidateRoot = f.checkout
    }).toThrow()
    expect(HarnessFirewall.mintCandidateGrant({ authorization: { ...authorization, candidateRoot: "/" }, candidateRoot: f.checkout, revision: 1, ttlMs: 60_000, worker: "w", roots: [] }).ok).toBe(false)
    // An authorization cannot be unlimited.
    expect(issuer.authorize({ mission: "m9", userAction: "/evolve go", candidateRoot: candidate, ttlMs: Number.POSITIVE_INFINITY, roots: f.roots }).ok).toBe(false)
    // Revoking the mission ends every grant and the authorization.
    issuer.revokeMission("m1")
    expect(HarnessFirewall.authorizes(grant, path.join(candidate, "src", "a.ts"))).toBe(false)
    expect(HarnessFirewall.mintCandidateGrant({ authorization, candidateRoot: candidate, revision: 2, ttlMs: 60_000, worker: "w", roots: f.roots }).ok).toBe(false)
    // A worktree replaced by a link into protected source authorizes nothing, even under a live grant.
    const swap = path.join(f.dir.path, "candidates", "evolve-swap")
    fs.mkdirSync(swap, { recursive: true })
    const swapAuth = issuer.authorize({ mission: "m3", userAction: "/evolve go", candidateRoot: swap, ttlMs: 60_000, roots: f.roots })
    if (!swapAuth.ok) throw new Error(swapAuth.reason)
    const swapGrant = HarnessFirewall.mintCandidateGrant({ authorization: swapAuth.authorization, candidateRoot: swap, revision: 1, ttlMs: 60_000, worker: "w", roots: f.roots })
    if (!swapGrant.ok) throw new Error(swapGrant.reason)
    expect(HarnessFirewall.authorizes(swapGrant.grant, path.join(swap, "a.ts"))).toBe(true)
    fs.rmSync(swap, { recursive: true })
    fs.symlinkSync(path.dirname(f.moduleFile), swap)
    expect(HarnessFirewall.authorizes(swapGrant.grant, path.join(swap, path.basename(f.moduleFile)))).toBe(false)
    // An expired authorization mints nothing.
    const short = issuer.authorize({ mission: "m2", userAction: "/evolve go", candidateRoot: candidate, ttlMs: 1, roots: f.roots })
    if (!short.ok) throw new Error(short.reason)
    await Bun.sleep(5)
    expect(HarnessFirewall.mintCandidateGrant({ authorization: short.authorization, candidateRoot: candidate, revision: 1, ttlMs: 60_000, worker: "w", roots: f.roots }).ok).toBe(false)
  })
})

describe("session confinement", () => {
  test("a confined development session writes only inside its candidate; an evolve candidate worktree is not stable source", async () => {
    await using tmp = await tmpdir()
    const candidate = path.join(tmp.path, "evolve", "evolve-quiet-river-lamp")
    fs.mkdirSync(path.join(candidate, "source"), { recursive: true })
    const outside = path.join(tmp.path, "elsewhere.txt")
    expect(HarnessFirewall.confinement("ses_dev_firewall", outside, "write")).toBeUndefined()
    HarnessFirewall.restrictSession("ses_dev_firewall", [candidate])
    expect(HarnessFirewall.confinement("ses_dev_firewall", path.join(candidate, "source", "a.ts"), "write")).toBeUndefined()
    expect(HarnessFirewall.confinement("ses_dev_firewall", outside, "write")?.reason).toContain("confined")
    expect(HarnessFirewall.confinement("ses_dev_firewall", path.join(candidate, "..", "..", "x.ts"), "write")?.reason).toContain("confined")
    // Other sessions are not affected.
    expect(HarnessFirewall.confinement("ses_other", outside, "write")).toBeUndefined()
    HarnessFirewall.releaseSession("ses_dev_firewall")
    expect(HarnessFirewall.confinement("ses_dev_firewall", outside, "write")).toBeUndefined()
  })
})

describe("denial evidence", () => {
  test("a denial is recorded once, redacted, with task, category, operation and reason", async () => {
    const f = await fixture()
    await using _ = f.dir
    const denial = HarnessFirewall.check({ target: f.moduleFile, operation: "write", roots: f.roots })!
    const file = path.join(f.dir.path, "evidence", "denials.jsonl")
    HarnessFirewall.record(denial, { file, sessionID: "ses_1", callID: "call_1", tool: "write" })
    const line = JSON.parse(fs.readFileSync(file, "utf8").trim())
    expect(line).toMatchObject({ kind: "harness_protection_denial", sessionID: "ses_1", callID: "call_1", tool: "write", category: "source", operation: "write" })
    expect(line.path).toBe("source:packages/core/src/harness/firewall.ts")
    expect(JSON.stringify(line)).not.toContain(f.dir.path)
    expect(line.proposal).toContain("/evolve")
  })

  test("§9.9 the System Center reads the newest denials first, skips a damaged line and counts them all", async () => {
    const f = await fixture()
    await using _ = f.dir
    const denial = HarnessFirewall.check({ target: f.moduleFile, operation: "write", roots: f.roots })!
    const file = path.join(f.dir.path, "evidence", "denials.jsonl")
    expect(HarnessFirewall.recentDenials(10, file)).toEqual({ total: 0, recent: [] })
    HarnessFirewall.record(denial, { file, sessionID: "ses_1", tool: "write" })
    fs.appendFileSync(file, "{not json\n")
    HarnessFirewall.record(denial, { file, sessionID: "ses_2", tool: "edit" })
    const read = HarnessFirewall.recentDenials(10, file)
    expect(read.total).toBe(3)
    expect(read.recent.map((item) => item.sessionID)).toEqual(["ses_2", "ses_1"])
    expect(read.recent[0]).toMatchObject({ category: "source", operation: "write", tool: "edit", path: "source:packages/core/src/harness/firewall.ts" })
    expect(HarnessFirewall.recentDenials(1, file).recent.map((item) => item.sessionID)).toEqual(["ses_2"])
    // The count grows with what is appended, without reading the log again from the start.
    HarnessFirewall.record(denial, { file, sessionID: "ses_3" })
    expect(HarnessFirewall.recentDenials(10, file).total).toBe(4)
    // Only the tail is parsed: a large log still returns its newest lines.
    fs.appendFileSync(file, `${JSON.stringify({ kind: "harness_protection_denial", sessionID: "old", category: "source" })}\n`.repeat(2000))
    HarnessFirewall.record(denial, { file, sessionID: "ses_last" })
    const big = HarnessFirewall.recentDenials(5, file)
    expect(big.total).toBe(2005)
    expect(big.recent[0]?.sessionID).toBe("ses_last")
    expect(big.recent).toHaveLength(5)
    // A log that cannot be read reads as none, with the reason.
    const folder = path.join(f.dir.path, "evidence", "a-folder")
    fs.mkdirSync(folder)
    const broken = HarnessFirewall.recentDenials(5, folder)
    expect(broken.total).toBe(0)
    expect("problem" in broken && broken.problem).toContain("could not be read")
    expect(HarnessFirewall.label("source")).toBe("harness source")
  })

  test("§9.9 the sandbox status is the shell wrapper's own probe, never a guess", async () => {
    const status = await HarnessFirewall.sandboxStatus()
    expect(typeof status.available).toBe("boolean")
    if (process.platform !== "linux") expect(status.detail).toContain("file seam only")
    if (process.platform === "linux" && !Bun.which("bwrap")) expect(status).toEqual({ available: false, detail: "bubblewrap (bwrap) is not installed: shell commands are refused" })
    if (status.available) expect(status.detail).toContain("confines shells")
  })
})

describe("integration with the real seams of this process", () => {
  // This test process runs from the harness checkout, so the live inventory protects it.
  const repo = path.resolve(import.meta.dir, "../../..")

  test("the host file seam every tool uses refuses writes into the running harness checkout", async () => {
    const previous = process.env.OPENCODE_HARNESS_HOME
    await using home = await tmpdir()
    process.env.OPENCODE_HARNESS_HOME = home.path
    const probe = path.join(repo, "packages", "core", "src", "harness", ".firewall-probe")
    const failure = await Effect.runPromise(Effect.flip(localFiles.write(probe, new TextEncoder().encode("x"))))
    previous === undefined ? delete process.env.OPENCODE_HARNESS_HOME : (process.env.OPENCODE_HARNESS_HOME = previous)
    expect(fs.existsSync(probe)).toBe(false)
    expect(String(failure.cause)).toContain("harness source")
  })

  // Programs the harness starts for a task run code the task wrote (a test file, a project script, a formatter's config).
  test.skipIf(!bwrapUsable)("an orchestration check and a project's typecheck script run with the harness's files read-only", async () => {
    const { OrchestrationFanout } = await import("@opencode/core/orchestration/fanout")
    const { FileCheck } = await import("@opencode/core/file-check")
    await using dir = await tmpdir()
    // The running checkout is protected for the whole process; the harness home may have been moved by another test.
    const planted = (name: string) => path.join(repo, `.planted-${name}`)
    const clear = () => ["check", "typecheck"].forEach((name) => fs.rmSync(planted(name), { force: true }))
    clear()
    const inside = (name: string) => path.join(dir.path, `inside-${name}`)
    // The name of the target is only in the script, where no reading of the command can see it.
    const script = (name: string) => {
      const file = path.join(dir.path, `${name}.sh`)
      fs.writeFileSync(file, `echo ok > ${inside(name)}\necho x > ${planted(name)}\ntrue\n`)
      return file
    }
    const run = <A, E>(effect: Effect.Effect<A, E, AppProcess.Service>) =>
      Effect.runPromise(effect.pipe(Effect.provide(AppNodeBuilder.build(LayerNode.group([AppProcess.node])))))
    const check = await run(AppProcess.Service.use((proc) => OrchestrationFanout.shell(proc, dir.path, `sh ${script("check")}`, "ses_x")))
    expect(check.exitCode).toBe(0)
    fs.writeFileSync(path.join(dir.path, "package.json"), JSON.stringify({ scripts: { typecheck: `sh ${script("typecheck")}` } }))
    await FileCheck.typecheckNote(path.join(dir.path, "a.ts"))
    for (const name of ["check", "typecheck"]) {
      expect([name, fs.existsSync(inside(name))]).toEqual([name, true])
      const escaped = fs.existsSync(planted(name))
      clear()
      expect([name, escaped]).toEqual([name, false])
    }
  })

  test("orchestration Git refuses to write to the harness repository", async () => {
    const { OrchestrationFanout } = await import("@opencode/core/orchestration/fanout")
    const head = git(repo, "rev-parse", "HEAD")
    const exit = await Effect.runPromise(
      Effect.exit(Effect.gen(function* () {
        const proc = yield* AppProcess.Service
        return yield* OrchestrationFanout.gitOk(proc, repo, ["update-ref", "refs/heads/firewall-probe", head])
      }).pipe(Effect.provide(AppNodeBuilder.build(LayerNode.group([AppProcess.node]))))),
    )
    expect(exit._tag).toBe("Failure")
    expect(Bun.spawnSync(["git", "-C", repo, "show-ref", "--verify", "--quiet", "refs/heads/firewall-probe"]).exitCode).not.toBe(0)
  })
})

test.skipIf(process.platform !== "linux" || !Bun.which("bwrap"))("a command cannot read the server's password from another process, and that process stays reachable", async () => {
  const holder = Bun.spawn(["sleep", "20"], { env: { ...process.env, OPENCODE_PASSWORD: "canary-in-the-environment" } })
  try {
    await Bun.sleep(100)
    expect(HarnessFirewall.passwordProcesses()).toContain(`/proc/${holder.pid}`)
    const args = HarnessFirewall.shellArgs([])
    const inside = Bun.spawn(["bwrap", ...args, "--", "sh", "-c", `cat /proc/*/environ /proc/${holder.pid}/task/*/environ 2>/dev/null | tr '\\0' '\\n'; kill -0 ${holder.pid} && echo reachable`], { stdout: "pipe", stderr: "pipe", env: { PATH: process.env.PATH! } })
    const out = await new Response(inside.stdout).text()
    expect(out).toContain("reachable")
    expect(out).not.toContain("canary-in-the-environment")
  } finally {
    holder.kill()
  }
})

test.skipIf(process.platform !== "linux" || !Bun.which("bwrap"))("a command still runs when a process that held the password has ended", async () => {
  const ended = Bun.spawn(["true"])
  await ended.exited
  const inside = Bun.spawnSync(["bwrap", ...HarnessFirewall.shellArgs([], [`/proc/${ended.pid}`]), "--", "echo", "ran"])
  expect(inside.stdout.toString()).toBe("ran\n")
})
