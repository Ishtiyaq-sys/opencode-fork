import { expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { SkillScripts } from "@opencode/core/skill-scripts"

const skill = async () => {
  const root = await fs.mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), "skill-"))
  const dir = path.join(root, "skills", "demo")
  await fs.mkdir(path.join(dir, "scripts"), { recursive: true })
  await Bun.write(path.join(dir, "scripts", "run.sh"), "echo hi")
  return { root, dir }
}

test("lists each script with its content hash, and the hash changes when the script does", async () => {
  const { dir } = await skill()
  const before = await SkillScripts.list(dir)
  expect(before.map((item) => item.file)).toEqual(["scripts/run.sh"])
  expect(before[0].hash).toMatch(/^sha256:[0-9a-f]{64}$/)
  await Bun.write(path.join(dir, "scripts", "run.sh"), "echo bye")
  expect((await SkillScripts.list(dir))[0].hash).not.toBe(before[0].hash)
})

test("asks for a grant on a script inside a skills directory and on nothing else", async () => {
  const { root, dir } = await skill()
  const [script] = await SkillScripts.list(dir)
  const ask = await SkillScripts.request("skills/demo/scripts/run.sh", root)
  expect(ask).toMatchObject({ action: "skill.script", resources: [script.hash], save: [script.hash] })
  expect(await SkillScripts.request("/bin/ls", root)).toBeUndefined()
  expect(await SkillScripts.request("skills/demo/scripts/missing.sh", root)).toBeUndefined()
})

test("an interpreter is looked through to the script it runs", async () => {
  const { root, dir } = await skill()
  const [script] = await SkillScripts.list(dir)
  expect(SkillScripts.program("bash skills/demo/scripts/run.sh --flag")).toBe("skills/demo/scripts/run.sh")
  expect(SkillScripts.program("python3 -u skills/demo/scripts/run.sh")).toBe("skills/demo/scripts/run.sh")
  expect(SkillScripts.program("/usr/bin/env bun x.ts")).toBe("/usr/bin/env")
  expect(SkillScripts.program("ls -la")).toBe("ls")
  expect(SkillScripts.program("bash")).toBe("")
  expect(await SkillScripts.request(SkillScripts.program("bash skills/demo/scripts/run.sh"), root)).toMatchObject({ resources: [script.hash] })
  expect(await SkillScripts.request(SkillScripts.program("bash -c 'echo hi'"), root)).toBeUndefined()
})
