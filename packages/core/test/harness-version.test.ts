import { describe, expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { HarnessVersion } from "@opencode/core/harness-version"

const state: HarnessVersion.State = {
  registry: { skills: [{ name: "pdf", hash: "abc" }], mcp: ["github"], plugins: ["keel"] },
  flags: { budget: true },
  schemaVersion: "20261210050541",
}

const fixture = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "harness-version-"))
  const repo = path.join(root, "repo")
  const home = path.join(root, "home")
  await fs.mkdir(repo)
  await fs.mkdir(path.join(home, "slots"), { recursive: true })
  await Bun.write(path.join(home, "evolution.json"), '{"stable":"blue"}')
  await Bun.write(path.join(home, "slots", "note.txt"), "slot")
  await Bun.write(path.join(home, "PREFS.md"), "kept")
  await Bun.write(path.join(home, "control", "audit.jsonl"), "old")
  await Bun.write(path.join(root, "global.json"), '{"model":"x"}')
  await Bun.$`git init -q ${repo} && git -C ${repo} -c user.email=t@t -c user.name=t commit -q --allow-empty -m base`.quiet()
  const commit = (await Bun.$`git -C ${repo} rev-parse HEAD`.text()).trim()
  return { root, repo, home, commit, versions: path.join(root, "versions"), config: path.join(root, "global.json") }
}

describe("V3: a recorded version is complete, read-only and checkable", () => {
  test("captures the commit, the home, the config and the state with a hash for each, and verifies", async () => {
    const f = await fixture()
    const manifest = await HarnessVersion.capture({ id: "hv_0000", root: f.versions, repo: f.repo, commit: f.commit, home: f.home, configFiles: [f.config], state })
    expect(manifest.commit).toBe(f.commit)
    expect(Object.keys(manifest.files).toSorted()).toEqual([
      `config/${encodeURIComponent(f.config)}`,
      "home/PREFS.md",
      "home/backup.json",
      "home/control/audit.jsonl",
      "home/evolution.json",
      "state.json",
    ])
    expect((await Bun.$`git -C ${f.repo} rev-parse ${HarnessVersion.REF("hv_0000")}`.text()).trim()).toBe(f.commit)
    expect(await HarnessVersion.verify(f.versions, "hv_0000", f.repo)).toMatchObject({ ok: true })
  })

  test("an id is written once, and a bad id or commit is refused", async () => {
    const f = await fixture()
    const input = { root: f.versions, repo: f.repo, commit: f.commit, home: f.home, configFiles: [], state }
    await HarnessVersion.capture({ ...input, id: "hv_0001" })
    await expect(HarnessVersion.capture({ ...input, id: "hv_0001" })).rejects.toThrow("never overwritten")
    await expect(HarnessVersion.capture({ ...input, id: "latest" })).rejects.toThrow("looks like hv_0001")
    await expect(HarnessVersion.capture({ ...input, id: "hv_0002", commit: "0".repeat(40) })).rejects.toThrow("not a commit")
  })

  test("verify names a changed, missing or extra file and a moved ref", async () => {
    const f = await fixture()
    await HarnessVersion.capture({ id: "hv_0003", root: f.versions, repo: f.repo, commit: f.commit, home: f.home, configFiles: [], state })
    const folder = path.join(f.versions, "hv_0003")
    // Files are read-only, so tampering needs the mode changed first, as an attacker or a mistake would.
    await fs.chmod(path.join(folder, "state.json"), 0o644)
    await Bun.write(path.join(folder, "state.json"), "{}")
    await fs.rm(path.join(folder, "home", "evolution.json"), { force: true })
    await Bun.write(path.join(folder, "extra.txt"), "x")
    await Bun.$`git -C ${f.repo} update-ref -d ${HarnessVersion.REF("hv_0003")}`.quiet()
    const result = await HarnessVersion.verify(f.versions, "hv_0003", f.repo)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.problems.map((problem) => problem.split(":")[0]).toSorted()).toEqual(["extra.txt", "home/evolution.json", "refs/opencode/versions/hv_0003", "state.json"])
  })

  test("the files are read-only", async () => {
    const f = await fixture()
    await HarnessVersion.capture({ id: "hv_0004", root: f.versions, repo: f.repo, commit: f.commit, home: f.home, configFiles: [], state })
    expect(((await fs.stat(path.join(f.versions, "hv_0004", "state.json"))).mode & 0o222)).toBe(0)
  })
})

describe("factory is the oldest captured version, whatever its number", () => {
  test("skill records may take hv_0000 before the first capture", async () => {
    const f = await fixture()
    expect(await HarnessVersion.factoryID(f.versions)).toBeUndefined()
    await HarnessVersion.capture({ id: "hv_0007", root: f.versions, repo: f.repo, commit: f.commit, home: f.home, configFiles: [], state })
    await HarnessVersion.capture({ id: "hv_0009", root: f.versions, repo: f.repo, commit: f.commit, home: f.home, configFiles: [], state })
    expect(await HarnessVersion.factoryID(f.versions)).toBe("hv_0007")
  })
})

describe("V5 and V7: rollback restores a verified version and refuses what it cannot undo", () => {
  const captured = async () => {
    const f = await fixture()
    await HarnessVersion.capture({ id: "hv_0000", root: f.versions, repo: f.repo, commit: f.commit, home: f.home, configFiles: [f.config], state })
    return f
  }
  const input = (f: Awaited<ReturnType<typeof fixture>>, activate: Parameters<typeof HarnessVersion.rollback>[0]["activate"], schemaVersion = state.schemaVersion) => ({
    id: "hv_0000",
    root: f.versions,
    repo: f.repo,
    home: f.home,
    schemaVersion,
    activate,
  })

  test("puts the config and home back, activates the commit, and keeps a backup of what it replaced", async () => {
    const f = await captured()
    await Bun.write(f.config, '{"model":"changed"}')
    await Bun.write(path.join(f.home, "evolution.json"), '{"stable":"green"}')
    await Bun.write(path.join(f.home, "PREFS.md"), "changed")
    await Bun.write(path.join(f.home, "control", "audit.jsonl"), "old\nnew")
    const seen: string[] = []
    // The supervisor picks the idle slot from this record: the old copy would have it rebuild the slot that is live now.
    const live = () => Bun.file(path.join(f.home, "evolution.json")).text()
    const result = await HarnessVersion.rollback(input(f, async (target) => void seen.push(target.commit, target.ref, await live())))
    expect(result).toMatchObject({ ok: true, commit: f.commit })
    expect(seen).toEqual([f.commit, HarnessVersion.REF("hv_0000"), '{"stable":"green"}'])
    expect(await Bun.file(f.config).text()).toBe('{"model":"x"}')
    expect(await Bun.file(path.join(f.home, "PREFS.md")).text()).toBe("kept")
    expect(await Bun.file(path.join(f.home, "control", "audit.jsonl")).text()).toBe("old\nnew")
    const undone = await fs.readdir(path.join(f.versions, "pre-rollback"))
    expect(await fs.readdir(path.join(f.versions, "pre-rollback", undone[0]))).not.toContain("slots")
    expect(await Bun.file(path.join(f.versions, "pre-rollback", undone[0], "evolution.json")).text()).toBe('{"stable":"green"}')
  })

  test("refuses a tampered version and a database that moved past it, changing nothing", async () => {
    const f = await captured()
    await Bun.write(f.config, '{"model":"changed"}')
    const never = async () => {
      throw new Error("must not run")
    }
    const newer = await HarnessVersion.rollback(input(f, never, "20270101000000"))
    expect(newer).toMatchObject({ ok: false })
    expect(newer.ok ? [] : newer.problems[0]).toContain("newer than hv_0000")
    await fs.chmod(path.join(f.versions, "hv_0000", "state.json"), 0o644)
    await Bun.write(path.join(f.versions, "hv_0000", "state.json"), "{}")
    expect(await HarnessVersion.rollback(input(f, never))).toMatchObject({ ok: false })
    expect(await Bun.file(f.config).text()).toBe('{"model":"changed"}')
  })

  test("a failed code switch puts the config and home back", async () => {
    const f = await captured()
    await Bun.write(f.config, '{"model":"changed"}')
    await Bun.write(path.join(f.home, "evolution.json"), '{"stable":"green"}')
    const result = await HarnessVersion.rollback(
      input(f, async () => {
        throw new Error("clone failed")
      }),
    )
    expect(result.ok ? [] : result.problems[0]).toContain("clone failed")
    expect(await Bun.file(f.config).text()).toBe('{"model":"changed"}')
    expect(await Bun.file(path.join(f.home, "evolution.json")).text()).toBe('{"stable":"green"}')
  })
})

describe("V17: disk use and clean-up never touch the factory or known-good version", () => {
  const capture = (f: Awaited<ReturnType<typeof fixture>>, id: string) =>
    HarnessVersion.capture({ id, root: f.versions, repo: f.repo, commit: f.commit, home: f.home, configFiles: [f.config], state })

  test("keeps the factory (the oldest), the known-good one and the newest few; removes the rest and their refs, and reports sizes", async () => {
    const f = await fixture()
    for (const id of ["hv_0003", "hv_0004", "hv_0005", "hv_0006", "hv_0007"]) await capture(f, id)
    await Bun.write(path.join(f.versions, "KNOWN_GOOD"), JSON.stringify({ id: "hv_0005", repo: f.repo }))
    const sizes = await HarnessVersion.usage(f.versions)
    expect(sizes.map((item) => item.id)).toEqual(["hv_0003", "hv_0004", "hv_0005", "hv_0006", "hv_0007"])
    expect(sizes.every((item) => item.bytes > 0)).toBe(true)

    const plan = await HarnessVersion.gcPlan({ root: f.versions, keep: 1 })
    expect(plan.prune.map((item) => item.id)).toEqual(["hv_0004", "hv_0006"])
    expect(plan.keep.map((item) => item.id)).toEqual(["hv_0003", "hv_0005", "hv_0007"])
    // Planning removes nothing.
    expect((await HarnessVersion.usage(f.versions)).length).toBe(5)

    expect(await HarnessVersion.gc({ root: f.versions, repo: f.repo, keep: 1 })).toEqual(["hv_0004", "hv_0006"])
    expect((await HarnessVersion.usage(f.versions)).map((item) => item.id)).toEqual(["hv_0003", "hv_0005", "hv_0007"])
    expect((await Bun.$`git -C ${f.repo} rev-parse --verify -q ${HarnessVersion.REF("hv_0004")}`.quiet().nothrow()).exitCode).not.toBe(0)
    expect(await HarnessVersion.verify(f.versions, "hv_0003", f.repo)).toMatchObject({ ok: true })
  })

  test("reports free disk space and whether it is under the limit", async () => {
    const f = await fixture()
    const free = await HarnessVersion.disk(f.root, 1)
    expect(free.free).toBeGreaterThan(0)
    expect(free.low).toBe(false)
    expect((await HarnessVersion.disk(f.root, Number.MAX_SAFE_INTEGER)).low).toBe(true)
  })
})
