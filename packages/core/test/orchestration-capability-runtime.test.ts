import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { CapabilityRuntime as Rt } from "@opencode/core/orchestration/capability-runtime"
import { CapabilityRegistry as Cap } from "@opencode/core/orchestration/capability-registry"

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cap-rt-"))
const saved = { ...process.env }
// Other suites in the same process may leave overrides set; each test starts without them.
beforeEach(() => {
  for (const k of ["OPENCODE_OPENSCAD", "OPENCODE_CAD_PYTHON", "OPENCODE_WHISPER_MODEL", "OPENCODE_WHISPER"]) delete process.env[k]
})
afterEach(() => {
  for (const k of ["XDG_DATA_HOME", "OPENCODE_OPENSCAD", "OPENCODE_CAD_PYTHON", "OPENCODE_WHISPER_MODEL", "PATH"]) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

const script = (dir: string, name: string, body: string) => {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return file
}

describe("CapabilityRuntime (2.7)", () => {
  test("every runtime manifest is complete and every recipe it names exists, pinned to a checksum or version", () => {
    for (const m of Rt.CATALOG) {
      expect(m.kind).toBe("runtime")
      expect(m.operations.length).toBeGreaterThan(0)
      expect(m.verify.length).toBeGreaterThan(0)
      if (m.provision) expect(Rt.RECIPES[m.provision]).toBeDefined()
    }
    for (const r of Object.values(Rt.RECIPES)) expect(r.pinned).toMatch(/sha256:[0-9a-f]{64}|==\d/)
  })

  test("locate prefers the env override, then the capabilities folder, then PATH", () => {
    process.env.XDG_DATA_HOME = path.join(tmp, "data")
    const inFolder = script(path.join(tmp, "data/opencode/capabilities/openscad"), "AppRun", "echo OpenSCAD version 1")
    process.env.PATH = path.join(tmp, "bin")
    script(path.join(tmp, "bin"), "openscad", "echo OpenSCAD version 0")
    expect(Rt.locate("openscad")?.path).toBe(inFolder)
    process.env.OPENCODE_OPENSCAD = "/custom/openscad"
    expect(Rt.locate("openscad")?.path).toBe("/custom/openscad")
    delete process.env.OPENCODE_OPENSCAD
    fs.rmSync(inFolder)
    expect(Rt.locate("openscad")?.path).toBe(path.join(tmp, "bin", "openscad"))
  })

  test("whisper needs both its binary and a model; either missing is reported, not guessed", () => {
    process.env.XDG_DATA_HOME = path.join(tmp, "data2")
    process.env.PATH = path.join(tmp, "bin2")
    script(path.join(tmp, "bin2"), "whisper-cli", "echo usage")
    expect(Rt.locate("whisper")).toBeUndefined()
    const model = path.join(tmp, "data2/opencode/capabilities/whisper/ggml-tiny.bin")
    fs.mkdirSync(path.dirname(model), { recursive: true })
    fs.writeFileSync(model, "x")
    expect(Rt.locate("whisper")).toMatchObject({ path: path.join(tmp, "bin2", "whisper-cli"), extra: { model } })
  })

  test("probe runs the verification command and reports ok with a version, or missing", async () => {
    process.env.XDG_DATA_HOME = path.join(tmp, "data3")
    process.env.PATH = path.join(tmp, "bin3")
    script(path.join(tmp, "bin3"), "typst", "echo typst 0.14.2")
    const ok = await Effect.runPromise(Rt.probe("typst"))
    expect(ok).toMatchObject({ status: "ok", version: "typst 0.14.2" })
    const missing = await Effect.runPromise(Rt.probe("libreoffice"))
    expect(missing.status).toBe("missing")
  })

  test("a broken binary is failed, not ok", async () => {
    process.env.XDG_DATA_HOME = path.join(tmp, "data4")
    process.env.PATH = path.join(tmp, "bin4")
    script(path.join(tmp, "bin4"), "typst", "echo boom >&2; exit 9")
    expect((await Effect.runPromise(Rt.probe("typst"))).status).toBe("failed")
  })

  test("runtime health feeds the registry: a missing provisionable runtime shows up as a gap with its recipe", async () => {
    process.env.XDG_DATA_HOME = path.join(tmp, "data5")
    process.env.PATH = path.join(tmp, "bin5")
    const health = new Map(await Effect.runPromise(Effect.forEach(Rt.CATALOG, (m) => Rt.probe(m.id).pipe(Effect.map((h) => [m.id, h] as const)))))
    const r = Cap.resolve(Cap.entries(Rt.CATALOG, {}, health), "cad.scad.render")
    expect(r.gap?.provisionable).toEqual([{ id: "openscad", recipe: "openscad-appimage" }])
  })

  test("a download recipe refuses bytes whose sha256 does not match its pin, and installs nothing", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("tampered") })
    try {
      const dest = path.join(tmp, "dl", "model.bin")
      const exit = await Effect.runPromiseExit(Rt.download(`http://localhost:${server.port}/m`, "0".repeat(64), dest))
      expect(exit._tag).toBe("Failure")
      expect(fs.existsSync(dest)).toBe(false)
      const good = Bun.CryptoHasher.hash("sha256", "tampered", "hex")
      await Effect.runPromise(Rt.download(`http://localhost:${server.port}/m`, good, dest))
      expect(fs.readFileSync(dest, "utf8")).toBe("tampered")
    } finally {
      server.stop(true)
    }
  })

  test("the OpenCascade lock pins every wheel by sha256, and the install requires those hashes", () => {
    const lines = Rt.OCP_LOCK.trim().split("\n")
    expect(lines.length).toBeGreaterThan(5)
    for (const line of lines) expect(line).toMatch(/^[\w.-]+==[\w.]+( --hash=sha256:[0-9a-f]{64})+$/)
    expect(Rt.RECIPES["openscad-appimage"]!.pinned.match(/sha256:[0-9a-f]{64}/g)?.length).toBe(2)
  })

  const recipe = (run: Rt.Recipe["run"]): Rt.Recipe => ({ id: "fake", title: "fake", pinned: "test", target: "fake", entry: "bin", run })

  test("a failed install leaves no staging folder or lock behind and keeps the working install", async () => {
    process.env.XDG_DATA_HOME = path.join(tmp, "fail")
    const root = Rt.home()
    fs.mkdirSync(path.join(root, "fake"), { recursive: true })
    fs.writeFileSync(path.join(root, "fake", "bin"), "old")
    const exit = await Effect.runPromiseExit(
      Rt.install(recipe((staging) => Effect.sync(() => fs.writeFileSync(path.join(staging, "half"), "x")).pipe(Effect.andThen(Effect.fail(new Rt.ProvisionError("boom")))))),
    )
    expect(exit._tag).toBe("Failure")
    expect(fs.readdirSync(root).sort()).toEqual(["fake"])
    expect(fs.readFileSync(path.join(root, "fake", "bin"), "utf8")).toBe("old")
    // A thrown error inside a step is a clean failure too, never a crash.
    const thrown = await Effect.runPromiseExit(Rt.install(recipe(() => Effect.tryPromise({ try: () => Promise.reject(new Error("disk full")), catch: (e) => new Rt.ProvisionError(String(e)) }))))
    expect(thrown._tag).toBe("Failure")
    // A success swaps the new build in.
    const done = await Effect.runPromise(
      Rt.install(recipe((staging) => Effect.sync(() => (fs.mkdirSync(path.join(staging, "out")), fs.writeFileSync(path.join(staging, "out", "bin"), "new"), path.join(staging, "out"))))),
    )
    expect(done).toBe(path.join(root, "fake", "bin"))
    expect(fs.readFileSync(done, "utf8")).toBe("new")
    expect(fs.readdirSync(root).sort()).toEqual(["fake"])
  })

  test("two installs of one recipe at once: the second is refused, not run over the first", async () => {
    process.env.XDG_DATA_HOME = path.join(tmp, "race")
    let runs = 0
    const slow = recipe((staging) => Effect.sync(() => runs++).pipe(Effect.andThen(Effect.sleep("100 millis")), Effect.as(staging)))
    const [a, b] = await Promise.all([Effect.runPromiseExit(Rt.install(slow)), Effect.runPromiseExit(Effect.sleep("20 millis").pipe(Effect.andThen(Rt.install(slow))))])
    expect(a._tag).toBe("Success")
    expect(b._tag).toBe("Failure")
    expect(String((b as { cause: unknown }).cause)).toContain("already being installed")
    expect(runs).toBe(1)
    // The lock is released afterwards.
    expect((await Effect.runPromiseExit(Rt.install(slow)))._tag).toBe("Success")
  })
})
