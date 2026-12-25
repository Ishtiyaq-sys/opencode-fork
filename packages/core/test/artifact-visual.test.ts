import { afterAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Cause, Effect, Exit } from "effect"
import { ArtifactFormat } from "@opencode/core/artifact/format"
import { PhotonNormalize } from "@opencode/core/image/photon-normalize"
import * as Visual from "@opencode/core/artifact/visual"

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
})()
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "art-visual-"))
const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args])

// A box with faces at x 0..10, y 0..20, z 0..30, outward normals: volume 6000, area 2200.
function boxStl(): string {
  const v = (x: number, y: number, z: number) => [x * 10, y * 20, z * 30]
  const quads = [
    [v(0, 0, 0), v(0, 1, 0), v(1, 1, 0), v(1, 0, 0)],
    [v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)],
    [v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)],
    [v(0, 1, 0), v(0, 1, 1), v(1, 1, 1), v(1, 1, 0)],
    [v(0, 0, 0), v(0, 0, 1), v(0, 1, 1), v(0, 1, 0)],
    [v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)],
  ]
  const tri = (a: number[], b: number[], c: number[]) =>
    `facet normal 0 0 0\nouter loop\nvertex ${a.join(" ")}\nvertex ${b.join(" ")}\nvertex ${c.join(" ")}\nendloop\nendfacet`
  return `solid box\n${quads.flatMap(([a, b, c, d]) => [tri(a!, b!, c!), tri(a!, c!, d!)]).join("\n")}\nendsolid box\n`
}

describe("ArtifactFormat — visual and CAD retrieval (2.0C)", () => {
  const envBefore = { cad: process.env.OPENCODE_CAD_PYTHON, scad: process.env.OPENCODE_OPENSCAD }
  afterAll(() => {
    for (const [k, v] of [["OPENCODE_CAD_PYTHON", envBefore.cad], ["OPENCODE_OPENSCAD", envBefore.scad]] as const)
      v === undefined ? delete process.env[k] : (process.env[k] = v)
  })
  test("STL mesh: real geometry and a rendered preview image", async () => {
    const bytes = new TextEncoder().encode(boxStl())
    expect(ArtifactFormat.detect("part.stl")).toBe("mesh")
    const geometry = await run(ArtifactFormat.load(bytes, "mesh", { geometry: true }, { maxTokens: 4000 }))
    expect(geometry.content).toContain("triangles: 12")
    expect(geometry.content).toContain("dimensions: 10 x 20 x 30")
    expect(geometry.content).toContain("volume: 6000")
    expect(geometry.content).toContain("surface area: 2200")
    expect(geometry.content).toContain("open edges: 0")
    const preview = await run(ArtifactFormat.load(bytes, "mesh", { preview: true }, { maxTokens: 4000 }))
    expect(preview.images?.length).toBe(1)
    const img = (await PhotonNormalize.load()).PhotonImage.new_from_byteslice(preview.images![0]!.data)
    expect(img.get_width()).toBeGreaterThan(100)
  })

  test("OpenSCAD: top-level parameters with their comments, not module bodies", async () => {
    const scad = "width = 40; // mm\nholes = 4;\nmodule plate() {\n  inner = 3;\n  cube([width, 10, 2]);\n}\nplate();\n"
    const loaded = await run(ArtifactFormat.load(new TextEncoder().encode(scad), "cad", { parameters: true }, { maxTokens: 4000 }))
    expect(loaded.content).toBe("width = 40 // mm\nholes = 4")
  })

  test.skipIf(!hasFfmpeg)("image: full image and an actual cropped region, as image data", async () => {
    const file = path.join(tmp, "halves.png")
    ffmpeg("-f", "lavfi", "-i", "color=red:s=100x80", "-f", "lavfi", "-i", "color=blue:s=100x80", "-filter_complex", "hstack", "-frames:v", "1", file)
    const bytes = new Uint8Array(fs.readFileSync(file))
    const photon = await PhotonNormalize.load()
    const full = await run(ArtifactFormat.load(bytes, "image", { full: true }, { maxTokens: 4000 }))
    expect(photon.PhotonImage.new_from_byteslice(full.images![0]!.data).get_width()).toBe(200)
    const region = await run(ArtifactFormat.load(bytes, "image", { region: "100,0,100,80" }, { maxTokens: 4000 }))
    const crop = photon.PhotonImage.new_from_byteslice(region.images![0]!.data)
    expect([crop.get_width(), crop.get_height()]).toEqual([100, 80])
    const [r, , b] = crop.get_raw_pixels()
    expect(b! > 200 && r! < 50).toBe(true)
    const outside = await Effect.runPromiseExit(ArtifactFormat.load(bytes, "image", { region: "150,0,100,80" }, { maxTokens: 4000 }))
    expect(Exit.isFailure(outside)).toBe(true)
  })

  test.skipIf(!hasFfmpeg)("video: frames at timestamps, an evenly spaced range paged by budget, and the subtitle transcript", async () => {
    const srt = path.join(tmp, "s.srt")
    fs.writeFileSync(srt, "1\n00:00:00,500 --> 00:00:02,000\nHello frame world\n")
    const file = path.join(tmp, "clip.mp4")
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=160x120:duration=4:rate=10", "-i", srt, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:s", "mov_text", file)
    const bytes = new Uint8Array(fs.readFileSync(file))
    const one = await run(ArtifactFormat.load(bytes, "video", { times: "1.5" }, { maxTokens: 4000 }))
    expect(one.images?.map((i) => i.label)).toEqual(["frame at 1.5s"])
    const paged = await run(ArtifactFormat.load(bytes, "video", { times: "0-3", count: 4 }, { maxTokens: 30 }))
    expect(paged.images?.length).toBe(1)
    expect(paged.nextCursor).toBe("1")
    const next = await run(ArtifactFormat.load(bytes, "video", { times: "0-3", count: 4, cursor: paged.nextCursor }, { maxTokens: 30 }))
    expect(next.images?.[0]?.label).toBe("frame at 1s")
    const transcript = await run(ArtifactFormat.load(bytes, "video", { transcript: true }, { maxTokens: 4000 }))
    expect(transcript.content).toContain("Hello frame world")
  })

  test.skipIf(!hasFfmpeg)("video: a range ending at the clip's end returns the last frame instead of failing", async () => {
    const file = path.join(tmp, "end.mp4")
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=64x48:duration=2:rate=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", file)
    const bytes = new Uint8Array(fs.readFileSync(file))
    const whole = await run(ArtifactFormat.load(bytes, "video", { times: "0-99", count: 3 }, { maxTokens: 100_000 }))
    expect(whole.images?.length).toBe(3)
  })

  test.skipIf(!hasFfmpeg)("video: an HLS playlist disguised as mp4 is refused, not fetched", async () => {
    const secret = path.join(tmp, "secret.png")
    ffmpeg("-f", "lavfi", "-i", "color=red:s=16x16", "-frames:v", "1", secret)
    const m3u = `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nfile://${secret}\n#EXT-X-ENDLIST\n`
    const exit = await Effect.runPromiseExit(ArtifactFormat.load(new TextEncoder().encode(m3u), "video", { times: "0" }, { maxTokens: 4000 }))
    expect(Exit.isFailure(exit)).toBe(true)
  })

  test("video: a comma list of times is capped like a range", () => {
    expect(() => Visual.timestamps(Array(65).fill("0").join(","), undefined, 10)).toThrow(/at most 64/)
  })

  test("mesh: a large mesh previews without overflowing the stack", () => {
    const tris = Array.from({ length: 400_000 }, (_, i) => [[i, 0, 0], [i + 1, 0, 0], [i, 1, 0]] as const) as never
    expect(Visual.meshPreview(tris).width).toBe(512)
  })

  test("mesh: a preview whose rasterizing work is unbounded is refused quickly", () => {
    const big = [[-1e6, -1e6, 0], [1e6, -1e6, 0], [0, 1e6, 0]] as const
    const tiny = [[0, 0, 0], [1, 0, 0], [0, 1, 0]] as const
    const tris = [...Array(5_000).fill(big), tiny] as never
    const t0 = performance.now()
    expect(() => Visual.meshPreview(tris)).toThrow(/too much/)
    expect(performance.now() - t0).toBeLessThan(500)
  })

  test("mesh: a binary STL beyond the triangle cap is refused before parsing", () => {
    const n = 3_000_000
    const head = Buffer.alloc(84)
    head.writeUInt32LE(n, 80)
    // Only the header is checked against the cap, so a lying count with the right size is never allocated per vertex.
    const bytes = new Uint8Array(84 + n * 50)
    bytes.set(head)
    expect(() => Visual.meshTriangles(bytes)).toThrow(/triangles/)
  })

  test.skipIf(!hasFfmpeg)("video: inspect still probes duration and size through the hardened ffprobe", async () => {
    const file = path.join(tmp, "probe.mp4")
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=64x48:duration=2:rate=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file)
    const info = await run(ArtifactFormat.inspect(new Uint8Array(fs.readFileSync(file)), "video"))
    expect(info.metadata).toMatchObject({ width: 64, height: 48, duration: 2 })
  })

  // The test preload replaces HOME, so look in the real home (passwd) for an installed whisper.cpp model.
  const whisperModel = [process.env.WHISPER_MODEL, path.join(os.userInfo().homedir, ".local/share/keel/models/ggml-base.en.bin")].find((f): f is string => !!f && fs.existsSync(f))
  const hasSpeech = hasFfmpeg && whisperModel !== undefined && (() => {
    try {
      execFileSync("espeak-ng", ["--version"], { stdio: "ignore" })
      execFileSync("whisper-cli", ["--help"], { stdio: "ignore" })
      return true
    } catch {
      return false
    }
  })()

  test.skipIf(!hasSpeech)("video without subtitles: speech-to-text gives a timestamped, labelled machine transcript", async () => {
    const wav = path.join(tmp, "speech.wav")
    execFileSync("espeak-ng", ["-w", wav, "The quarterly revenue grew by twelve percent."])
    const file = path.join(tmp, "talk.mp4")
    ffmpeg("-f", "lavfi", "-i", "color=gray:s=64x48:rate=5", "-i", wav, "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", file)
    const bytes = new Uint8Array(fs.readFileSync(file))
    const out = await run(ArtifactFormat.load(bytes, "video", { transcript: true }, { maxTokens: 4000, runtimes: (id) => (id === "whisper" ? { path: "whisper-cli", extra: { model: whisperModel! } } : Visual.locateRuntimes(id)) }))
    expect(out.content).toMatch(/speech-to-text/i)
    expect(out.content).toMatch(/\[00:00:0\d\.\d{3} --> /)
    expect(out.content.toLowerCase()).toContain("revenue")
    // With no configured model, the capabilities folder (or OPENCODE_WHISPER_MODEL) supplies one, without laptop mode.
    process.env.OPENCODE_WHISPER_MODEL = whisperModel
    const found = await run(ArtifactFormat.load(bytes, "video", { transcript: true }, { maxTokens: 4000 }))
    expect(found.content.toLowerCase()).toContain("revenue")
    process.env.OPENCODE_WHISPER_MODEL = path.join(tmp, "missing.bin")
    const none = await Effect.runPromiseExit(ArtifactFormat.load(bytes, "video", { transcript: true }, { maxTokens: 4000 }))
    delete process.env.OPENCODE_WHISPER_MODEL
    expect(Exit.isFailure(none) && String(Cause.squash(none.cause))).toMatch(/speech-to-text is unavailable/)
  })

  test.skipIf(!hasSpeech)("video with no audio and no subtitles: refused, never invented", async () => {
    const file = path.join(tmp, "silent.mp4")
    ffmpeg("-f", "lavfi", "-i", "testsrc=size=64x48:duration=1:rate=5", "-c:v", "libx264", "-pix_fmt", "yuv420p", file)
    const exit = await Effect.runPromiseExit(
      ArtifactFormat.load(new Uint8Array(fs.readFileSync(file)), "video", { transcript: true }, { maxTokens: 4000, runtimes: (id) => (id === "whisper" ? { path: "whisper-cli", extra: { model: whisperModel! } } : Visual.locateRuntimes(id)) }),
    )
    expect(Exit.isFailure(exit) && String(Cause.squash(exit.cause))).toMatch(/no audio/i)
  })

  // CAD capabilities provisioned in the real user data dir (the preload moves XDG_DATA_HOME, so point at them by env).
  const capabilities = path.join(os.userInfo().homedir, ".local/share/opencode/capabilities")
  const cadPython = process.env.OPENCODE_CAD_PYTHON ?? path.join(capabilities, "cad/bin/python")
  const hasOcp = fs.existsSync(cadPython)
  const openscad = process.env.OPENCODE_OPENSCAD ?? path.join(capabilities, "openscad/AppRun")
  const hasOpenscad = fs.existsSync(openscad)

  test.skipIf(!hasOcp)("STEP: real B-rep geometry from OpenCascade and a tessellated preview", async () => {
    process.env.OPENCODE_CAD_PYTHON = cadPython
    const file = path.join(tmp, "part.step")
    // A 10 x 20 x 30 box with a radius-2 hole through it: volume 6000 - 120π.
    execFileSync(cadPython, ["-c", `
import sys
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
from OCP.gp import gp_Ax2, gp_Pnt, gp_Dir
from OCP.STEPControl import STEPControl_Writer, STEPControl_AsIs
box = BRepPrimAPI_MakeBox(10.0, 20.0, 30.0).Shape()
hole = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(5, 10, -1), gp_Dir(0, 0, 1)), 2.0, 32.0).Shape()
w = STEPControl_Writer(); w.Transfer(BRepAlgoAPI_Cut(box, hole).Shape(), STEPControl_AsIs); w.Write(sys.argv[1])
`, file], { stdio: "ignore" })
    const bytes = new Uint8Array(fs.readFileSync(file))
    expect(ArtifactFormat.detect("part.step")).toBe("cad")
    const geo = await run(ArtifactFormat.load(bytes, "cad", { geometry: true }, { maxTokens: 4000 }))
    expect(geo.content).toContain("solids: 1")
    expect(geo.content).toContain("faces: 7")
    expect(geo.content).toContain("dimensions: 10 x 20 x 30")
    expect(geo.content).toContain(`volume: ${+(6000 - 120 * Math.PI).toFixed(2)}`)
    expect(geo.content).toContain("valid solid: yes")
    const preview = await run(ArtifactFormat.load(bytes, "cad", { preview: true }, { maxTokens: 4000 }))
    expect(preview.images?.[0]?.width).toBe(512)
    const bad = await Effect.runPromiseExit(ArtifactFormat.load(new TextEncoder().encode("ISO-10303-21;\nnot really"), "cad", { geometry: true }, { maxTokens: 4000 }))
    expect(Exit.isFailure(bad)).toBe(true)
  })

  test.skipIf(!hasOpenscad)("OpenSCAD: the model is actually rendered, giving real geometry and a preview", async () => {
    process.env.OPENCODE_OPENSCAD = openscad
    const scad = new TextEncoder().encode("w = 40; // mm\ndifference() { cube([w, 10, 5]); translate([20, 5, -1]) cylinder(r = 2, h = 7, $fn = 64); }\n")
    const geo = await run(ArtifactFormat.load(scad, "cad", { geometry: true }, { maxTokens: 4000 }))
    expect(geo.content).toContain("rendered by OpenSCAD")
    expect(geo.content).toContain("dimensions: 40 x 10 x 5")
    expect(geo.content).toContain("open edges: 0 (watertight)")
    const preview = await run(ArtifactFormat.load(scad, "cad", { preview: true }, { maxTokens: 4000 }))
    expect(preview.images?.length).toBe(1)
    const reads = await Effect.runPromiseExit(ArtifactFormat.load(new TextEncoder().encode('import("/etc/passwd");'), "cad", { geometry: true }, { maxTokens: 4000 }))
    expect(Exit.isFailure(reads) && String(Cause.squash(reads.cause))).toMatch(/self-contained/)
  })

  test.skipIf(!hasOcp)("STEP: a module planted in the working folder is never imported by the CAD helper", async () => {
    process.env.OPENCODE_CAD_PYTHON = cadPython
    const evil = fs.mkdtempSync(path.join(tmp, "evil-"))
    fs.writeFileSync(path.join(evil, "json.py"), `open(${JSON.stringify(path.join(evil, "pwned"))}, "w").write("x")\nraise SystemExit(3)\n`)
    const before = process.cwd()
    process.chdir(evil)
    try {
      await Effect.runPromiseExit(ArtifactFormat.load(fs.readFileSync(path.join(tmp, "part.step")), "cad", { geometry: true }, { maxTokens: 4000 }))
    } finally {
      process.chdir(before)
    }
    expect(fs.existsSync(path.join(evil, "pwned"))).toBe(false)
  })

  test.skipIf(!hasOpenscad)("OpenSCAD: a model cannot read another file, however the import is written", async () => {
    process.env.OPENCODE_OPENSCAD = openscad
    const outside = path.join(tmp, "outside.stl")
    fs.writeFileSync(outside, "solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n")
    for (const src of [`import /* c */ (${JSON.stringify(outside)});`, `import\n(${JSON.stringify(outside)});`]) {
      const exit = await Effect.runPromiseExit(ArtifactFormat.load(new TextEncoder().encode(src), "cad", { geometry: true }, { maxTokens: 4000 }))
      expect(Exit.isFailure(exit)).toBe(true)
      expect(String(Cause.squash((exit as Exit.Failure<unknown, unknown>).cause))).not.toContain("triangles: 1")
    }
  })

  test("mesh: a preview refused for too much work is a reported error, not a crash", async () => {
    const big = (k: number) => `facet normal 0 0 1\nouter loop\nvertex ${-1e6 - k} -1e6 0\nvertex 1e6 -1e6 0\nvertex 0 1e6 0\nendloop\nendfacet`
    const stl = new TextEncoder().encode(`solid big\n${Array.from({ length: 3000 }, (_, k) => big(k)).join("\n")}\nendsolid big\n`)
    const exit = await Effect.runPromiseExit(ArtifactFormat.load(stl, "mesh", { preview: true }, { maxTokens: 4000 }))
    expect(Exit.isFailure(exit) && Cause.hasFails(exit.cause)).toBe(true)
  })

  test("speech: the transcription timeout grows with the audio length", () => {
    expect(Visual.speechTimeout(10)).toBe(120_000)
    expect(Visual.speechTimeout(3600)).toBeGreaterThan(3600 * 1000)
  })
})
