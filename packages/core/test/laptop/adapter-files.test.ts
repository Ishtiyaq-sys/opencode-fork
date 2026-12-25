import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { LaptopFilesAdapter } from "@opencode/core/orchestration/laptop/adapters/files"
import { Effect } from "effect"
import { tmpdir } from "../fixture/tmpdir"

test("tidying and setting duplicates aside never replaces a file that is there", async () => {
  await using tmp = await tmpdir()
  const at = (...names: string[]) => path.join(tmp.path, ...names)
  await fs.mkdir(at("Docs"))
  await fs.mkdir(at("_duplicates"))
  await Promise.all([Bun.write(at("a.pdf"), "new"), Bun.write(at("Docs/a.pdf"), "kept"), Bun.write(at("b.txt"), "same"), Bun.write(at("c.txt"), "same"), Bun.write(at("_duplicates/c.txt"), "older")])
  const tidy = await Effect.runPromise(LaptopFilesAdapter.organizeByExtension(tmp.path, { ".pdf": "Docs" }))
  expect([tidy.moved.length, await Bun.file(at("Docs/a.pdf")).text(), await Bun.file(at("a.pdf")).text()]).toEqual([0, "kept", "new"])
  const twins = await Effect.runPromise(LaptopFilesAdapter.deduplicate(tmp.path, { quarantineDir: at("_duplicates") }))
  expect(twins.duplicates.map((item) => path.basename(item.duplicate))).toEqual(["c.txt"])
  expect(await Bun.file(at("_duplicates/c.txt")).text()).toBe("older")
  expect(await fs.readdir(at("_duplicates"))).toHaveLength(2)
})
