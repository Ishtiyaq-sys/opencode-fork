import { describe, expect } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { ProjectIntelligence } from "@opencode/core/integration/project-intelligence"
import { Location } from "@opencode/core/location"
import { AbsolutePath } from "@opencode/core/schema"
import { Global } from "@opencode/util/global"
import { location } from "./fixture/location"
import { it } from "./lib/effect"
import { readInitial } from "./lib/instructions"

const project = fs.mkdtempSync(path.join(os.tmpdir(), "pi-project-"))
fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ dependencies: { next: "15", stripe: "17" } }))
fs.mkdirSync(path.join(project, ".git"))
fs.writeFileSync(path.join(project, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/acme/web.git\n')
const data = fs.mkdtempSync(path.join(os.tmpdir(), "pi-data-"))

const layer = (overrides: string) =>
  AppNodeBuilder.build(ProjectIntelligence.node, [
    Flag.node.replace(Flag.testLayer([], { overrides })),
    Global.node.replace(Global.layerWith({ data })),
    Location.node.replace(Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(fs.realpathSync(project)) })))),
  ])

describe("ProjectIntelligence", () => {
  it.effect("adds no workspace entry while the flag is off", () =>
    Effect.gen(function* () {
      const intel = yield* ProjectIntelligence.Service
      const initial = yield* readInitial(yield* intel.instructions())
      expect(initial.text).toBe("")
    }).pipe(Effect.provide(layer("-workspace_intel"))),
  )

  it.effect("tells the model the scanned stack and saves the profile for the next session", () =>
    Effect.gen(function* () {
      const intel = yield* ProjectIntelligence.Service
      const initial = yield* readInitial(yield* intel.instructions())
      expect(initial.text).toContain("<workspace>")
      expect(initial.text).toContain("frameworks: next")
      expect(initial.text).toContain("repository: github acme/web")
      const profile = yield* intel.profile()
      expect(profile?.known).toBe(false)
      expect(fs.readdirSync(path.join(data, "project-intel")).length).toBe(1)
    }).pipe(Effect.provide(layer("workspace_intel"))),
  )

  it.effect("recognises a project scanned in an earlier session and reports its drift", () =>
    Effect.gen(function* () {
      fs.writeFileSync(path.join(project, "vercel.json"), "{}")
      const intel = yield* ProjectIntelligence.Service
      const profile = yield* intel.profile({ refresh: true })
      expect(profile?.known).toBe(true)
      expect(profile?.drift?.added).toContain("deploy:vercel")
    }).pipe(Effect.provide(layer("workspace_intel"))),
  )
})
