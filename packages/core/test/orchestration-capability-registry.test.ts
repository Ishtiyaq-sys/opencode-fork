import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { CapabilityRegistry as Cap } from "@opencode/core/orchestration/capability-registry"
import { CapabilityRuntime } from "@opencode/core/orchestration/capability-runtime"
import { LEAD_PERMISSIONS, VERIFIER_PERMISSIONS } from "@opencode/core/orchestration/plugin"
import { Permission } from "@opencode/core/permission"
import { Agent } from "@opencode/schema/agent"

const ok: Cap.Health = { status: "ok", detail: "ready" }
const missing: Cap.Health = { status: "missing", detail: "not installed" }

const manifest = (over: Partial<Cap.Manifest> & Pick<Cap.Manifest, "id">): Cap.Manifest => ({
  kind: "runtime",
  title: over.id,
  description: "",
  operations: [],
  tools: [],
  dependencies: [],
  permissions: [],
  scopes: ["temp"],
  verify: "probe",
  alternatives: [],
  ...over,
})

const entries = (list: ReadonlyArray<[Cap.Manifest, Cap.Health]>, modes: Record<string, Cap.Mode> = {}) =>
  Cap.entries(
    list.map(([m]) => m),
    modes,
    new Map(list.map(([m, h]) => [m.id, h])),
  )

describe("CapabilityRegistry (2.7)", () => {
  test("resolve picks a usable capability for an operation and lists the others as alternatives", () => {
    const all = entries([
      [manifest({ id: "a", operations: ["doc.pdf"] }), ok],
      [manifest({ id: "b", operations: ["doc.pdf"] }), ok],
    ])
    const r = Cap.resolve(all, "doc.pdf")
    expect(r.use?.manifest.id).toBe("a")
    expect(r.alternatives.map((e) => e.manifest.id)).toEqual(["b"])
  })

  test("an On capability is preferred over Auto, and Off is never chosen, even as a fallback", () => {
    const all = entries(
      [
        [manifest({ id: "a", operations: ["x"] }), ok],
        [manifest({ id: "b", operations: ["x"] }), ok],
        [manifest({ id: "c", operations: ["x"] }), ok],
      ],
      { b: "on", c: "off" },
    )
    const r = Cap.resolve(all, "x")
    expect(r.use?.manifest.id).toBe("b")
    expect(r.alternatives.map((e) => e.manifest.id)).toEqual(["a"])
    const onlyOff = Cap.resolve(entries([[manifest({ id: "c", operations: ["x"] }), ok]], { c: "off" }), "x")
    expect(onlyOff.use).toBeUndefined()
    expect(onlyOff.gap?.reason).toMatch(/off/i)
  })

  test("a capability whose dependency is off or missing is unusable, and says why", () => {
    const all = entries(
      [
        [manifest({ id: "ffmpeg", operations: ["video.frames"] }), ok],
        [manifest({ id: "whisper", operations: ["speech.transcribe"], dependencies: ["ffmpeg"] }), ok],
      ],
      { ffmpeg: "off" },
    )
    const whisper = all.find((e) => e.manifest.id === "whisper")!
    expect(whisper.usable).toBe(false)
    expect(whisper.reason).toMatch(/ffmpeg/)
    expect(Cap.resolve(all, "speech.transcribe").use).toBeUndefined()
  })

  test("a gap names the missing capability and its trusted provisioning recipe; it never claims success", () => {
    const all = entries([[manifest({ id: "openscad", operations: ["cad.scad.render"], provision: "openscad-appimage" }), missing]])
    const r = Cap.resolve(all, "cad.scad.render")
    expect(r.use).toBeUndefined()
    expect(r.gap).toMatchObject({ operation: "cad.scad.render", provisionable: [{ id: "openscad", recipe: "openscad-appimage" }] })
    expect(Cap.resolve(all, "unknown.op").gap?.reason).toMatch(/no capability/i)
  })

  test("Off becomes permission denies for the capability's tools, which hide them like any denied tool", () => {
    const all = entries(
      [
        [manifest({ id: "tool:webfetch", kind: "tool", tools: ["webfetch"] }), ok],
        [manifest({ id: "mcp:github", kind: "mcp", tools: ["github_*"] }), ok],
        [manifest({ id: "skill:xlsx", kind: "skill", tools: [] }), ok],
        [manifest({ id: "tool:read", kind: "tool", tools: ["read"] }), ok],
      ],
      { "tool:webfetch": "off", "mcp:github": "off", "skill:xlsx": "off" },
    )
    const rules = Cap.denies(Cap.entries(Cap.offManifests({ "tool:webfetch": "off", "mcp:github": "off", "skill:xlsx": "off" }), { "tool:webfetch": "off", "mcp:github": "off", "skill:xlsx": "off" }, new Map()))
    expect(Permission.evaluate("skill", "xlsx", rules).effect).toBe("deny")
    // Tools and MCP servers are hidden by exact id: shared permissions and prefix-sharing servers are not affected.
    const hidden = Cap.hiddenTools({ "tool:write": "off", "mcp:my": "off" }, [
      { id: "write" }, { id: "edit" }, { id: "my_query", namespace: "my" }, { id: "my_db_query", namespace: "my_db" },
    ])
    expect([...hidden]).toEqual(["write", "my_query"])
    void all
    expect(Permission.isActionDenied("read", rules)).toBe(false)
    // Activation never adds allows: the rules are denies only.
    expect(rules.every((r) => r.effect === "deny")).toBe(true)
  })

  test("modes come from config, and an unknown mode value is ignored rather than trusted", () => {
    expect(Cap.modes({ capabilities: { openscad: "off", typst: "on", bad: "maybe" } } as never)).toEqual({ openscad: "off", typst: "on" })
    expect(Cap.modes(undefined)).toEqual({})
  })

  test("a missing runtime names the id that capability_provision accepts, not its recipe's", async () => {
    for (const item of CapabilityRuntime.CATALOG.filter((entry) => entry.provision)) {
      const health = await Effect.runPromise(CapabilityRuntime.probe(item.id))
      if (health.status === "missing") expect(health.detail).toEndWith(`(installable: ${item.id})`)
    }
  })

  test("installing a runtime asks the person by default, in a session and in an orchestrated agent", () => {
    for (const rules of [Agent.Info.default(Agent.ID.make("build")).permissions, LEAD_PERMISSIONS, VERIFIER_PERMISSIONS])
      expect(rules.findLast((rule) => rule.action === "capability_provision" || rule.action === "*")?.effect).toBe("ask")
  })

  test("search discloses progressively: compact lines ranked by match, Off shown as off, never their tools", () => {
    const all = entries(
      [
        [manifest({ id: "openscad", title: "OpenSCAD", description: "Renders OpenSCAD models", operations: ["cad.scad.render"], provision: "openscad-appimage" }), missing],
        [manifest({ id: "typst", title: "Typst", description: "Typeset PDF documents", operations: ["document.pdf"] }), ok],
        [manifest({ id: "tool:webfetch", kind: "tool", title: "webfetch", description: "Fetch a URL", tools: ["webfetch"] }), ok],
      ],
      { "tool:webfetch": "off" },
    )
    const lines = Cap.search(all, "pdf document")
    expect(lines[0]).toMatch(/^typst · runtime · usable/)
    expect(Cap.search(all, "scad")[0]).toMatch(/openscad · runtime · unusable .*installable/)
    expect(Cap.search(all, "fetch")[0]).toMatch(/tool:webfetch · tool · off/)
    expect(Cap.search(all, "")).toHaveLength(3)
  })

  test("inspect gives the whole manifest, health and reason in plain lines", () => {
    const [e] = entries([[manifest({ id: "whisper", title: "whisper", operations: ["speech.transcribe"], dependencies: ["ffmpeg"], verify: "whisper-cli --help" }), ok]])
    const text = Cap.inspect(e!).join("\n")
    expect(text).toContain("operations: speech.transcribe")
    expect(text).toContain("dependencies: ffmpeg")
    expect(text).toContain("verify: whisper-cli --help")
    expect(text).toMatch(/usable: no \(needs ffmpeg/)
  })

  test("an Off pack still appears in the catalog as off, with no tools to deny", () => {
    const [m] = Cap.offManifests({ "pack:15-": "off", "pack:13-": "on" })
    expect(m).toMatchObject({ id: "pack:15-", kind: "pack", tools: [] })
    expect(Cap.offManifests({ "pack:15-": "off" })).toHaveLength(1)
  })

  test("gapHints names an unusable, not-Off runtime the task needs, and nothing for Off or unrelated runtimes", () => {
    const rt = (id: string, operations: string[], provision?: string): Cap.Manifest => ({ id, kind: "runtime", title: id, description: "", operations, tools: [], dependencies: [], permissions: [], scopes: ["temp"], verify: "v", alternatives: [], ...(provision ? { provision } : {}) })
    const manifests = [rt("openscad", ["cad.scad.render"], "openscad-appimage"), rt("whisper", ["speech.transcribe"]), rt("typst", ["document.pdf"])]
    const missing = { status: "missing", detail: "not installed" } as const
    const all = Cap.entries(manifests, { whisper: "off" }, new Map<string, Cap.Health>([["openscad", missing], ["whisper", missing], ["typst", { status: "ok", detail: "ready" } as const]]))
    expect(Cap.gapHints(all, "Render the bracket.scad model and transcribe the audio; write a PDF")).toEqual([
      "Capability gap: openscad is unusable (not installed); capability_provision can install it after the person approves.",
    ])
    expect(Cap.gapHints(all, "rescad nothing here")).toEqual([])
  })
})

describe("2.2 app capabilities and task-intent search", () => {
  const all = entries([
    [manifest({ id: "app:quickbooks", kind: "app", title: "QuickBooks", description: "accounting", operations: ["accounting.invoice.create", "accounting.customer.read"], provider: "composio", effects: { "accounting.invoice.create": "write", "accounting.customer.read": "read" } }), ok],
    [manifest({ id: "runtime:office", kind: "runtime", title: "Spreadsheets", description: "xlsx generation", operations: ["document.xlsx"] }), ok],
    [manifest({ id: "app:gmail", kind: "app", title: "Gmail", description: "mail", operations: ["email.draft", "email.send"], provider: "composio", effects: { "email.draft": "write", "email.send": "destructive" } }), ok],
    [manifest({ id: "runtime:ffmpeg", kind: "runtime", title: "FFmpeg", description: "video", operations: ["media.video"] }), ok],
  ])

  test("a task that names no app finds accounting, spreadsheet and email capabilities", () => {
    const found = Cap.search(all, "create an invoice for my client").map((line) => line.split(" · ")[0])
    expect(found).toContain("app:quickbooks")
    expect(found).toContain("runtime:office")
    expect(found).toContain("app:gmail")
    expect(found).not.toContain("runtime:ffmpeg")
  })

  test("inspect shows the provider and each operation's side effect", () => {
    const lines = Cap.inspect(all.find((e) => e.manifest.id === "app:gmail")!).join("\n")
    expect(lines).toContain("provider: composio")
    expect(lines).toContain("email.send (destructive)")
  })
})

describe("scopes and fallback ladders", () => {
  const mcp = (id: string, scopes: string[] = ["network"]) => manifest({ id: `mcp:${id}`, kind: "mcp", scopes })
  const ladder = { "mcp:docs": ["mcp:wide", "mcp:mirror", "mcp:last"] }
  const list = (docs: Cap.Health, modes: Record<string, Cap.Mode> = {}, mirror: Cap.Health = ok) =>
    Cap.ladders(entries([[mcp("docs"), docs], [mcp("wide", ["network", "workspace"]), ok], [mcp("mirror"), mirror], [mcp("last"), ok]], modes), ladder)

  test("alternatives stand by while the primary works, and the first safe one takes over when it is unhealthy or Off", () => {
    expect([...list(ok).standby]).toEqual(["mcp:wide", "mcp:mirror", "mcp:last"])
    for (const result of [list(missing), list(ok, { "mcp:docs": "off" })]) {
      expect(result.ladders[0]).toMatchObject({ use: "mcp:mirror", passed: ["mcp:wide reaches further than mcp:docs (workspace)"] })
      expect([...result.standby]).toEqual(["mcp:wide", "mcp:last"])
    }
  })

  test("a primary still connecting is not taken for a working one", () => {
    expect(list({ status: "unknown", detail: "connecting" }).ladders[0]!.use).toBe("mcp:mirror")
  })

  test("an Off or unhealthy alternative is passed over with its reason, and no safe one is reported as none", () => {
    expect(list(missing, { "mcp:mirror": "off" }).ladders[0]).toMatchObject({ use: "mcp:last", passed: [expect.any(String), "mcp:mirror: turned off"] })
    const none = list(missing, { "mcp:mirror": "off", "mcp:last": "off" }).ladders[0]!
    expect([none.use, none.passed.length]).toEqual([undefined, 3])
  })

  test("nothing stands in for a primary that is not registered", () => {
    const result = Cap.ladders(entries([[mcp("last"), ok]]), { "tool:gone": ["mcp:last"] })
    expect(result.ladders[0]).toEqual({ primary: "tool:gone", passed: ["tool:gone is not registered"] })
    // Nor is a working capability hidden behind one that does not exist.
    expect([...result.standby]).toEqual([])
  })

  test("a manifest that names no scope, an unknown one, or a write into a protected path is unusable", () => {
    const judge = (scopes: string[]) => Cap.entries([mcp("x", scopes)], {}, new Map([["mcp:x", ok]]), (path) => path.startsWith("/harness"))[0]!
    expect(judge([]).reason).toBe("declares no resource scope")
    expect(judge(["everything"]).reason).toContain("unknown resource scope")
    expect(judge(["write:/harness/src"]).reason).toContain("protected harness path")
    expect(judge(["read:/harness/src", "write:/home/me/out"]).usable).toBe(true)
  })

  test("a tool keeps its plugin when a registry copies it, so two folders never mix owners", () => {
    const here = { ...Cap.owned({ id: "ticket_new" }, "acme.tickets"), id: "ticket_new" }
    const there = { ...Cap.owned({ id: "ticket_new" }, "other.tickets"), id: "ticket_new" }
    expect([Cap.ownerOf(here), Cap.ownerOf(there), JSON.stringify(here)]).toEqual(["acme.tickets", "other.tickets", '{"id":"ticket_new"}'])
  })

  test("Off removes exactly a plugin's tools and the computer-use tools", () => {
    const tools = [{ id: "ticket_new", owner: "acme.tickets" }, { id: "laptop_input", namespace: "laptop" }, { id: "read" }]
    expect([...Cap.hiddenTools({ "plugin:acme.tickets": "off" }, tools)]).toEqual(["ticket_new"])
    expect([...Cap.hiddenTools({ "computer:laptop": "off" }, tools)]).toEqual(["laptop_input"])
  })
})
