import { expect, test } from "bun:test"
import { Schema } from "effect"
import path from "path"
import { ConfigPolicy } from "@opencode/schema/config/policy"
import { ManagedPolicy } from "@opencode/core/managed-policy"

const load = async (name: string) =>
  Schema.decodeUnknownSync(Schema.Struct({ policies: Schema.Array(ConfigPolicy.Info) }))(
    await Bun.file(path.join(import.meta.dir, "../profiles", `${name}.json`)).json(),
  ).policies

test("every profile template is valid policy config", async () => {
  for (const name of ["developer", "creator", "learner"]) expect((await load(name)).length).toBeGreaterThan(0)
})

test("a profile keeps the other kinds' extensions out and leaves its own", async () => {
  const developer = await load("developer")
  expect(ManagedPolicy.decision(developer, "mcp.use", "blender-mcp")).toBe("deny")
  expect(ManagedPolicy.decision(developer, "mcp.use", "chrome-devtools")).toBe("allow")
  const creator = await load("creator")
  expect(ManagedPolicy.decision(creator, "mcp.use", "chrome-devtools")).toBe("deny")
  expect(ManagedPolicy.decision(creator, "mcp.use", "blender-mcp")).toBe("allow")
})
