import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopMemory } from "@opencode/core/orchestration/laptop/memory"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { SessionMessage } from "@opencode/core/session/message"
import { FSUtil } from "@opencode/util/fs-util"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Effect, Layer } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

const withFs = testEffect(AppNodeBuilder.build(LayerNode.group([FSUtil.node])))
const plain = testEffect(Layer.empty)
const it_live = plain.live
const it_pure = (name: string, body: () => void) => plain.live(name, () => Effect.sync(body))

describe("boot context (CH-18)", () => {
  it_pure("returns a short context whole and cuts a long one only at line ends, naming where the rest is", () => {
    expect(LaptopMemory.fitBoot("- a: 1\n- b: 2", "X")).toBe("- a: 1\n- b: 2")
    const long = Array.from({ length: 400 }, (_, index) => `- key-${index}: ${"v".repeat(30)}`).join("\n")
    const fitted = LaptopMemory.fitBoot(long, "/where/memory")
    const lines = fitted.split("\n")
    expect(fitted.length).toBeLessThanOrEqual(LaptopMemory.BOOT_LIMIT + 80)
    expect(lines.slice(0, -1).every((line) => /^- key-\d+: v{30}$/.test(line))).toBe(true)
    expect(lines.at(-1)).toMatch(/^\(\d+ more lines not shown; read \/where\/memory\)$/)
  })
})

describe("Phase 7.5: MEMORY.md and PREFS.md (#10)", () => {
  withFs.live("memory and preferences persist across restarts in two Markdown files that people can edit", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          yield* LaptopMemory.remember("memory", "invoices folder", "~/Documents/Invoices")
          yield* LaptopMemory.remember("memory", "city", "Pune")
          yield* LaptopMemory.remember("memory", "city", undefined)
          yield* LaptopMemory.remember("prefs", "editor", "helix")
          yield* LaptopMemory.remember("prefs", "tone", "short and direct")
          expect(yield* LaptopMemory.recall("memory")).toEqual({ "invoices folder": "~/Documents/Invoices" })
          expect(yield* LaptopMemory.recall("prefs")).toEqual({ editor: "helix", tone: "short and direct" })
          const memory = yield* Effect.promise(() => fs.readFile(path.join(home.path, "MEMORY.md"), "utf8"))
          expect(memory).toContain("# Memory")
          expect(memory).toContain("- invoices folder: ~/Documents/Invoices")
          expect(memory).not.toContain("Pune")
          // A person edits the file by hand; the agent keeps their text and updates only its own line.
          yield* Effect.promise(() => fs.writeFile(path.join(home.path, "PREFS.md"), "# Mine\n\nNotes I wrote.\n- editor: vim\n"))
          yield* LaptopMemory.remember("prefs", "browser", "brave")
          const prefs = yield* Effect.promise(() => fs.readFile(path.join(home.path, "PREFS.md"), "utf8"))
          expect(prefs).toBe("# Mine\n\nNotes I wrote.\n- editor: vim\n- browser: brave\n")
        }),
      )
    }),
  )

  it_pure("a note cannot forge another entry or break the format", () => {
    expect(LaptopMemory.edit("", "a", "one\n- b: injected")).toBe("- a: one - b: injected\n")
    expect(LaptopMemory.parse("- a: 1\n- a: 2\n- b: x: y\nplain text")).toEqual({ a: "2", b: "x: y" })
    expect(LaptopMemory.edit("- a: 1\n", "missing", undefined)).toBe("- a: 1\n")
  })

  withFs.live("a bad key is refused, and the boot context joins both files and points at the files instead of cutting an entry", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const bad = yield* LaptopMemory.remember("memory", "a:b", "x").pipe(Effect.flip)
          expect(bad.message).toContain("without a colon")
          expect(yield* LaptopMemory.bootContext()).toBe("")
          yield* LaptopMemory.remember("prefs", "editor", "helix")
          yield* LaptopMemory.remember("memory", "city", "Pune")
          expect(yield* LaptopMemory.bootContext()).toBe(
            "User preferences:\n- editor: helix\n\nRemembered about the user:\n- city: Pune",
          )
          yield* LaptopMemory.remember("memory", "long", "x".repeat(6000))
          const booted = yield* LaptopMemory.bootContext()
          expect(booted.length).toBeLessThanOrEqual(LaptopMemory.BOOT_LIMIT)
          expect(booted).toContain("User preferences:\n- editor: helix")
          expect(booted).not.toContain("xxxx")
          expect(booted).toMatch(/more lines not shown; read .*PREFS\.md and .*MEMORY\.md\)$/)
        }),
      )
    }),
  )

  it_live("the laptop agent's prompt carries its memory, a dev agent's does not, and the tool writes the files", () =>
    Effect.gen(function* () {
      const home = yield* tmpdirScoped()
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const call = (id: string, input: unknown) =>
            executeTool(h.tools, {
              sessionID: h.caller.id,
              agent: LaptopPlugin.AGENT,
              messageID: SessionMessage.ID.make(`msg_${id}`),
              call: { type: "tool-call", id, name: "laptop_memory", input },
            })
          expect((yield* call("w1", { action: "remember", file: "prefs", key: "terminal", value: "konsole" })).status).toBe("completed")
          expect((yield* call("w2", { action: "remember", key: "bank", value: "ask before paying" })).status).toBe("completed")
          const context = (agent: string) =>
            h.hooks.trigger("session", "context", {
              sessionID: h.caller.id,
              agent,
              model: h.caller.model!,
              system: [],
              messages: [],
              options: {},
              tools: {},
            } as never)
          expect(JSON.stringify((yield* context(LaptopPlugin.AGENT)).system)).toContain("- terminal: konsole")
          expect(JSON.stringify((yield* context("build")).system)).toContain("konsole")
        }),
      )
    }),
  )
})
