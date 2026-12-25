import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { ConfigKnowledgePlugin } from "@opencode/core/config/plugin/knowledge"
import { Flag } from "@opencode/core/flag"
import { KnowledgeIndex } from "@opencode/core/knowledge/index"
import { Location } from "@opencode/core/location"
import { Blackboard } from "@opencode/core/orchestration/blackboard"
import { Orchestration } from "@opencode/schema/orchestration"
import { AbsolutePath } from "@opencode/schema/schema"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { Session } from "@opencode/core/session"
import { SessionSearch } from "@opencode/core/session/search"
import { Tool } from "@opencode/core/tool"
import { KnowledgeTools } from "@opencode/core/tool/plugin/knowledge"
import { Document, Event, Info } from "@opencode/schema/config"
import { FileSystem } from "@opencode/schema/filesystem"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { executeTool, toolIdentity } from "./lib/tool"
import { makePluginTestLayer } from "./plugin/fixture"
import { RuntimeScheduler } from "@opencode/core/runtime/scheduler"

// Read rules deny anything under private/, and no folder outside the location is approved; search must not hand those
// files out either.
const permission = permissionLayer({
  assert: () => Effect.void,
  allows: (input) => Effect.succeed(input.action !== "external_directory" && !(input.resources ?? []).some((resource) => resource.startsWith("private/"))),
})
const it = testEffect(
  Layer.mergeAll(KnowledgeIndex.layer, SessionSearch.layer, Blackboard.layer).pipe(
    Layer.provideMerge(RuntimeScheduler.layer),
    Layer.provideMerge(makePluginTestLayer(permission)),
  ),
)

const documents = (on: boolean) => [new Document({ type: "document", info: new Info({ experimental: new ConfigExperimental.Info({ knowledge_index: on }) }) })]
const sessionID = Session.ID.make("ses_knowledge_tool")
// The fixture runs Code Mode, so the namespaced tools are called from a script, as a model would.
const call = (tools: Tool.Interface, name: string, input: unknown) =>
  executeTool(tools, {
    ...toolIdentity,
    sessionID,
    call: { type: "tool-call", id: `call_${name}`, name: "execute", input: { code: `return await tools.opencode.knowledge.${name}(${JSON.stringify(input)})` } },
  }).pipe(
    Effect.map((result) => ({ status: result.status, output: JSON.parse(result.content?.[0]?.type === "text" ? result.content[0].text : "null") })),
  )

describe("KnowledgeTools — opencode.knowledge.* over the location's authorized folder (3.3)", () => {
  it.live("the flag authorizes the opened folder; search withholds files the agent may not read; read opens the exact region", () =>
    Effect.gen(function* () {
      const config = yield* Config.Test
      const bus = yield* Bus.Service
      const plugins = yield* Plugin.Service
      const tools = yield* Tool.Service
      const knowledge = yield* KnowledgeIndex.Service
      const location = yield* Location.Service
      const blackboard = yield* Blackboard.Service
      const root = location.directory
      // Another folder of the same project (a second worktree), indexed by its own location.
      const outside = `${root}-worktree`
      yield* Effect.addFinalizer(() => Effect.promise(() => fs.rm(outside, { recursive: true, force: true })))
      // Two decisions: one open to every agent, one only node 01-0002.00 may read.
      const runID = Orchestration.RunID.create()
      const decide = (key: string, summary: string, authorizedReaders?: ReadonlyArray<string>) =>
        blackboard.write({ runID, projectID: location.project.id, authorNodeID: Orchestration.NodeID.make("01-0002.00"), kind: "decision", scope: "orchestration", key, summary, value: summary, ...(authorizedReaders ? { authorizedReaders } : {}) })
      yield* decide("storage", "Store invoices in KESTREL buckets")
      yield* decide("vendor", "Pay the KESTREL vendor first", ["01-0002.00"])
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(root, "docs"), { recursive: true })
        await fs.mkdir(path.join(root, "private"), { recursive: true })
        await fs.writeFile(path.join(root, "docs", "runbook.md"), "# Runbook\n\n## Rollback\nRoll back with the KESTREL switch.\n")
        await fs.writeFile(path.join(root, "private", "keys.md"), "# Keys\nKESTREL master key lives here.\n")
        await fs.mkdir(outside, { recursive: true })
        await fs.writeFile(path.join(outside, "plan.md"), "# Plan\nKESTREL cutover plan.\n")
      })

      yield* config.setEntries(documents(false))
      yield* ConfigKnowledgePlugin.Plugin.effect(yield* PluginHost.make(plugins, "test"))
      yield* KnowledgeTools.Plugin.effect(yield* PluginHost.make(plugins, "test"))
      const names = () => tools.list().pipe(Effect.map((defs) => defs.flatMap((def) => (def.options?.namespace === "opencode.knowledge" ? [def.name] : []))))
      expect(yield* names()).toEqual([])
      expect(yield* knowledge.sources(location.project.id)).toEqual([])

      yield* config.setEntries(documents(true))
      yield* bus.publish(Event.Updated, {})
      const deadline = Date.now() + 5_000
      while ((yield* names()).length === 0 && Date.now() < deadline) yield* Effect.sleep("5 millis")
      expect((yield* names()).toSorted()).toEqual(["read", "search", "status"])
      const sources = (yield* knowledge.sources(location.project.id)).filter((s) => s.kind === "directory")
      expect(sources.map((s) => s.root)).toEqual([root])
      yield* knowledge.scan(sources[0]!.id)
      yield* knowledge.scan((yield* knowledge.authorize({ projectID: location.project.id, root: outside })).id)

      // Files: the private one (read rules) and the other worktree's (external folder not approved) are withheld. Records:
      // only the open decision was indexed.
      const searched = yield* call(tools, "search", { query: "KESTREL" })
      expect(searched.status).toBe("completed")
      const hits: ReadonlyArray<{ path: string; provenance: string; handle: string }> = searched.output.hits
      expect(hits.filter((h) => h.provenance === "file").map((h) => h.path)).toEqual(["docs/runbook.md"])
      expect(hits.filter((h) => h.provenance === "decision").length).toBe(1)
      expect(searched.output.withheld).toBe(2)
      expect(JSON.stringify(searched.output)).not.toContain("vendor")
      expect(searched.output.notice).toContain("not a verified fact")

      const read = yield* call(tools, "read", { handle: hits.find((h) => h.provenance === "file")!.handle })
      expect(read.status).toBe("completed")
      expect(read.output).toMatchObject({ path: "docs/runbook.md", content: "## Rollback\nRoll back with the KESTREL switch.", changed: false })

      // A file change reported on the bus reindexes that path without a scan.
      const added = path.join(root, "docs", "plover.md")
      yield* Effect.promise(() => fs.writeFile(added, "# Plover\nThe PLOVER migration notes.\n"))
      yield* bus.publish(FileSystem.Event.Changed, { file: added, event: "add" })
      const until = Date.now() + 5_000
      while ((yield* knowledge.search({ projectID: location.project.id, query: "PLOVER" })).hits.length === 0 && Date.now() < until)
        yield* Effect.sleep("5 millis")
      expect((yield* knowledge.search({ projectID: location.project.id, query: "PLOVER" })).hits.map((h) => h.path)).toEqual(["docs/plover.md"])

      const status = yield* call(tools, "status", {})
      // Three files here, one in the other worktree, one open decision.
      expect(status.output).toMatchObject({ available: true, documents: { indexed: 5 } })
    }),
  )

  it.live("a chat opened in the home folder indexes no files; a project folder does", () =>
    Effect.gen(function* () {
      const config = yield* Config.Test
      const flags = yield* Flag.Service
      const knowledge = yield* KnowledgeIndex.Service
      const location = yield* Location.Service
      const context = yield* PluginHost.make(yield* Plugin.Service, "test")
      yield* config.setEntries(documents(true))
      yield* (yield* Bus.Service).publish(Event.Updated, {})
      const deadline = Date.now() + 5_000
      while (!flags.current().knowledge_index.enabled && Date.now() < deadline) yield* Effect.sleep("5 millis")
      const folders = knowledge.sources(location.project.id).pipe(Effect.map((found) => found.filter((source) => source.kind === "directory").map((source) => source.root)))
      yield* ConfigKnowledgePlugin.Plugin.effect({ ...context, location: { ...context.location, directory: AbsolutePath.make(os.homedir()) } })
      expect(yield* folders).toEqual([])
      yield* ConfigKnowledgePlugin.Plugin.effect(context)
      expect(yield* folders).toEqual([path.resolve(location.directory)])

      // Files a script or the shell changed, which nothing announced, are read when the turn ends.
      const root = location.directory
      const source = (yield* knowledge.sources(location.project.id)).find((item) => item.kind === "directory")
      yield* Effect.promise(() => Bun.write(path.join(root, "old.md"), "# Old\n\nPELICAN notes\n"))
      yield* knowledge.scan(source!.id)
      yield* Effect.promise(async () => {
        await fs.rm(path.join(root, "old.md"))
        await Bun.write(path.join(root, "new.md"), "# New\n\nOSPREY notes\n")
      })
      yield* (yield* PluginHooks.Service).trigger("session", "experimental.idle", { sessionID, background: false } as never)
      const paths = (query: string) => knowledge.search({ projectID: location.project.id, query }).pipe(Effect.map((result) => result.hits.map((hit) => hit.path)))
      const by = Date.now() + 5_000
      while ((yield* paths("OSPREY")).length === 0 && Date.now() < by) yield* Effect.sleep("10 millis")
      expect(yield* paths("OSPREY")).toEqual(["new.md"])
      expect(yield* paths("PELICAN")).toEqual([])
    }),
  )
})
