import { describe, expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { SkillRuntimes } from "@opencode/core/skill-runtime/runtime"

const fixture = async (files: Record<string, string>) => {
  const root = await fs.mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), "skill-runtime-"))
  const skill = path.join(root, "skill")
  await fs.mkdir(skill)
  await Promise.all(Object.entries(files).map(([file, text]) => Bun.write(path.join(skill, file), text)))
  return { runtimes: path.join(root, "runtimes"), skill }
}

describe("X16: one runtime per skill version, built once and rebuilt when the hash changes", () => {
  test("a skill with no dependency manifest has no runtime", async () => {
    const f = await fixture({ "SKILL.md": "# x" })
    expect(await SkillRuntimes.build(f.runtimes, f.skill, "abc")).toBeUndefined()
  })

  test("a package.json is installed once; a second call reuses it and a new hash builds another", async () => {
    const f = await fixture({ "package.json": '{"name":"s","dependencies":{}}' })
    const first = await SkillRuntimes.build(f.runtimes, f.skill, "hash1")
    expect(first?.kind).toBe("node")
    expect(await Bun.file(path.join(first!.directory, "ready")).exists()).toBe(true)
    // A file only the first build could have made: the second call must not wipe and rebuild the folder.
    await Bun.write(path.join(first!.directory, "marker"), "kept")
    expect((await SkillRuntimes.build(f.runtimes, f.skill, "hash1"))?.directory).toBe(first!.directory)
    expect(await Bun.file(path.join(first!.directory, "marker")).text()).toBe("kept")
    const second = await SkillRuntimes.build(f.runtimes, f.skill, "hash2")
    expect(second!.directory).not.toBe(first!.directory)
    expect(first!.env.PATH).toBe(path.join(first!.directory, "node_modules", ".bin"))
  })

  test("a requirements.txt gets a venv with its tools on PATH", async () => {
    const f = await fixture({ "requirements.txt": "# no packages\n" })
    const runtime = await SkillRuntimes.build(f.runtimes, f.skill, "py1")
    expect(runtime?.kind).toBe("python")
    expect(await Bun.file(path.join(runtime!.directory, "venv", "bin", "python")).exists()).toBe(true)
    expect(runtime!.env.VIRTUAL_ENV).toBe(path.join(runtime!.directory, "venv"))
  })

  test("a failed install leaves nothing behind, so the next call tries again", async () => {
    const f = await fixture({ "requirements.txt": "this-package-does-not-exist-xyz==999\n" })
    await expect(SkillRuntimes.build(f.runtimes, f.skill, "bad")).rejects.toThrow("failed")
    expect(await fs.readdir(f.runtimes)).toEqual([])
  })

  test("a folder without the ready marker is a dead build and is replaced", async () => {
    const f = await fixture({ "package.json": '{"name":"s"}' })
    await Bun.write(path.join(f.runtimes, "dead", "half-built"), "x")
    const runtime = await SkillRuntimes.build(f.runtimes, f.skill, "dead")
    expect(await Bun.file(path.join(runtime!.directory, "half-built")).exists()).toBe(false)
    expect(await Bun.file(path.join(runtime!.directory, "ready")).exists()).toBe(true)
  })
})
