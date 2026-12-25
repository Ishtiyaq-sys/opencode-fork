import { describe, expect, test } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { Effect, Layer } from "effect"
import { LaptopCdp } from "@opencode/core/orchestration/laptop/cdp"
import { PageCheckPlugin } from "@opencode/core/plugin/page-check"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR, scriptedLLM } from "./lib/orchestration"
import { executeTool, toolIdentity } from "./lib/tool"

const it = testEffect(Layer.empty)
// Loading a page needs a Chrome-family browser; machines without one skip the check in production too.
// Each page load takes about 2.5 s of settle time plus browser start, so two loads in one test pass bun's 5 s default.
const BROWSER_TIMEOUT = 30_000
const browserTest = (name: string, body: Parameters<typeof it.live>[1]) =>
  (LaptopCdp.executable() ? it.live : it.live.skip)(name, body, BROWSER_TIMEOUT)

describe("PageCheckPlugin", () => {
  test("a report names every distinct problem and tells the model to fix them", () => {
    const report = PageCheckPlugin.format("/x/index.html", ["failed to load a.js", "failed to load a.js", "boom (line 3)"])
    expect(report).toContain("found 2 problem(s)")
    expect(report).toContain("- failed to load a.js")
    expect(report).toContain("- boom (line 3)")
    expect(PageCheckPlugin.format("/x/index.html", [])).toContain("no script errors and no failed loads")
  })

  test("pagesWritten finds the HTML a write, an edit or a Code Mode program changed, and skips deleted and other files", () => {
    expect(PageCheckPlugin.pagesWritten("write", { path: "a.html" }, undefined)).toEqual(["a.html"])
    expect(PageCheckPlugin.pagesWritten("edit", { path: "a.ts" }, undefined)).toEqual([])
    const files = [
      { file: "./site/index.htm", status: "added" },
      { file: "site/old.html", status: "deleted" },
      { file: "site/app.js", status: "modified" },
      { file: "./site/index.htm", status: "modified" },
    ]
    expect(PageCheckPlugin.pagesWritten("execute", {}, { files })).toEqual(["./site/index.htm"])
    expect(PageCheckPlugin.pagesWritten("execute", {}, { toolCalls: 1 })).toEqual([])
    expect(PageCheckPlugin.pagesWritten("shell", {}, { files })).toEqual([])
  })

  browserTest("an edit to an HTML file comes back with the harness's report, so any model sees the broken page", () =>
    Effect.gen(function* () {
      const scripted = yield* scriptedLLM({})
      // The main agent edits directly only with dispatch manual; with dispatch on, the edit is refused and handed to specialists.
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { llm: scripted.llmContext, flags: { page_check: true }, settings: { dispatch: "manual" } })
      yield* Effect.promise(() => Bun.write(path.join(h.workdir.path, "page.html"), `<script>ok()</script>`))
      const settled = yield* executeTool(h.tools, {
        sessionID: h.caller.id,
        ...toolIdentity,
        call: { type: "tool-call", id: "edit-page", name: "edit", input: { path: "page.html", oldString: "ok()", newString: "window.Thing.start()" } },
      })
      expect(settled.status).toBe("completed")
      expect(JSON.stringify(settled.content)).toContain("Page check (harness)")
      expect(JSON.stringify(settled.content)).toContain("Cannot read properties of undefined")
    }),
  )

  browserTest("a page whose script is missing and whose code throws is reported; a working page is clean", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const broken = path.join(dir.path, "broken.html")
      const clean = path.join(dir.path, "clean.html")
      yield* Effect.promise(() =>
        Promise.all([
          Bun.write(broken, `<script src="missing.js"></script><script>window.Thing.start()</script>`),
          Bun.write(clean, `<canvas id="c"></canvas><script>document.getElementById("c").getContext("2d").fillRect(0, 0, 9, 9)</script>`),
        ]),
      )
      const report = yield* PageCheckPlugin.check(broken)
      expect(report).toContain("found 2 problem(s)")
      expect(report).toContain("failed to load")
      expect(report).toContain("missing.js")
      expect(report).toContain("Cannot read properties of undefined")
      expect(yield* PageCheckPlugin.check(clean)).toContain("no script errors and no failed loads")
    }),
  )
})

browserTest("a browser starts when the temporary folder is too deep for a socket path, as an evolution candidate's is", () =>
  Effect.gen(function* () {
    const previous = process.env.TMPDIR
    const deep = path.join((yield* tmpdirScoped()).path, "d".repeat(90))
    yield* Effect.promise(() => fs.mkdir(deep))
    yield* Effect.acquireUseRelease(
      Effect.sync(() => void (process.env.TMPDIR = deep)),
      () => Effect.scoped(LaptopCdp.launch()),
      () => Effect.sync(() => (previous === undefined ? delete process.env.TMPDIR : (process.env.TMPDIR = previous))),
    )
  }),
)
