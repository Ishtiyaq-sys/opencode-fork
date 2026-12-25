import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import zlib from "node:zlib"
import { Effect, Result } from "effect"
import { PhotonNormalize } from "../image/photon-normalize.js"
import { CapabilityRuntime } from "../orchestration/capability-runtime.js"

/**
 * `2.0C` visual and CAD retrieval: real image data (whole images, cropped regions, video frames, mesh previews) and
 * real geometry. Images go to the model as image parts; heavy work runs on demand (photon in-process, ffmpeg only for
 * video), and a missing binary is reported, never faked.
 */

export interface Image {
  readonly mime: string
  readonly data: Uint8Array
  readonly label: string
  readonly width: number
  readonly height: number
}

/** Longest side sent to a model; larger images are downscaled, never cropped. */
const MAX_SIDE = 1568
/** Vision models bill roughly one token per 750 pixels. */
export const imageTokens = (width: number, height: number) => Math.ceil((width * height) / 750)

export class VisualError extends Error {}

/**
 * How retrieval finds external runtimes. The tool layer passes one built from the capability registry, so a runtime
 * that is turned off or missing is refused with the registry's reason; direct callers get the plain locator.
 */
export type Runtimes = (id: string) => CapabilityRuntime.Located | { readonly unavailable: string }
export const locateRuntimes: Runtimes = (id) =>
  CapabilityRuntime.locate(id) ?? {
    unavailable: `${CapabilityRuntime.CATALOG.find((c) => c.id === id)?.title ?? id} is not installed${CapabilityRuntime.CATALOG.find((c) => c.id === id)?.provision ? "; call capability_provision for it now, then try again (that tool asks the person itself when their settings need it)" : ""}`,
  }
const need = (runtimes: Runtimes, id: string): Effect.Effect<CapabilityRuntime.Located, VisualError> => {
  const r = runtimes(id)
  return "unavailable" in r ? Effect.fail(new VisualError(r.unavailable)) : Effect.succeed(r)
}

const photon = () => Effect.tryPromise({ try: () => PhotonNormalize.load(), catch: () => new VisualError("photon image support is unavailable") })

function fit(lib: PhotonNormalize.Photon, img: InstanceType<PhotonNormalize.Photon["PhotonImage"]>) {
  const w = img.get_width()
  const h = img.get_height()
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h))
  return scale === 1 ? img : lib.resize(img, Math.round(w * scale), Math.round(h * scale), lib.SamplingFilter.Lanczos3)
}

/** The whole image, or the pixel region `x,y,w,h`, as PNG. */
export const image = (bytes: Uint8Array, region: string | undefined) =>
  Effect.gen(function* () {
    const lib = yield* photon()
    const source = yield* Effect.try({ try: () => lib.PhotonImage.new_from_byteslice(bytes), catch: () => new VisualError("The image could not be decoded") })
    const W = source.get_width()
    const H = source.get_height()
    let img = source
    let label = `image ${W}x${H}`
    if (region !== undefined) {
      const parts = region.split(",").map((p) => Number(p.trim()))
      const [x, y, w, h] = parts
      const bad =
        parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0) || !w || !h
          ? `Region "${region}" must be "x,y,width,height" in whole pixels`
          : x! + w > W || y! + h > H
            ? `Region "${region}" is outside the ${W}x${H} image`
            : undefined
      if (bad) {
        source.free()
        return yield* Effect.fail(new VisualError(bad))
      }
      img = lib.crop(source, x!, y!, x! + w, y! + h)
      label = `region ${region} of ${W}x${H} image`
    }
    const out = fit(lib, img)
    const result = { mime: "image/png", data: out.get_bytes(), label, width: out.get_width(), height: out.get_height() } satisfies Image
    // photon images live in wasm memory, which the garbage collector never reclaims.
    for (const i of new Set([source, img, out])) i.free()
    return result
  })

/** Input options for every ffmpeg/ffprobe run: local file only, known containers only, so a playlist can never fetch. */
export const SAFE_INPUT = ["-protocol_whitelist", "file", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi"]
const TIMEOUT_MS = 120_000

const exec = (cmd: string, args: string[], what = "video retrieval", options: { timeout?: number; cwd?: string; name?: string } = {}) =>
  Effect.callback<Buffer, VisualError>((resume) => {
    const timeout = options.timeout ?? TIMEOUT_MS
    const child = execFile(cmd, args, { maxBuffer: 256 * 1024 * 1024, encoding: "buffer", timeout, cwd: options.cwd }, (error, stdout, stderr) => {
      if (!error) return resume(Effect.succeed(stdout))
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT"
      const name = options.name ?? cmd
      const killed = (error as { killed?: boolean }).killed
      resume(
        Effect.fail(
          new VisualError(
            missing ? `${name} is not installed; ${what} is unavailable` : killed ? `${name} took longer than ${Math.round(timeout / 1000)}s` : `${name} failed: ${stderr.toString().trim() || error.message}`,
          ),
        ),
      )
    })
    return Effect.sync(() => child.kill())
  })

/** ffmpeg needs a seekable file; the verified bytes go to a private temp file that is always removed. */
const withFile = <A>(bytes: Uint8Array, use: (file: string) => Effect.Effect<A, VisualError>, name = "input") =>
  Effect.acquireUseRelease(
    Effect.tryPromise({
      try: async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "artifact-visual-"))
        // Cleanup is only registered once acquire succeeds, so a failed write removes its own folder.
        await fs.writeFile(path.join(dir, name), bytes, { mode: 0o600 }).catch(async (e) => {
          await fs.rm(dir, { recursive: true, force: true })
          throw e
        })
        return dir
      },
      catch: (e) => new VisualError(`Could not stage the file for decoding: ${(e as Error).message}`),
    }),
    (dir) => use(path.join(dir, name)),
    (dir) => Effect.promise(() => fs.rm(dir, { recursive: true, force: true })),
  )

const MAX_FRAMES = 64

/** Timestamps from "12.5", "1,5,9" or an evenly spaced range "10-20" (`count` frames, default 4). */
export function timestamps(spec: string, count: number | undefined, duration: number): number[] {
  const range = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/.exec(spec)
  const times = range
    ? (() => {
        const [from, to] = [Number(range[1]), Math.min(Number(range[2]), duration)]
        const n = Math.max(1, Math.min(count ?? 4, MAX_FRAMES))
        return n === 1 ? [from] : Array.from({ length: n }, (_, i) => +(from + ((to - from) * i) / (n - 1)).toFixed(3))
      })()
    : spec.split(",").map((t) => Number(t.trim()))
  if (times.length > MAX_FRAMES) throw new VisualError(`Times "${spec.slice(0, 40)}…" lists ${times.length} frames; at most ${MAX_FRAMES} per load`)
  if (times.length === 0 || times.some((t) => !Number.isFinite(t) || t < 0 || t > duration))
    throw new VisualError(`Times "${spec}" must be seconds within the ${duration}s video`)
  return times
}

/** ffmpeg scales huge frames down itself, so photon never decodes a 16k-pixel PNG. */
const SCALE = `scale=w='min(iw,${MAX_SIDE})':h='min(ih,${MAX_SIDE})':force_original_aspect_ratio=decrease`

/** `-sseof -1` decodes the whole last second as a PNG stream; keep only its final image. */
function lastPng(buf: Buffer): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const at = buf.lastIndexOf(sig)
  return at <= 0 ? buf : buf.subarray(at)
}

/** Frames at the requested times; as many as fit the token budget, starting at `cursor` (a frame index). */
export const frames = (bytes: Uint8Array, spec: string, count: number | undefined, cursor: string | undefined, maxTokens: number, runtimes: Runtimes = locateRuntimes) =>
  withFile(bytes, (file) =>
    Effect.gen(function* () {
      yield* need(runtimes, "ffmpeg")
      const probe = (yield* exec("ffprobe", ["-v", "error", ...SAFE_INPUT, "-show_entries", "format=duration", "-of", "csv=p=0", file])).toString()
      const duration = Number(probe.trim())
      if (!Number.isFinite(duration)) return yield* Effect.fail(new VisualError("ffprobe reported no duration"))
      const times = yield* Effect.try({ try: () => timestamps(spec, count, duration), catch: (e) => e as VisualError })
      const start = cursor === undefined ? 0 : Number(cursor)
      if (!Number.isInteger(start) || start < 0 || start >= times.length)
        return yield* Effect.fail(new VisualError(`Cursor "${cursor}" is not a frame index of this load`))
      const lib = yield* photon()
      const images: Image[] = []
      let tokens = 0
      let i = start
      for (; i < times.length; i++) {
        const t = times[i]!
        const grab = (seek: string[], limit: string[]) =>
          exec("ffmpeg", ["-v", "error", ...seek, ...SAFE_INPUT, "-i", file, ...limit, "-vf", SCALE, "-f", "image2pipe", "-c:v", "png", "-"])
        let png = yield* grab(["-ss", String(t)], ["-frames:v", "1"])
        let label = `frame at ${t}s`
        // A time at (or rounding to) the very end has no frame after it; the clip's last frame is the honest answer.
        if (png.length === 0 && t >= duration - 1) {
          png = yield* grab(["-sseof", "-1"], []).pipe(Effect.map((all) => lastPng(all)))
          label = `last frame (requested ${t}s, clip ends at ${duration}s)`
        }
        if (png.length === 0) return yield* Effect.fail(new VisualError(`No frame decoded at ${t}s`))
        const decoded = yield* Effect.try({ try: () => lib.PhotonImage.new_from_byteslice(new Uint8Array(png)), catch: () => new VisualError(`The frame at ${t}s could not be decoded`) })
        const out = fit(lib, decoded)
        const cost = imageTokens(out.get_width(), out.get_height())
        const image = { mime: "image/png", data: out.get_bytes(), label, width: out.get_width(), height: out.get_height() }
        for (const i of new Set([decoded, out])) i.free()
        // The first frame of a page always comes, so a small budget still moves forward.
        if (images.length > 0 && tokens + cost > maxTokens) break
        images.push(image)
        tokens += cost
      }
      return { images, tokens, total: times.length, ...(i < times.length ? { nextCursor: String(i) } : {}) }
    }),
  )

const NO_SUBTITLES = /matches no streams|Stream map/i

/**
 * The first subtitle stream as SRT text; failing that, a whisper.cpp transcript of the audio when a model is configured.
 * Machine speech-to-text is labelled as such and keeps its timestamps, so the model can cite and doubt it.
 */
export const transcript = (bytes: Uint8Array, runtimes: Runtimes = locateRuntimes) =>
  withFile(bytes, (file) =>
    need(runtimes, "ffmpeg").pipe(
      Effect.flatMap(() => exec("ffmpeg", ["-v", "error", ...SAFE_INPUT, "-i", file, "-map", "0:s:0", "-f", "srt", "-"])),
      Effect.map((out) => out.toString()),
      Effect.catchIf((e) => NO_SUBTITLES.test(e.message), () => speech(file, runtimes)),
    ),
  )

/** CPU whisper.cpp runs near real time on long audio; allow three times the audio length plus start-up. */
export const speechTimeout = (seconds: number) => Math.max(TIMEOUT_MS, Math.ceil(seconds * 3_000 + 60_000))

const speech = (file: string, runtimes: Runtimes) =>
  Effect.gen(function* () {
    const whisper = runtimes("whisper")
    if ("unavailable" in whisper)
      return yield* Effect.fail(new VisualError(`This video has no subtitle stream, and speech-to-text is unavailable: ${whisper.unavailable}`))
    const model = whisper.extra!.model!
    const wav = path.join(path.dirname(file), "audio.wav")
    yield* exec("ffmpeg", ["-v", "error", ...SAFE_INPUT, "-i", file, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-y", wav]).pipe(
      Effect.mapError((e) => (NO_SUBTITLES.test(e.message) ? new VisualError("This video has no subtitle stream and no audio track; there is nothing to transcribe") : e)),
    )
    const seconds = (yield* Effect.promise(() => fs.stat(wav))).size / 32_000 // 16 kHz mono 16-bit
    const out = (yield* exec(whisper.path, ["-m", model, "-f", wav, "-np", "-l", "auto"], "speech-to-text", { timeout: speechTimeout(seconds) }).pipe(
      Effect.mapError((e) => new VisualError(e.message.replace("video retrieval", "speech-to-text"))),
    )).toString()
    const lines = out.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^\[[0-9:.]+\s*-->/.test(l))
    const spoken = lines.filter((l) => !/\]\s*[[(].*[\])]$/.test(l))
    if (spoken.length === 0) return yield* Effect.fail(new VisualError("Speech-to-text found no speech in the audio track"))
    return [
      `[Machine transcript: speech-to-text by whisper.cpp (${path.basename(model)}); words may be misheard. Bracketed markers are non-speech.]`,
      ...lines,
    ].join("\n")
  })


// ---------- CAD: STEP (OpenCascade) and OpenSCAD rendering, both on-demand external capabilities ----------

/** Reads a STEP file with OpenCascade (OCP): topology, bounds, mass properties, validity; optionally a binary STL. */
const STEP_SCRIPT = String.raw`import sys, json
from OCP.STEPControl import STEPControl_Reader
from OCP.IFSelect import IFSelect_RetDone
from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib
from OCP.GProp import GProp_GProps
from OCP.BRepGProp import BRepGProp
from OCP.TopExp import TopExp_Explorer
from OCP.TopTools import TopTools_ShapeMapHasher
HASH = TopTools_ShapeMapHasher()
from OCP.TopAbs import TopAbs_FORWARD, TopAbs_SOLID, TopAbs_SHELL, TopAbs_FACE, TopAbs_EDGE, TopAbs_VERTEX
from OCP.BRepCheck import BRepCheck_Analyzer

def count(shape, kind):
    # The explorer visits a shared sub-shape once per parent; IsSame (same TShape and location) counts it once.
    e, buckets, n = TopExp_Explorer(shape, kind), {}, 0
    while e.More():
        s = e.Current()
        bucket = buckets.setdefault(HASH(s), [])
        if not any(s.IsSame(o) for o in bucket):
            bucket.append(s)
            n += 1
        e.Next()
    return n

path, stl = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else None)
reader = STEPControl_Reader()
if reader.ReadFile(path) != IFSelect_RetDone:
    print(json.dumps({"error": "The file is not a readable STEP model"}))
    sys.exit(0)
reader.TransferRoots()
shape = reader.OneShape()
if shape.IsNull():
    print(json.dumps({"error": "The STEP file holds no shape"}))
    sys.exit(0)
box = Bnd_Box()
BRepBndLib.Add_s(shape, box, False)
if box.IsVoid():
    print(json.dumps({"error": "The STEP file holds no geometry with a size"}))
    sys.exit(0)
lo, hi = box.CornerMin(), box.CornerMax()
x0, y0, z0, x1, y1, z1 = lo.X(), lo.Y(), lo.Z(), hi.X(), hi.Y(), hi.Z()
vol, area = GProp_GProps(), GProp_GProps()
BRepGProp.VolumeProperties_s(shape, vol)
BRepGProp.SurfaceProperties_s(shape, area)
c = vol.CentreOfMass()
out = {
    "solids": count(shape, TopAbs_SOLID), "shells": count(shape, TopAbs_SHELL), "faces": count(shape, TopAbs_FACE),
    "edges": count(shape, TopAbs_EDGE), "vertices": count(shape, TopAbs_VERTEX),
    "min": [x0, y0, z0], "max": [x1, y1, z1], "volume": vol.Mass(), "area": area.Mass(),
    "centre": [c.X(), c.Y(), c.Z()], "valid": BRepCheck_Analyzer(shape).IsValid(),
}
if stl:
    from OCP.BRepMesh import BRepMesh_IncrementalMesh
    from OCP.StlAPI import StlAPI_Writer
    diag = ((x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2) ** 0.5
    BRepMesh_IncrementalMesh(shape, max(diag * 0.002, 1e-6), False, 0.3, True)
    w = StlAPI_Writer()
    w.ASCIIMode = False
    out["stl"] = bool(w.Write(shape, stl))
# A shape with no solids has no centre of mass (NaN); JSON has no NaN, so report it as missing.
nan = lambda v: isinstance(v, float) and v != v
print(json.dumps({k: (None if nan(v) or (isinstance(v, list) and any(map(nan, v))) else v) for k, v in out.items()}))
`

export type CadKind = "step" | "scad" | "dxf"
export const cadKind = (bytes: Uint8Array): CadKind => {
  const head = new TextDecoder().decode(bytes.subarray(0, 256))
  return /^\s*ISO-10303-21/.test(head) ? "step" : /^\s*0\s*\r?\n\s*SECTION/.test(head) ? "dxf" : "scad"
}

/** meshPreview/meshGeometry throw VisualError; inside Effect that must be a failure, never a defect. */
export const attempt = <A>(f: () => A) => Effect.try({ try: f, catch: (e) => (e instanceof VisualError ? e : new VisualError(String(e))) })

const readStl = (file: string) =>
  Effect.tryPromise({ try: () => fs.readFile(file), catch: () => new VisualError("The CAD tool produced no mesh") }).pipe(
    Effect.flatMap((b) => Effect.try({ try: () => meshTriangles(new Uint8Array(b)), catch: (e) => (e instanceof VisualError ? e : new VisualError(String(e))) })),
  )

const fmt = (v: ReadonlyArray<number>) => `(${v.map(round).join(", ")})`

/** STEP geometry facts, or (preview) a rendered image of its tessellation. */
export const step = (bytes: Uint8Array, preview: boolean, runtimes: Runtimes = locateRuntimes) =>
  withFile(
    bytes,
    (file) =>
      Effect.gen(function* () {
        const python = (yield* need(runtimes, "opencascade")).path
        const stl = path.join(path.dirname(file), "mesh.stl")
        const out = (yield* exec(python, ["-I", "-c", STEP_SCRIPT, file, ...(preview ? [stl] : [])], "STEP geometry (OpenCascade)", { cwd: path.dirname(file) })).toString()
        const r = yield* Effect.try({ try: () => JSON.parse(out.trim().split("\n").at(-1)!), catch: () => new VisualError("OpenCascade returned no geometry") })
        if (r.error) return yield* Effect.fail(new VisualError(r.error))
        if (preview) {
          const tris = yield* readStl(stl)
          return { preview: yield* attempt(() => meshPreview(tris)) }
        }
        const dims = [0, 1, 2].map((k) => round(r.max[k] - r.min[k]))
        return {
          facts: [
            "source: STEP B-rep read by OpenCascade; lengths in millimetres",
            `solids: ${r.solids}`,
            `shells: ${r.shells}`,
            `faces: ${r.faces}`,
            `edges: ${r.edges}`,
            `vertices: ${r.vertices}`,
            `bounding box: min ${fmt(r.min)} max ${fmt(r.max)}`,
            `dimensions: ${dims.join(" x ")}`,
            `surface area: ${+r.area.toFixed(2)}`,
            `volume: ${+r.volume.toFixed(2)}`,
            `centre of mass: ${r.centre ? fmt(r.centre) : "none (no solid volume)"}`,
            `valid solid: ${r.valid ? "yes" : "no (the B-rep fails OpenCascade's checks)"}`,
          ],
        }
      }),
    "model.step",
  )

/**
 * OpenSCAD reads any file a model names (include, use, import, surface), and no pattern check can catch every spelling.
 * So it runs confined by bubblewrap to its own install and the temp folder when bwrap exists, and a render whose
 * dependency list names any file but the model is refused either way, before anything from it reaches the model.
 */
const sandboxed = (binary: string, args: string[], dir: string): [string, string[]] => {
  if (!existsSync("/usr/bin/bwrap")) return [binary, args]
  const install = path.dirname(binary) === "/usr/bin" ? [] : ["--ro-bind", path.dirname(binary), path.dirname(binary)]
  return [
    "/usr/bin/bwrap",
    ["--ro-bind", "/usr", "/usr", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/bin", "/bin",
      "--ro-bind-try", "/etc/fonts", "/etc/fonts", ...install, "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp",
      "--bind", dir, dir, "--unshare-all", "--die-with-parent", "--chdir", dir, binary, ...args],
  ]
}

/** Renders a self-contained OpenSCAD model to binary STL bytes with OpenSCAD itself, confined as above. */
export const scadStl = (bytes: Uint8Array, runtimes: Runtimes = locateRuntimes) =>
  withFile(
    bytes,
    (file) =>
      Effect.gen(function* () {
        const openscad = (yield* need(runtimes, "openscad")).path
        const dir = path.dirname(file)
        const stl = path.join(dir, "mesh.stl")
        const deps = path.join(dir, "deps")
        const [cmd, args] = sandboxed(openscad, ["--export-format", "binstl", "-d", deps, "-o", stl, file], dir)
        const ran = yield* Effect.result(exec(cmd, args, "OpenSCAD rendering", { cwd: dir, name: "openscad" }))
        // Make-style list: "mesh.stl: \\\n\t<file> \\\n\t<file>"; the first token is the target.
        const listed = (yield* Effect.promise(() => fs.readFile(deps, "utf8").catch(() => ""))).replace(/\\\r?\n/g, " ").trim().split(/\s+/).slice(1)
        if (listed.some((f) => f !== file))
          return yield* Effect.fail(new VisualError("Only self-contained OpenSCAD models are rendered: this one includes or imports other files"))
        if (Result.isFailure(ran)) return yield* Effect.fail(ran.failure)
        return new Uint8Array(yield* Effect.tryPromise({ try: () => fs.readFile(stl), catch: () => new VisualError("The CAD tool produced no mesh") }))
      }),
    "model.scad",
  )

/** Renders an OpenSCAD model to a mesh with OpenSCAD itself, then measures or previews that mesh. */
export const scad = (bytes: Uint8Array, preview: boolean, runtimes: Runtimes = locateRuntimes) =>
  scadStl(bytes, runtimes).pipe(
    Effect.flatMap((stl) => attempt(() => meshTriangles(stl))),
    Effect.flatMap((tris) =>
      preview
        ? attempt(() => meshPreview(tris)).pipe(Effect.map((image) => ({ preview: image }) as { preview?: Image; facts?: string[] }))
        : attempt(() => meshGeometry(tris)).pipe(Effect.map((facts) => ({ facts: ["source: rendered by OpenSCAD", ...facts] }) as { preview?: Image; facts?: string[] })),
    ),
  )

// ---------- CAD ----------

/** Top-level `name = value;` assignments of an OpenSCAD file, with trailing comments (module bodies skipped). */
export function scadParameters(text: string): string[] {
  const out: string[] = []
  let depth = 0
  for (const line of text.split(/\r?\n/)) {
    const m = depth === 0 ? /^\s*([A-Za-z_$]\w*)\s*=\s*([^;]+);\s*(?:\/\/\s*(.*))?$/.exec(line) : null
    if (m) out.push(`${m[1]} = ${m[2]!.trim()}${m[3] ? ` // ${m[3].trim()}` : ""}`)
    for (const ch of line.replace(/\/\/.*$/, "")) depth += ch === "{" ? 1 : ch === "}" ? -1 : 0
  }
  return out
}

type Vec = readonly [number, number, number]

// shortcut: per-vertex JS arrays cost ~1 KB per triangle, so cap the mesh; move to typed arrays if real parts exceed this.
const MAX_TRIANGLES = 1_000_000
const tooMany = (n: number) => {
  if (n > MAX_TRIANGLES) throw new VisualError(`The mesh has more than ${MAX_TRIANGLES} triangles; at most ${MAX_TRIANGLES} can be inspected`)
}

/** Triangles of an ASCII or binary STL, or an OBJ (faces fanned into triangles). */
export function meshTriangles(bytes: Uint8Array): Vec[][] {
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 512)))
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (b.length >= 84 && !/^\s*solid[\s\S]*facet/.test(head)) {
    const n = b.readUInt32LE(80)
    if (84 + n * 50 === b.length) {
      if (n > MAX_TRIANGLES) throw new VisualError(`The mesh has ${n} triangles; at most ${MAX_TRIANGLES} can be inspected`)
      return Array.from({ length: n }, (_, i) => {
        const o = 84 + i * 50 + 12
        return [0, 1, 2].map((k) => [b.readFloatLE(o + k * 12), b.readFloatLE(o + k * 12 + 4), b.readFloatLE(o + k * 12 + 8)] as Vec)
      })
    }
  }
  const text = new TextDecoder().decode(bytes)
  if (/^\s*solid/.test(text)) {
    let count = 0
    for (let at = text.indexOf("vertex"); at !== -1; at = text.indexOf("vertex", at + 6)) count++
    tooMany(count / 3)
    const verts = [...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])] as Vec)
    if (verts.length % 3 !== 0 || verts.some((v) => v.some((n) => !Number.isFinite(n)))) throw new VisualError("Malformed ASCII STL")
    return Array.from({ length: verts.length / 3 }, (_, i) => verts.slice(i * 3, i * 3 + 3))
  }
  const vs: Vec[] = []
  const tris: Vec[][] = []
  for (const line of text.split(/\r?\n/)) {
    const p = line.trim().split(/\s+/)
    if (p[0] === "v") vs.push([Number(p[1]), Number(p[2]), Number(p[3])])
    if (p[0] === "f") {
      const idx = p.slice(1).map((t) => Number(t.split("/")[0]))
      const at = (k: number) => vs[k < 0 ? vs.length + k : k - 1]
      for (let k = 1; k + 1 < idx.length; k++) {
        const tri = [at(idx[0]!), at(idx[k]!), at(idx[k + 1]!)]
        if (tri.some((v) => v === undefined)) throw new VisualError("OBJ face points at a missing vertex")
        tris.push(tri as Vec[])
        tooMany(tris.length)
      }
    }
  }
  if (tris.length === 0) throw new VisualError("No mesh triangles found (STL or OBJ expected)")
  return tris
}

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const round = (n: number) => +n.toFixed(4)

export function meshGeometry(tris: ReadonlyArray<ReadonlyArray<Vec>>): string[] {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  let area = 0
  let volume = 0
  const edges = new Map<string, number>()
  const key = (v: Vec) => v.map((n) => n.toFixed(6)).join(",")
  for (const [a, b, c] of tris as Vec[][]) {
    for (const v of [a!, b!, c!]) for (let k = 0; k < 3; k++) (min[k] = Math.min(min[k]!, v[k]!)), (max[k] = Math.max(max[k]!, v[k]!))
    const n = cross(sub(b!, a!), sub(c!, a!))
    area += Math.hypot(...n) / 2
    volume += (a![0] * (b![1] * c![2] - b![2] * c![1]) - a![1] * (b![0] * c![2] - b![2] * c![0]) + a![2] * (b![0] * c![1] - b![1] * c![0])) / 6
    for (const [p, q] of [[a!, b!], [b!, c!], [c!, a!]]) {
      const e = [key(p!), key(q!)].sort().join("|")
      edges.set(e, (edges.get(e) ?? 0) + 1)
    }
  }
  const open = [...edges.values()].filter((n) => n === 1).length
  const dims = max.map((m, k) => round(m - min[k]!))
  return [
    `triangles: ${tris.length}`,
    `bounding box: min (${min.map(round).join(", ")}) max (${max.map(round).join(", ")})`,
    `dimensions: ${dims.join(" x ")}`,
    `surface area: ${round(area)}`,
    `volume: ${round(Math.abs(volume))}${open > 0 ? " (approximate: the mesh is open)" : ""}`,
    `open edges: ${open}${open === 0 ? " (watertight)" : ""}`,
  ]
}

/** About a second of rasterizing: 200 full-canvas triangles at 512 px. */
const MAX_RASTER_WORK = 50_000_000

/** An isometric, flat-shaded PNG preview of a mesh, rendered in-process. */
export function meshPreview(tris: ReadonlyArray<ReadonlyArray<Vec>>, size = 512): Image {
  const project = (v: Vec): Vec => [(v[0] - v[1]) * 0.866, (v[0] + v[1]) * 0.5 - v[2], v[0] + v[1] + v[2]]
  const pts = tris.map((t) => t.map(project))
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]
  for (const t of pts) for (const p of t) (x0 = Math.min(x0, p[0])), (x1 = Math.max(x1, p[0])), (y0 = Math.min(y0, p[1])), (y1 = Math.max(y1, p[1]))
  const scale = (size * 0.9) / Math.max(x1 - x0, y1 - y0, 1e-9)
  const ox = (size - (x1 - x0) * scale) / 2
  const oy = (size - (y1 - y0) * scale) / 2
  // Rasterizing is synchronous, so bound the pixels it may visit (each triangle's clipped box) before starting.
  let work = 0
  for (const t of pts) {
    const px = t.map((p) => ox + (p[0] - x0) * scale)
    const py = t.map((p) => oy + (p[1] - y0) * scale)
    work += (Math.min(size, Math.max(...px)) - Math.max(0, Math.min(...px)) + 1) * (Math.min(size, Math.max(...py)) - Math.max(0, Math.min(...py)) + 1)
    if (work > MAX_RASTER_WORK) throw new VisualError("The preview would take too much rendering work; inspect its geometry instead")
  }
  const rgb = Buffer.alloc(size * size * 3, 255)
  const depth = new Float64Array(size * size).fill(-Infinity)
  const light: Vec = [0.4, 0.3, 0.87]
  tris.forEach((t, ti) => {
    const n = cross(sub(t[1]!, t[0]!), sub(t[2]!, t[0]!))
    const len = Math.hypot(...n) || 1
    const shade = Math.round(60 + 170 * Math.abs((n[0] * light[0] + n[1] * light[1] + n[2] * light[2]) / len))
    const [a, b, c] = pts[ti]!.map((p): Vec => [ox + (p[0] - x0) * scale, oy + (p[1] - y0) * scale, p[2]])
    const area = (b![0] - a![0]) * (c![1] - a![1]) - (c![0] - a![0]) * (b![1] - a![1])
    if (area === 0) return
    for (let y = Math.max(0, Math.floor(Math.min(a![1], b![1], c![1]))); y <= Math.min(size - 1, Math.ceil(Math.max(a![1], b![1], c![1]))); y++)
      for (let x = Math.max(0, Math.floor(Math.min(a![0], b![0], c![0]))); x <= Math.min(size - 1, Math.ceil(Math.max(a![0], b![0], c![0]))); x++) {
        const w0 = ((b![0] - x) * (c![1] - y) - (c![0] - x) * (b![1] - y)) / area
        const w1 = ((c![0] - x) * (a![1] - y) - (a![0] - x) * (c![1] - y)) / area
        const w2 = 1 - w0 - w1
        if (w0 < 0 || w1 < 0 || w2 < 0) continue
        const z = w0 * a![2] + w1 * b![2] + w2 * c![2]
        if (z <= depth[y * size + x]!) continue
        depth[y * size + x] = z
        rgb.fill(shade, (y * size + x) * 3, (y * size + x) * 3 + 2)
        rgb[(y * size + x) * 3 + 2] = Math.min(255, shade + 25)
      }
  })
  return { mime: "image/png", data: png(size, size, rgb), label: `isometric preview of ${tris.length} triangles`, width: size, height: size }
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf: Buffer) {
  let c = 0xffffffff
  for (const byte of buf) c = CRC[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function png(width: number, height: number, rgb: Buffer): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 2, 0, 0, 0], 8)
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3)
  return new Uint8Array(
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]),
  )
}
