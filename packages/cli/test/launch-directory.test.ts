import { expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, symlinkSync } from "fs"
import os from "os"
import path from "path"
import { launchDirectory } from "../src/launch-directory"
import { bunfigDirectory } from "../src/util/process"

const packageDir = path.resolve(import.meta.dir, "..")
const project = () => mkdtempSync(path.join(os.tmpdir(), "launch-"))

test("a process left in the package folder by `bun run --cwd` goes to the directory it was started from", () => {
  const dir = project()
  expect(launchDirectory({ cwd: packageDir, pwd: dir, packageDir })).toBe(dir)
})

test("PWD is not trusted when the process is not in the package folder", () => {
  expect(launchDirectory({ cwd: project(), pwd: project(), packageDir })).toBeUndefined()
})

test("nothing changes when PWD is the package folder, a symlink to it, missing, relative or not a directory", () => {
  const link = path.join(project(), "link")
  symlinkSync(packageDir, link)
  const file = path.join(project(), "file.txt")
  Bun.write(file, "x")
  expect(launchDirectory({ cwd: packageDir, pwd: packageDir, packageDir })).toBeUndefined()
  expect(launchDirectory({ cwd: packageDir, pwd: link, packageDir })).toBeUndefined()
  expect(launchDirectory({ cwd: packageDir, pwd: undefined, packageDir })).toBeUndefined()
  expect(launchDirectory({ cwd: packageDir, pwd: "relative/dir", packageDir })).toBeUndefined()
  expect(launchDirectory({ cwd: packageDir, pwd: path.join(project(), "missing"), packageDir })).toBeUndefined()
})

test("end to end: started the way the opencode wrapper starts it, the process ends up in the project directory", () => {
  const dir = project()
  mkdirSync(path.join(dir, "inner"))
  const script = path.join(project(), "probe.ts")
  Bun.write(script, `import "${path.join(packageDir, "src/launch-directory")}"\nconsole.log(process.cwd())`)
  const run = Bun.spawnSync([process.execPath, "run", "--cwd", packageDir, script], { cwd: path.join(dir, "inner"), env: { ...process.env, PWD: path.join(dir, "inner") } })
  expect(run.stdout.toString().trim()).toBe(path.join(dir, "inner"))
})

test("the background service stays where it was started, so it keeps finding its Bun config", () => {
  const dir = project()
  const argv = ["bun", "index.ts", "serve", "--service"]
  expect(launchDirectory({ cwd: packageDir, pwd: dir, packageDir, argv })).toBeUndefined()
  expect(launchDirectory({ cwd: packageDir, pwd: dir, packageDir, argv: ["bun", "index.ts", "--flag", "serve"] })).toBeUndefined()
  expect(launchDirectory({ cwd: packageDir, pwd: dir, packageDir, argv: ["bun", "index.ts", "run", "serve"] })).toBe(dir)
})

test("a source run's service command is pinned to the folder holding bunfig.toml", () => {
  expect(bunfigDirectory(path.join(packageDir, "src", "index.ts"))).toBe(packageDir)
  expect(bunfigDirectory(path.join(project(), "bin", "opencode.js"))).toBeUndefined()
})
