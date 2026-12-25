import { describe, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "path"
import { LaptopAtspi } from "@opencode/core/orchestration/laptop/atspi"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopRefs } from "@opencode/core/orchestration/laptop/refs"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Effect, Layer } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

// These tests act on a fake real desktop; item 0.6 refuses that while the sandbox is enforced.
const it = testEffect(Layer.succeed(LaptopSandbox.Enforce, false))

const node = (
  where: number[],
  role: string,
  name: string,
  rest: { count?: number; children?: LaptopAtspi.Node[] } = {},
): LaptopAtspi.Node => ({ path: where, role, name, ...rest })

const app = node([3], "application", "Settings", {
  count: 1,
  children: [
    node([3, 0], "frame", "Settings", {
      count: 3,
      children: [
        node([3, 0, 0], "filler", "", { count: 1, children: [node([3, 0, 0, 0], "push button", "Apply")] }),
        node([3, 0, 1], "toggle button", "Dark mode"),
        node([3, 0, 2], "panel", "Sidebar", { count: 40 }),
      ],
    }),
  ],
})

describe("Phase 7.3: semantic element ids (#6)", () => {
  it.live("an editable element shows the text it holds, so a typed value can be read back", () =>
    Effect.sync(() => {
      const field = { path: [0, 0], role: "text", name: "Name", value: "hello", states: ["focused"], count: 0 }
      expect(LaptopRefs.snapshot(LaptopRefs.empty, "Dialog", [field]).text).toBe('@e1 text "Name" value="hello" [focused]')
    }),
  )

  it.live("a snapshot lists elements as @eN, hides anonymous layout, and marks unread subtrees", () =>
    Effect.sync(() => {
      const listed = LaptopRefs.snapshot(LaptopRefs.empty, "Settings", [app])
      expect(listed.text).toBe(
        [
          '@e1 application "Settings"',
          '  @e2 frame "Settings"',
          '    @e3 push button "Apply"',
          '    @e4 toggle button "Dark mode"',
          '    @e5 panel "Sidebar" [+40]',
        ].join("\n"),
      )
      expect(LaptopRefs.lookup(listed.table, "@e3")?.path).toEqual([3, 0, 0, 0])
      expect(LaptopRefs.lookup(listed.table, "e4")?.name).toBe("Dark mode")
    }),
  )

  it.live("a node budget keeps a giant app small and says how much it left out", () =>
    Effect.sync(() => {
      const big = node([0], "application", "Slack", {
        children: Array.from({ length: 500 }, (_, index) => node([0, index], "push button", `Button ${index}`)),
      })
      const listed = LaptopRefs.snapshot(LaptopRefs.empty, "Slack", [big], { maxNodes: 10 })
      expect(listed.text.split("\n")).toHaveLength(11)
      expect(listed.hidden).toBe(491)
      expect(listed.text).toContain("491 more elements not shown")
    }),
  )

  it.live("ids keep counting across snapshots so an old ref never names a new element", () =>
    Effect.sync(() => {
      const first = LaptopRefs.snapshot(LaptopRefs.empty, "Settings", [app])
      const second = LaptopRefs.snapshot(first.table, "Settings", [node([4], "application", "Files")])
      expect(second.text).toBe('@e6 application "Files"')
      expect(LaptopRefs.lookup(second.table, "@e3")?.name).toBe("Apply")
    }),
  )
})

const python = (dir: string) =>
  Effect.promise(async () => {
    const bin = path.join(dir, "bin")
    await fs.mkdir(bin, { recursive: true })
    const file = path.join(bin, "python3")
    await fs.writeFile(
      file,
      [
        "#!/bin/sh",
        `echo "$3 $4 $5" >> "${dir}/calls.log"`,
        `case "$3" in`,
        `  apps|tree|sub|at) /usr/bin/cat "${dir}/$3.json" 2>/dev/null || exit 1;;`,
        `  *) echo "[]";;`,
        "esac",
      ].join("\n"),
    )
    await fs.chmod(file, 0o755)
    return bin
  })
const put = (dir: string, name: string, value: unknown) =>
  Effect.promise(() => fs.writeFile(path.join(dir, `${name}.json`), JSON.stringify(value)))
const calls = (dir: string) =>
  Effect.promise(() => fs.readFile(path.join(dir, "calls.log"), "utf8").catch(() => ""))

describe("Phase 7.3: STALE_REF refresh through the desktop tool", () => {
  it.live("snapshot, act by ref, re-find a moved element, and refuse a vanished one", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const bin = yield* python(dir.path)
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, { laptop: true })
      const unsubscribe = yield* h.bus.listen((event) => {
        if (event.type !== Permission.Event.Asked.type) return Effect.void
        const request = event.data as Permission.Request
        return h.permissions.reply({ requestID: request.id, reply: "once" }).pipe(Effect.ignore)
      })
      yield* Effect.addFinalizer(() => unsubscribe)
      const desktop = (id: string, input: unknown) =>
        withEnv({ PATH: `${bin}:/usr/bin` }, () =>
          executeTool(h.tools, {
            sessionID: h.caller.id,
            agent: LaptopPlugin.AGENT,
            messageID: SessionMessage.ID.make(`msg_${id}`),
            call: { type: "tool-call", id, name: "laptop_desktop", input },
          }),
        )
      const text = (result: { readonly status: string; readonly result?: unknown }) => JSON.stringify(result)

      yield* put(dir.path, "tree", [app])
      const snap = yield* desktop("snap", { action: "snapshot", app: "Settings" })
      expect(snap.status).toBe("completed")
      expect(text(snap)).toContain('@e3 push button')

      // The element is still where it was: no refresh.
      yield* put(dir.path, "at", [node([3, 0, 0, 0], "push button", "Apply")])
      const same = yield* desktop("same", { action: "act", ref: "@e3" })
      expect(same.status).toBe("completed")
      expect(text(same)).not.toContain("re-found")

      // The UI shifted: the path now holds something else, but Apply moved to [3,0,9].
      yield* put(dir.path, "at", [node([3, 0, 0, 0], "push button", "Cancel")])
      yield* put(dir.path, "tree", [
        node([3], "application", "Settings", { children: [node([3, 0], "frame", "Settings", { children: [node([3, 0, 9], "push button", "Apply")] })] }),
      ])
      const moved = yield* desktop("moved", { action: "act", ref: "@e3" })
      expect(moved.status).toBe("completed")
      expect(text(moved)).toContain("re-found")
      expect(yield* calls(dir.path)).toContain("act [3,0,9] click")

      // Apply is gone entirely: STALE_REF, and nothing is clicked.
      yield* put(dir.path, "tree", [node([3], "application", "Settings")])
      const before = yield* calls(dir.path)
      const gone = yield* desktop("gone", { action: "act", ref: "@e3" })
      expect(gone.status).toBe("error")
      expect(text(gone)).toContain("STALE_REF")
      expect((yield* calls(dir.path)).split("act ").length).toBe(before.split("act ").length)

      // Expanding a ref reads only that subtree.
      yield* put(dir.path, "at", [node([3, 0, 2], "panel", "Sidebar")])
      yield* put(dir.path, "sub", [node([3, 0, 2], "panel", "Sidebar", { children: [node([3, 0, 2, 0], "link", "Home")] })])
      const expanded = yield* desktop("expand", { action: "expand", ref: "@e5" })
      expect(text(expanded)).toContain('link \\"Home\\"')
    }),
  )
})

describe("Phase 7.3: pluggable visual grounder (#8)", () => {
  it.live("a grounder command adds icon boxes OCR cannot read, and bad output is refused", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const { LaptopVision } = yield* Effect.promise(() => import("@opencode/core/orchestration/laptop/vision"))
      const good = path.join(dir.path, "good.sh")
      const bad = path.join(dir.path, "bad.sh")
      yield* Effect.promise(async () => {
        await fs.writeFile(good, `#!/bin/sh\necho '[{"text":"gear icon","x":10,"y":20,"width":16,"height":16}]'\n`)
        await fs.writeFile(bad, `#!/bin/sh\necho 'I see a gear'\n`)
        await fs.chmod(good, 0o755)
        await fs.chmod(bad, 0o755)
      })
      const boxes = yield* LaptopVision.groundWith("screen.png", good)
      expect(boxes).toEqual([{ text: "gear icon", x: 10, y: 20, width: 16, height: 16, confidence: 100 }])
      expect(LaptopVision.ground(boxes, "gear icon")?.centerX).toBe(18)
      expect((yield* LaptopVision.groundWith("screen.png", bad).pipe(Effect.flip)).message).toContain("JSON array")
      expect(yield* LaptopVision.groundWith("screen.png", undefined)).toEqual([])
    }),
  )
})
