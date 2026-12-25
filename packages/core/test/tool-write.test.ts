import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Exit, Layer, Tracer } from "effect"
import { FileMutation } from "@opencode/core/file-mutation"
import { FileKnown } from "@opencode/core/file-known"
import { FileWrite } from "@opencode/core/file-write"
import { Config } from "@opencode/core/config"
import { Document, Info } from "@opencode/schema/config"
import { Lsp } from "@opencode/core/lsp"
import { ConfigLSP } from "@opencode/schema/config/lsp"
import { Flag } from "@opencode/core/flag"
import { Formatter } from "@opencode/core/formatter"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Environment } from "@opencode/core/environment/index"
import { Location } from "@opencode/core/location"
import { FileAccess } from "@opencode/core/file-access"
import { Permission } from "@opencode/core/permission"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Bus } from "@opencode/core/bus"
import { FileSystem } from "@opencode/schema/filesystem"
import { Stream } from "effect"
import { Tool } from "@opencode/core/tool"
import { WriteTool } from "@opencode/core/tool/plugin/write"
import { transformEnvironmentFiles } from "./fixture/environment"
import { location } from "./fixture/location"
import { tmpdir, withTempDir } from "./fixture/tmpdir"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { FileJournal } from "@opencode/core/file-journal"
import { testEffect } from "./lib/effect"
import { permissionLayer } from "./lib/permission"
import { toolIdentity, executeTool, registerToolPlugin, toolDefinitions } from "./lib/tool"

const writeToolNode = makeLocationNode({
  name: "test/write-tool-plugin",
  layer: Layer.effectDiscard(registerToolPlugin(WriteTool.Plugin)),
  deps: [Tool.node, FileWrite.node, Config.node, Flag.node],
})

const sessionID = Session.ID.make("ses_write_tool_test")
const makeWriteFixture = () => {
  const fixture: {
    assertions: Permission.AssertInput[]
    reads: Array<{ target: string; length?: number }>
    writes: string[]
    denyAction?: string
    onAssert?: (input: Permission.AssertInput) => void
    formatFile: (target: string) => Effect.Effect<boolean>
  } = {
    assertions: [],
    reads: [],
    writes: [],
    formatFile: () => Effect.succeed(false),
  }

  const permission = permissionLayer({
    assert: (input) =>
      Effect.sync(() => {
        fixture.assertions.push(input)
        fixture.onAssert?.(input)
      }).pipe(
        Effect.andThen(
          input.action === fixture.denyAction
            ? Effect.fail(
                new Permission.BlockedError({
                  rules: [],
                  permission: input.action,
                  resources: input.resources,
                }),
              )
            : Effect.void,
        ),
      ),
  })

  const formatter = Layer.mock(Formatter.Service, {
    file: (target) => fixture.formatFile(target.absolute),
  })

  return Object.assign(fixture, { permission, formatter })
}

const withTool = <A, E, R>(
  directory: string,
  fixture: ReturnType<typeof makeWriteFixture>,
  body: (registry: Tool.Interface) => Effect.Effect<A, E, R>,
  configEntries: Parameters<typeof Config.testLayer>[0] = [],
) => {
  const activeLocation = Layer.succeed(
    Location.Service,
    Location.Service.of(location({ directory: AbsolutePath.make(directory) })),
  )
  return Effect.gen(function* () {
    const registry = yield* Tool.Service
    return yield* body(registry)
  }).pipe(
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([Tool.node, FileAccess.node, FileMutation.node, Bus.node, writeToolNode]), [
        Environment.node.replace(
          transformEnvironmentFiles((files) => ({
            read: (target, options) =>
              Effect.sync(() => fixture.reads.push({ target, length: options?.length })).pipe(
                Effect.andThen(files.read(target, options)),
              ),
            write: (target, content) =>
              Effect.sync(() => fixture.writes.push(target)).pipe(Effect.andThen(files.write(target, content))),
          })),
        ),
        Location.node.replace(activeLocation),
        Formatter.node.replace(fixture.formatter),
        Permission.node.replace(fixture.permission),
        Config.node.replace(Config.testLayer(configEntries)),
      ]),
    ),
  )
}

const call = (input: typeof WriteTool.Input.Type, id = "call-write") => ({
  sessionID,
  ...toolIdentity,
  call: { type: "tool-call" as const, id, name: "write", input },
})

const it = testEffect(Layer.succeed(Flag.Overrides, undefined))

describe("WriteTool", () => {
  it.live("C2: announces the change as soon as it is made, as an add and then a change", () =>
    withTempDir((tmp) => {
      const fixture = makeWriteFixture()
      return withTool(tmp.path, fixture, (registry) =>
        Effect.gen(function* () {
          const bus = yield* Bus.Service
          const seen: Array<{ file: string; event: string }> = []
          yield* bus.subscribe(FileSystem.Event.Changed).pipe(
            Stream.runForEach((event) => Effect.sync(() => seen.push(event.data))),
            Effect.forkScoped({ startImmediately: true }),
          )
          yield* executeTool(registry, call({ path: "a.txt", content: "one" }, "c1"))
          yield* executeTool(registry, call({ path: "a.txt", content: "two" }, "c2"))
          for (let tries = 0; tries < 200 && seen.length < 2; tries++) yield* Effect.yieldNow
          const file = path.join(tmp.path, "a.txt")
          expect(seen).toEqual([{ file, event: "add" }, { file, event: "change" }])
        }),
      )
    }),
  )

  it.live("registers and creates a relative file through FileMutation once", () =>
    withTempDir((tmp) => {
      const fixture = makeWriteFixture()
      return withTool(tmp.path, fixture, (registry) =>
        Effect.gen(function* () {
          expect(yield* toolDefinitions(registry)).toMatchObject([
            { name: "write", outputSchema: { type: "string" } },
            { name: "execute" },
          ])
          const settled = yield* executeTool(registry, call({ path: "src/new.txt", content: "created" }))
          expect(settled).toEqual({
            status: "completed",
            output: "Created file successfully: src/new.txt",
            content: [{ type: "text", text: "Created file successfully: src/new.txt" }],
            metadata: {
              files: [
                {
                  file: "src/new.txt",
                  status: "added",
                  additions: 1,
                  deletions: 0,
                  patch: expect.stringContaining("+created"),
                },
              ],
            },
          })
          expect(yield* Effect.promise(() => fs.readFile(path.join(tmp.path, "src", "new.txt"), "utf8"))).toBe(
            "created",
          )
          expect(fixture.assertions).toMatchObject([
            { sessionID, action: "edit", resources: ["src/new.txt"], save: ["*"] },
          ])
          expect(fixture.assertions[0]?.metadata).toMatchObject({
            files: [
              {
                file: "src/new.txt",
                status: "added",
                additions: 1,
                deletions: 0,
                patch: expect.stringContaining("+created"),
              },
            ],
          })
          expect(fixture.writes).toEqual([
            path.join(yield* Effect.promise(() => fs.realpath(tmp.path)), "src", "new.txt"),
          ])
        }),
      )
    }),
  )

  it.live("formats the committed file", () =>
    withTempDir((tmp) => {
      const fixture = makeWriteFixture()
      const target = path.join(tmp.path, "formatted.txt")
      fixture.formatFile = (file) =>
        Effect.promise(async () => {
          await fs.writeFile(file, (await fs.readFile(file, "utf8")).toUpperCase())
          return true
        })
      return withTool(tmp.path, fixture, (registry) =>
        Effect.gen(function* () {
          expect(yield* executeTool(registry, call({ path: "formatted.txt", content: "format me" }))).toMatchObject({
            status: "completed",
            metadata: {
              files: [
                {
                  file: "formatted.txt",
                  status: "added",
                  additions: 1,
                  deletions: 0,
                  patch: expect.stringContaining("+FORMAT ME"),
                },
              ],
            },
          })
          expect(yield* Effect.promise(() => fs.readFile(target, "utf8"))).toBe("FORMAT ME")
        }),
      )
    }),
  )

  it.live("overwrites a relative existing file and reports that it wrote the file", () =>
    withTempDir((tmp) => {
      const fixture = makeWriteFixture()
      return Effect.promise(() => fs.writeFile(path.join(tmp.path, "existing.txt"), "before")).pipe(
        Effect.andThen(
          withTool(tmp.path, fixture, (registry) =>
            executeTool(registry, call({ path: "existing.txt", content: "after" })),
          ),
        ),
        Effect.andThen((settled) =>
          Effect.gen(function* () {
            expect(settled).toEqual({
              status: "completed",
              output: "Wrote file successfully: existing.txt",
              content: [{ type: "text", text: "Wrote file successfully: existing.txt" }],
              metadata: {
                files: [
                  {
                    file: "existing.txt",
                    status: "modified",
                    additions: 1,
                    deletions: 1,
                    patch: expect.stringMatching(/-before[\s\S]*\+after/),
                  },
                ],
              },
            })
            expect(fixture.assertions[0]?.metadata).toMatchObject({
              files: [
                {
                  file: "existing.txt",
                  status: "modified",
                  additions: 1,
                  deletions: 1,
                  patch: expect.stringMatching(/-before[\s\S]*\+after/),
                },
              ],
            })
            expect(yield* Effect.promise(() => fs.readFile(path.join(tmp.path, "existing.txt"), "utf8"))).toBe("after")
            expect(fixture.writes).toHaveLength(1)
          }),
        ),
      )
    }),
  )

  for (const refusal of [
    {
      name: "content with an elision marker",
      prepare: undefined,
      content: "head\n// ... rest unchanged\n",
      match: /placeholder/,
    },
    {
      name: "a file that changed since it was read",
      prepare: (file: string) => FileKnown.remember(file, "what the model read"),
      content: "fresh content",
      match: /changed since you last read/,
    },
  ])
    it.live(`refuses a whole-file write of ${refusal.name} and leaves the file alone`, () =>
      withTempDir((tmp) => {
        const fixture = makeWriteFixture()
        const file = path.join(tmp.path, "guarded.txt")
        return Effect.promise(() => fs.writeFile(file, "original")).pipe(
          Effect.tap(() => Effect.sync(() => refusal.prepare?.(file))),
          Effect.andThen(
            withTool(tmp.path, fixture, (registry) =>
              executeTool(registry, call({ path: "guarded.txt", content: refusal.content })),
            ),
          ),
          Effect.andThen((settled) =>
            Effect.gen(function* () {
              expect(JSON.stringify(settled)).toMatch(refusal.match)
              expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("original")
              expect(fixture.assertions).toHaveLength(0)
            }),
          ),
        )
      }),
    )

  it.live("allows a whole-file write that matches what was last read", () =>
    withTempDir((tmp) => {
      const fixture = makeWriteFixture()
      const file = path.join(tmp.path, "fresh.txt")
      return Effect.promise(() => fs.writeFile(file, "same")).pipe(
        Effect.tap(() => Effect.sync(() => FileKnown.remember(file, "same"))),
        Effect.andThen(
          withTool(tmp.path, fixture, (registry) =>
            executeTool(registry, call({ path: "fresh.txt", content: "next" })),
          ),
        ),
        Effect.andThen(() => Effect.promise(() => fs.readFile(file, "utf8"))),
        Effect.andThen((text) => Effect.sync(() => expect(text).toBe("next"))),
      )
    }),
  )

  it.live("preserves exactly one BOM when overwriting existing files", () =>
    withTempDir((tmp) => {
      const fixture = makeWriteFixture()
      const preserved = path.join(tmp.path, "preserved.txt")
      const deduplicated = path.join(tmp.path, "deduplicated.txt")
      fixture.formatFile = (target) =>
        Effect.promise(async () => {
          await fs.writeFile(target, `\uFEFF\uFEFF\uFEFF${(await fs.readFile(target, "utf8")).replace(/^\uFEFF+/, "")}`)
          return true
        })
      return Effect.promise(() =>
        Promise.all([fs.writeFile(preserved, "\uFEFFbefore"), fs.writeFile(deduplicated, "\uFEFFbefore")]),
      ).pipe(
        Effect.andThen(
          withTool(tmp.path, fixture, (registry) =>
            Effect.gen(function* () {
              yield* executeTool(registry, call({ path: "preserved.txt", content: "after" }, "call-preserved"))
              yield* executeTool(
                registry,
                call({ path: "deduplicated.txt", content: "\uFEFFafter" }, "call-deduplicated"),
              )

              expect(yield* Effect.promise(() => fs.readFile(preserved, "utf8"))).toBe("\uFEFFafter")
              expect(yield* Effect.promise(() => fs.readFile(deduplicated, "utf8"))).toBe("\uFEFFafter")
            }),
          ),
        ),
      )
    }),
  )

  it.live("accepts an absolute file path inside the active Location", () =>
    withTempDir((tmp) => {
      const fixture = makeWriteFixture()
      const target = path.join(tmp.path, "absolute.txt")
      return withTool(tmp.path, fixture, (registry) =>
        executeTool(registry, call({ path: target, content: "inside" })),
      ).pipe(
        Effect.andThen((result) =>
          Effect.gen(function* () {
            expect(result).toMatchObject({
              status: "completed",
              content: [{ type: "text", text: "Created file successfully: absolute.txt" }],
            })
            expect(fixture.assertions.map((input) => input.action)).toEqual(["edit"])
            expect(yield* Effect.promise(() => fs.readFile(target, "utf8"))).toBe("inside")
          }),
        ),
      )
    }),
  )

  it.live("writes an external symlink target with only its in-location permission", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) => {
        const fixture = makeWriteFixture()
        if (process.platform === "win32") return Effect.void
        const target = path.join(outside.path, "external.txt")
        const link = path.join(active.path, "link.txt")
        return Effect.promise(async () => {
          await fs.writeFile(target, "before")
          await fs.symlink(target, link)
        }).pipe(
          Effect.andThen(
            withTool(active.path, fixture, (registry) =>
              executeTool(registry, call({ path: "link.txt", content: "after" })),
            ),
          ),
          Effect.andThen((result) =>
            Effect.sync(() => {
              expect(result.status).toBe("completed")
              expect(fixture.assertions.map((input) => input.action)).toEqual(["edit"])
              expect(fixture.assertions[0]?.resources).toEqual(["link.txt"])
            }),
          ),
          Effect.andThen(Effect.promise(() => fs.readFile(target, "utf8"))),
          Effect.tap((content) => Effect.sync(() => expect(content).toBe("after"))),
        )
      },
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("approves an explicit external absolute path before edit", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) => {
        const fixture = makeWriteFixture()
        const target = path.join(outside.path, "external.txt")
        return withTool(active.path, fixture, (registry) =>
          executeTool(registry, call({ path: target, content: "external" })),
        ).pipe(
          Effect.andThen((settled) =>
            Effect.gen(function* () {
              const absoluteTarget = target
              expect(fixture.assertions.map((input) => input.action)).toEqual(["external_directory", "edit"])
              expect(fixture.assertions[0]).toMatchObject({
                resources: [path.join(outside.path, "*").replaceAll("\\", "/")],
              })
              expect(fixture.assertions[1]).toMatchObject({
                resources: [absoluteTarget.replaceAll("\\", "/")],
                save: ["*"],
              })
              expect(settled).toMatchObject({
                status: "completed",
                output: `Created file successfully: ${absoluteTarget.replaceAll("\\", "/")}`,
              })
              expect(yield* Effect.promise(() => fs.readFile(target, "utf8"))).toBe("external")
              expect(fixture.writes).toEqual([absoluteTarget])
            }),
          ),
        )
      },
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("saves external directory approval at the nearest project directory", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) => {
        const fixture = makeWriteFixture()
        const repo = path.join(outside.path, "repo")
        const nested = path.join(repo, "packages", "app")
        const target = path.join(nested, "external.txt")
        return Effect.promise(() =>
          Promise.all([fs.mkdir(path.join(repo, ".git"), { recursive: true }), fs.mkdir(nested, { recursive: true })]),
        ).pipe(
          Effect.andThen(
            withTool(active.path, fixture, (registry) =>
              executeTool(registry, call({ path: target, content: "external" })),
            ),
          ),
          Effect.andThen(
            Effect.gen(function* () {
              expect(fixture.assertions[0]).toMatchObject({
                action: "external_directory",
                resources: [path.join(nested, "*").replaceAll("\\", "/")],
                save: [path.join(repo, "*").replaceAll("\\", "/")],
              })
            }),
          ),
        )
      },
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("does not write when external_directory or edit approval is denied", () =>
    Effect.acquireUseRelease(
      Effect.promise(() => Promise.all([tmpdir(), tmpdir()])),
      ([active, outside]) =>
        Effect.gen(function* () {
          const external = path.join(outside.path, "denied.txt")
          const fixture = makeWriteFixture()
          fixture.denyAction = "external_directory"
          expect(
            yield* withTool(active.path, fixture, (registry) =>
              executeTool(registry, call({ path: external, content: "blocked" })),
            ),
          ).toEqual({
            status: "error",
            error: { type: "permission.rejected", message: "Permission denied: external_directory" },
          })
          expect(fixture.assertions.map((input) => input.action)).toEqual(["external_directory"])
          expect(fixture.writes).toEqual([])

          const deniedEdit = makeWriteFixture()
          deniedEdit.denyAction = "edit"
          expect(
            yield* withTool(active.path, deniedEdit, (registry) =>
              executeTool(registry, call({ path: "denied.txt", content: "blocked" })),
            ),
          ).toEqual({
            status: "error",
            error: { type: "permission.rejected", message: "Permission denied: edit" },
          })
          expect(deniedEdit.assertions.map((input) => input.action)).toEqual(["edit"])
          expect(deniedEdit.writes).toEqual([])
        }),
      ([active, outside]) =>
        Effect.promise(() =>
          Promise.all([active[Symbol.asyncDispose](), outside[Symbol.asyncDispose]()]).then(() => undefined),
        ),
    ),
  )

  it.live("creates a new unformatted file without span failures or post-write reads", () => {
    const spans: Tracer.NativeSpan[] = []
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      },
    })
    return withTempDir((tmp) => {
      const fixture = makeWriteFixture()
      return withTool(tmp.path, fixture, (registry) =>
        Effect.gen(function* () {
          const target = path.join(yield* Effect.promise(() => fs.realpath(tmp.path)), "src", "fresh.txt")
          const settled = yield* executeTool(registry, call({ path: "src/fresh.txt", content: "hello" }))
          expect(settled.status).toBe("completed")
          // Only the pre-write diff probe and the 3-byte BOM header check run; the written file is not re-read.
          expect(fixture.reads).toEqual([
            { target, length: undefined },
            { target, length: 3 },
          ])
          const mutationSpans = spans.filter((span) => span.name.startsWith("FileMutation."))
          expect(mutationSpans.some((span) => span.name === "FileMutation.readOptionalText")).toBe(true)
          for (const span of mutationSpans) {
            if (span.status._tag === "Ended") {
              expect(Exit.isFailure(span.status.exit)).toBe(false)
            }
          }
        }),
      ).pipe(Effect.provideService(Tracer.Tracer, tracer))
    })
  })

  it.live("effects_min journals an overwrite so it can be undone, and never undoes over a later change", () =>
    withTempDir((tmp) =>
      withTempDir((data) => {
        const fixture = makeWriteFixture()
        const journal = path.join(data.path, "journal")
        process.env.OPENCODE_HARNESS_HOME = data.path
        return withTool(
          tmp.path,
          fixture,
          (registry) =>
            Effect.gen(function* () {
              const file = path.join(tmp.path, "notes.txt")
              yield* Effect.promise(() => fs.writeFile(file, "original\n"))
              // Read it whole first, as the stale-write guard requires.
              FileKnown.remember(file, "original\n")
              yield* executeTool(registry, call({ path: "notes.txt", content: "replaced\n" }))
              expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("replaced\n")
              const lines = (yield* Effect.promise(() => fs.readFile(path.join(journal, "journal.jsonl"), "utf8"))).trim().split("\n")
              expect(lines.map((line) => JSON.parse(line).state)).toEqual(["started", "settled"])
              expect(yield* Effect.promise(() => FileJournal.unsettled(journal))).toEqual([])
              const id = JSON.parse(lines[0]!).id
              // Someone else edits the file after the write: undo refuses and changes nothing.
              yield* Effect.promise(() => fs.writeFile(file, "someone else\n"))
              expect(yield* Effect.promise(() => FileJournal.undo(journal, id))).toMatchObject({ restored: false })
              expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("someone else\n")
              // Put the file back as the write left it: undo restores the original bytes.
              yield* Effect.promise(() => fs.writeFile(file, "replaced\n"))
              expect(yield* Effect.promise(() => FileJournal.undo(journal, id))).toEqual({ restored: true })
              expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("original\n")
            }),
        ).pipe(
          Effect.provideService(Flag.Overrides, "effects_min"),
          Effect.ensuring(Effect.sync(() => void delete process.env.OPENCODE_HARNESS_HOME)),
        )
      }),
    ),
  )

  it.live("appends the language server's errors to the result when lsp_diagnostics is on (C1)", () =>
    withTempDir((tmp) => {
      const fixture = makeWriteFixture()
      const document = new Document({
        type: "document",
        info: new Info({
          lsp: { fake: new ConfigLSP.Server({ command: ["bun", path.join(import.meta.dir, "fixture/fake-lsp.ts")], extensions: [".zzz"] }) },
        }),
      })
      return withTool(
        tmp.path,
        fixture,
        (registry) =>
          Effect.gen(function* () {
            const result = yield* executeTool(registry, call({ path: "a.zzz", content: "ok\nx BAD y\n" }))
            expect(result.status).toBe("completed")
            expect(JSON.stringify(result)).toContain("LSP (fake): 1 error")
            expect(JSON.stringify(result)).toContain("a.zzz:2:3 found BAD")
            const clean = yield* executeTool(registry, call({ path: "b.zzz", content: "fine\n" }, "call-b"))
            expect(JSON.stringify(clean)).not.toContain("LSP")
          }),
        [document],
      ).pipe(Effect.provideService(Flag.Overrides, "lsp_diagnostics"), Effect.ensuring(Effect.promise(() => Lsp.closeAll())))
    }),
  )

  it.live("isolates returned metadata from permission hooks that mutate the preview diff", () =>
    withTempDir((tmp) => {
      const fixture = makeWriteFixture()
      fixture.onAssert = (input) => {
        const files = input.metadata?.files as Array<{ patch: string }> | undefined
        if (files?.[0]) files[0].patch = "mutated-by-hook"
      }
      return withTool(tmp.path, fixture, (registry) =>
        executeTool(registry, call({ path: "hook.txt", content: "after" })),
      ).pipe(
        Effect.andThen((settled) =>
          Effect.sync(() => {
            expect(settled).toMatchObject({
              status: "completed",
              metadata: {
                files: [{ file: "hook.txt", status: "added", patch: expect.stringContaining("+after") }],
              },
            })
          }),
        ),
      )
    }),
  )
})
