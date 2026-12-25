import { describe, expect, test } from "bun:test"
import { mkdir, utimes, writeFile } from "fs/promises"
import path from "path"
import { LaptopFind } from "@opencode/core/orchestration/laptop/find"
import { Effect } from "effect"
import { tmpdir } from "../fixture/tmpdir"

const tree = async (root: string, files: Record<string, string>) => {
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true })
    await writeFile(path.join(root, name), body)
  }
}
const deps = (...names: ReadonlyArray<string>) => JSON.stringify({ dependencies: Object.fromEntries(names.map((name) => [name, "1"])) }, null, 1)

describe("finding what is on the computer", () => {
  test("projects are told apart by what is in them", async () => {
    await using dir = await tmpdir()
    await tree(dir.path, {
      "atlas/index.html": "", "atlas/package.json": deps("react", "vite"),
      "shop/package.json": deps("express", "pg"), "shop/frontend/index.html": "",
      "next-api/package.json": deps("next"), "next-api/app/api/route.ts": "",
      "svc/requirements.txt": "fastapi==1\n",
      "tool/Cargo.toml": "",
      "notes/todo.txt": "",
      "atlas/node_modules/x/index.html": "", ".cache/old/index.html": "",
    })
    const all = await Effect.runPromise(LaptopFind.projects({ within: dir.path }))
    const kinds = Object.fromEntries(all.found.map((project) => [path.basename(project.path), project.kind]))
    expect(kinds).toEqual({ atlas: "frontend-only", shop: "full-stack", "next-api": "full-stack", svc: "backend", tool: "other" })
    expect(all.partial).toBe(false)
  })

  test("a frontend inside a larger project comes after the projects that are nothing else, and says where it is", async () => {
    await using dir = await tmpdir()
    await tree(dir.path, { "old/index.html": "", "shop/server.js": "", "shop/frontend/index.html": "" })
    await utimes(path.join(dir.path, "old/index.html"), 1, 1)
    await utimes(path.join(dir.path, "old"), 1, 1)
    const search = { within: dir.path, kind: "frontend-only" as const, query: "frontend only website" }
    const result = await Effect.runPromise(LaptopFind.projects(search))
    expect(result.found.map((project) => path.basename(project.path))).toEqual(["old", "shop"])
    const text = LaptopFind.describeProjects(result, search)
    expect(text).toContain("no server code found")
    expect(text).toContain(`its frontend alone: ${path.join(dir.path, "shop/frontend")}`)
  })

  test("a name picks its project; files match by name and type, and secrets are never listed", async () => {
    await using dir = await tmpdir()
    await tree(dir.path, { "care-atlas/index.html": "", "bakery/index.html": "", "docs/Invoice March.pdf": "", "docs/invoice.txt": "", "docs/budget.xlsx": "", "keys/invoice.pem": "" })
    const named = await Effect.runPromise(LaptopFind.projects({ within: dir.path, query: "the care atlas website" }))
    expect(named.found.map((project) => path.basename(project.path))).toEqual(["care-atlas"])
    const files = async (query: string) => (await Effect.runPromise(LaptopFind.places({ within: dir.path, query }))).found.map((place) => path.basename(place.path))
    expect(await files("pdf invoice")).toEqual(["Invoice March.pdf"])
    expect(await files("invoice")).toEqual(expect.arrayContaining(["Invoice March.pdf", "invoice.txt"]))
    expect(await files("invoice")).not.toContain("invoice.pem")
    expect(await files("excel budget")).toEqual(["budget.xlsx"])
    expect(await files("nothing like this")).toEqual([])
  })
})
