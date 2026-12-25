import { expect, test } from "bun:test"
import { places } from "../src/commands/handlers/where"

const input = { data: "/d", config: "/c", project: "/p", home: "/h" }

test("V1: the one-home layout puts harness state under the data folder and leaves settings and the database", () => {
  const all = Object.fromEntries(places(input).map((place) => [place.label, place]))
  expect(all["harness home"]).toEqual({ label: "harness home", now: "/h/.opencode-harness", target: "/d/harness" })
  expect(all.versions?.target).toBe("/d/versions")
  expect(all["project memory"]).toMatchObject({ now: "/p/.opencode/memory", target: "/d/memory" })
  expect(all.settings?.now).toBe(all.settings?.target)
  expect(all.database?.now).toBe(all.database?.target)
})

test("OPENCODE_HARNESS_HOME moves the harness home and its versions folder together", () => {
  const all = places({ ...input, harnessHome: "/custom" })
  expect(all.find((place) => place.label === "harness home")?.now).toBe("/custom")
  expect(all.find((place) => place.label === "versions")?.now).toBe("/custom/versions")
})

test("V1 apply: folders move into the layout, a link stays at each old path, existing targets and links are skipped", async () => {
  const fs = await import("node:fs/promises")
  const os = await import("node:os")
  const path = await import("node:path")
  const { move } = await import("../src/commands/handlers/where")
  const root = await fs.mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), "where-apply-"))
  const all = places({ data: path.join(root, "data"), config: path.join(root, "config"), project: path.join(root, "project"), home: root })
  await fs.mkdir(path.join(root, ".opencode-harness", "versions", "hv_0001"), { recursive: true })
  await fs.writeFile(path.join(root, ".opencode-harness", "revive.ts"), "// supervisor")
  await fs.mkdir(path.join(root, "project", ".opencode", "memory"), { recursive: true })
  await fs.mkdir(path.join(root, "project", ".opencode", "cache"), { recursive: true })
  await fs.mkdir(path.join(root, "data", "cache"), { recursive: true })

  const lines = move(all)
  expect(lines.filter((line) => line.startsWith("  moved")).length).toBe(3)
  expect(lines.some((line) => line.includes("cache") && line.includes("already exists"))).toBe(true)
  // Everything is still reachable through the old paths.
  expect(await Bun.file(path.join(root, ".opencode-harness", "revive.ts")).text()).toBe("// supervisor")
  expect((await fs.stat(path.join(root, ".opencode-harness", "versions", "hv_0001"))).isDirectory()).toBe(true)
  expect((await fs.lstat(path.join(root, ".opencode-harness"))).isSymbolicLink()).toBe(true)
  expect((await fs.stat(path.join(root, "data", "versions", "hv_0001"))).isDirectory()).toBe(true)
  expect((await fs.stat(path.join(root, "data", "memory"))).isDirectory()).toBe(true)
  // The project cache that collided stays where it was.
  expect((await fs.lstat(path.join(root, "project", ".opencode", "cache"))).isSymbolicLink()).toBe(false)
  // A second run has nothing new to do.
  expect(move(all).every((line) => line.startsWith("  skip"))).toBe(true)
  await fs.rm(root, { recursive: true, force: true })
})
