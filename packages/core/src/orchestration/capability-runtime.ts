export * as CapabilityRuntime from "./capability-runtime.js"

import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { accessSync, constants, existsSync, readdirSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import type { CapabilityRegistry } from "./capability-registry.js"

/**
 * External runtimes the harness can use on demand (`2.7`): their manifests, the one place that locates them, their health
 * probes, and the trusted recipes that install the ones the harness knows how to provision. Nothing here is imported by
 * core features at load time; the binaries run only when a capability is used.
 */

/** Where provisioned runtimes live: `<XDG data>/opencode/capabilities`. */
export const home = () => path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "opencode", "capabilities")

const runtime = (m: Omit<CapabilityRegistry.Manifest, "kind" | "tools" | "permissions" | "alternatives" | "dependencies"> & Partial<CapabilityRegistry.Manifest>): CapabilityRegistry.Manifest => ({
  kind: "runtime",
  tools: [],
  permissions: [],
  alternatives: [],
  dependencies: [],
  ...m,
})

export const CATALOG: ReadonlyArray<CapabilityRegistry.Manifest> = [
  runtime({ id: "ffmpeg", title: "FFmpeg", description: "Video frames, probing, audio and subtitle extraction.", operations: ["video.frames", "video.probe", "video.subtitles", "audio.extract", "video.render"], runtime: { binaries: ["ffmpeg", "ffprobe"] }, scopes: ["temp"], verify: "ffmpeg -version" }),
  runtime({ id: "poppler", title: "Poppler", description: "PDF page counts and text extraction.", operations: ["pdf.pages", "pdf.text"], runtime: { binaries: ["pdfinfo", "pdftotext"] }, scopes: ["temp"], verify: "pdftotext -v" }),
  runtime({ id: "whisper", title: "whisper.cpp speech-to-text", description: "Timestamped machine transcripts of audio.", operations: ["speech.transcribe"], dependencies: ["ffmpeg"], runtime: { binaries: ["whisper-cli"], files: ["whisper/ggml-*.bin"] }, scopes: ["temp"], verify: "whisper-cli --help, and a ggml model file", provision: "whisper-model" }),
  runtime({ id: "opencascade", title: "OpenCascade (OCP)", description: "STEP B-rep topology, mass properties, validity and tessellation.", operations: ["cad.step.geometry", "cad.step.preview"], runtime: { python: "OCP" }, scopes: ["temp"], verify: "python -I -c 'import OCP'", provision: "opencascade-uv" }),
  runtime({ id: "openscad", title: "OpenSCAD", description: "Renders OpenSCAD models to meshes and exports.", operations: ["cad.scad.render", "cad.scad.export"], runtime: { binaries: ["openscad"] }, scopes: ["temp"], verify: "openscad --version", provision: "openscad-appimage", alternatives: [] }),
  runtime({ id: "bubblewrap", title: "Bubblewrap", description: "Confines external renderers to their temp folder.", operations: ["sandbox.confine"], runtime: { binaries: ["bwrap"] }, scopes: ["temp"], verify: "bwrap --version" }),
  runtime({ id: "typst", title: "Typst", description: "Typeset PDF documents from markup.", operations: ["document.pdf"], runtime: { binaries: ["typst"] }, scopes: ["workspace"], verify: "typst --version" }),
  runtime({ id: "pandoc", title: "Pandoc", description: "Word documents and slide decks from Markdown.", operations: ["document.docx", "presentation.pptx"], runtime: { binaries: ["pandoc"] }, scopes: ["temp"], verify: "pandoc --version" }),
  runtime({ id: "openpyxl", title: "openpyxl", description: "Multi-sheet .xlsx workbooks with formulas.", operations: ["spreadsheet.xlsx"], runtime: { python: "openpyxl" }, scopes: ["temp"], verify: "python -I -c 'import openpyxl'", provision: "openpyxl-uv" }),
  runtime({ id: "libreoffice", title: "LibreOffice", description: "Office conversion and spreadsheet recalculation.", operations: ["office.convert", "spreadsheet.recalculate"], runtime: { binaries: ["soffice"] }, scopes: ["workspace"], verify: "soffice --version" }),
]

const which = (name: string) => {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue
    const file = path.join(dir, name)
    try {
      accessSync(file, constants.X_OK)
      return file
    } catch {}
  }
  return undefined
}
const firstExisting = (...files: string[]) => files.find((f) => existsSync(f))

export interface Located {
  readonly path: string
  readonly extra?: Readonly<Record<string, string>>
}

const whisperModel = () => {
  if (process.env.OPENCODE_WHISPER_MODEL) return process.env.OPENCODE_WHISPER_MODEL
  const dir = path.join(home(), "whisper")
  const found = existsSync(dir) ? readdirSync(dir).filter((f) => /^ggml-.*\.bin$/.test(f)).sort()[0] : undefined
  return found ? path.join(dir, found) : undefined
}

export const whisperBinary = () => process.env.OPENCODE_WHISPER || which("whisper-cli") || which("whisper-cpp")

/** Where a runtime is on this machine: env override, then the capabilities folder, then PATH. */
export function locate(id: string): Located | undefined {
  switch (id) {
    case "opencascade": {
      const python = process.env.OPENCODE_CAD_PYTHON || firstExisting(path.join(home(), "cad", "bin", "python"))
      return python ? { path: python } : undefined
    }
    case "openpyxl": {
      const python = process.env.OPENCODE_OFFICE_PYTHON || firstExisting(path.join(home(), "office", "bin", "python"))
      return python ? { path: python } : undefined
    }
    case "openscad": {
      const bin = process.env.OPENCODE_OPENSCAD || firstExisting(path.join(home(), "openscad", "AppRun")) || which("openscad")
      return bin ? { path: bin } : undefined
    }
    case "whisper": {
      const bin = whisperBinary()
      const model = whisperModel()
      return bin && model && existsSync(model) ? { path: bin, extra: { model } } : undefined
    }
    case "libreoffice": {
      const bin = which("soffice") || which("libreoffice")
      return bin ? { path: bin } : undefined
    }
    default: {
      const m = CATALOG.find((c) => c.id === id)
      const bin = m?.runtime?.binaries?.[0]
      const found = bin ? which(bin) : undefined
      // Every listed binary must be present (ffmpeg needs ffprobe too).
      return found && m!.runtime!.binaries!.every((b) => which(b)) ? { path: found } : undefined
    }
  }
}

const PROBE: Record<string, (at: Located) => [string, string[]]> = {
  ffmpeg: (at) => [at.path, ["-version"]],
  poppler: () => [which("pdftotext")!, ["-v"]],
  whisper: (at) => [at.path, ["--help"]],
  opencascade: (at) => [at.path, ["-I", "-c", "import OCP, OCP.STEPControl; print('OCP', getattr(OCP, '__version__', 'ok'))"]],
  openscad: (at) => [at.path, ["--version"]],
  bubblewrap: (at) => [at.path, ["--version"]],
  typst: (at) => [at.path, ["--version"]],
  pandoc: (at) => [at.path, ["--version"]],
  openpyxl: (at) => [at.path, ["-I", "-c", "import openpyxl; print('openpyxl', openpyxl.__version__)"]],
  libreoffice: (at) => [at.path, ["--version"]],
}

const run = (cmd: string, args: string[], timeout: number) =>
  Effect.callback<{ ok: boolean; out: string }>((resume) => {
    const child = execFile(cmd, args, { timeout, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) =>
      resume(Effect.succeed({ ok: !error, out: `${stdout}\n${stderr}`.trim() })),
    )
    return Effect.sync(() => child.kill())
  })

/** Health from actually running the runtime's verification command (10 s limit). */
export const probe = (id: string): Effect.Effect<CapabilityRegistry.Health> =>
  Effect.gen(function* () {
    const at = locate(id)
    const m = CATALOG.find((c) => c.id === id)
    if (!m) return { status: "unknown", detail: `${id} is not a known runtime` }
    if (!at) return { status: "missing", detail: `${m.title} is not installed${m.provision ? ` (installable: ${m.id})` : ""}` }
    const [cmd, args] = PROBE[id]!(at)
    const r = yield* run(cmd, args, 10_000)
    const first = r.out.split("\n").find((l) => l.trim())?.trim()
    if (!r.ok) return { status: "failed", detail: `${m.verify} failed: ${first ?? "no output"}`, location: at.path }
    return { status: "ok", detail: "ready", location: at.path, ...(first && id !== "whisper" ? { version: first } : {}) }
  })

export class ProvisionError extends Error {}

/** Downloads to `dest` only if the bytes match the pinned sha256; nothing is written otherwise. */
export const download = (url: string, sha256: string, dest: string) =>
  Effect.tryPromise({
    try: async () => {
      const res = await fetch(url, { redirect: "follow" })
      if (!res.ok) throw new ProvisionError(`Download failed: ${url} answered ${res.status}`)
      const bytes = new Uint8Array(await res.arrayBuffer())
      const got = createHash("sha256").update(bytes).digest("hex")
      if (got !== sha256) throw new ProvisionError(`Checksum mismatch for ${url}: expected ${sha256}, got ${got}; nothing was installed`)
      await fs.mkdir(path.dirname(dest), { recursive: true })
      const part = `${dest}.part`
      await fs.writeFile(part, bytes, { mode: 0o644 })
      await fs.rename(part, dest)
      return dest
    },
    catch: (e) => (e instanceof ProvisionError ? e : new ProvisionError(String(e))),
  })

const step = (cmd: string, args: string[], cwd?: string) =>
  Effect.callback<string, ProvisionError>((resume) => {
    const child = execFile(cmd, args, { cwd, timeout: 15 * 60_000, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) =>
      resume(error ? Effect.fail(new ProvisionError(`${path.basename(cmd)} failed: ${(stderr || error.message).trim().slice(-500)}`)) : Effect.succeed(stdout)),
    )
    return Effect.sync(() => child.kill())
  })

export interface Recipe {
  readonly id: string
  readonly title: string
  /** What is fetched and how it is pinned, shown to the person before they approve. */
  readonly pinned: string
  /** Where the result lives, relative to the capabilities folder; swapped in only once the whole install succeeded. */
  readonly target: string
  /** The file inside `target` that callers use. */
  readonly entry?: string
  /** Builds the result in an empty staging folder and returns the path there that becomes `target`. */
  readonly run: (staging: string) => Effect.Effect<string, ProvisionError>
}

const attempt = <A>(f: () => Promise<A>) =>
  Effect.tryPromise({ try: f, catch: (e) => (e instanceof ProvisionError ? e : new ProvisionError(e instanceof Error ? e.message : String(e))) })

const linuxX64 = Effect.suspend(() =>
  process.platform === "linux" && process.arch === "x64" ? Effect.void : Effect.fail(new ProvisionError(`This recipe supports Linux x86_64 only, not ${process.platform} ${process.arch}`)),
)

// shortcut: dated snapshots are pruned upstream after about a year, so the stable 2021.01 release is the pinned fallback; bump the snapshot pin when it 404s.
const OPENSCAD_SOURCES = [
  { url: "https://files.openscad.org/snapshots/OpenSCAD-2026.12.14-x86_64.AppImage", sha: "71fc82d7cf4e259ceae9eb1106318b6433d325c673fe8d36c9d42d36a4eaf3b3" },
  { url: "https://files.openscad.org/OpenSCAD-2021.01-x86_64.AppImage", sha: "f758528f2cd213f773c7a105fb63bf3b45bf754b0f586fbb7c9cd653ffcd0882" },
] as const
const WHISPER_URL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin"
const WHISPER_SHA = "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002"
const OCP_VERSION = "8.0.1.1.0"
/** cadquery-ocp and every dependency, each pinned to the sha256 of its CPython 3.12 manylinux x86_64 (or pure) wheel on PyPI. */
export const OCP_LOCK = `
cadquery-ocp==8.0.1.1.0 --hash=sha256:2490e0faa6c3ec029defc8b37c9cbc4662f77b6ba02f230ce760c5b2d3f74cb7
cadquery-ocp-proxy==8.0.1.1.0 --hash=sha256:98c71bb60cfb651afe179b134ab88580fd75384fce0cc6d633f727002cd18abd
contourpy==1.4.0 --hash=sha256:875f42444c9cf48d56f724f2637e60d0f73b3b12c9041e1484580a233edf9591
cycler==0.12.1 --hash=sha256:85cef7cff222d8644161529808465972e51340599459b8ac3ccbac5a854e0d30
fonttools==4.69.1 --hash=sha256:b5d90b9fac1989a85661c3e4b2a9d482f98b62b7fdc817178f117a26e7329118 --hash=sha256:20e9dfac71694d9eeae48bb53c877bdf43b914794d69a769940728a1929cc835
kiwisolver==1.5.1 --hash=sha256:34633ecf50d16187ab8e5528b7a2530f2feb4e23f300db4672538b51cfc5cd38
matplotlib==3.11.2 --hash=sha256:df4f7784aca81a94f254c0a2767d592ee25f407e488f5fa7203e51093fb6ca27
numpy==2.5.5 --hash=sha256:704d819265e5d1064d932968e9ee85fff2103ccc78c05b878c06943ba27b8507
packaging==26.4 --hash=sha256:81383611a09c1bc0b08b76e0fd5829d7c6824c65b27a6aee339da133f4233ea2
pillow==13.0.0 --hash=sha256:42d63be3af4f9b951b199b0a9d23365d37ab14687e6d77b74940432c8515c4ca
pyparsing==3.3.4 --hash=sha256:908d480b884e4c8418067f47abf4c4a90ac920b2b4e9436d6ca18080337b2dac
python-dateutil==4.0.0 --hash=sha256:a5e246f79eb80475e691bf93862cead98decd8a498cf53ba0516fcdc0f50dc1c
tzdata==2026.6 --hash=sha256:0a10eec6e13ef16b627fabed9a5f2ba61a62b1c67f327305f4e7e412a70b4aec
vtk==9.6.2 --hash=sha256:8c9f31430d15afbf46c2076cf3e30b4d6136512a5faabee8318552ccea907323
`

/** openpyxl and its one dependency, pinned to the sha256 of their pure-Python wheels on PyPI. */
export const OPENPYXL_LOCK = `
et-xmlfile==2.0.0 --hash=sha256:7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa
openpyxl==3.1.5 --hash=sha256:5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2
`

/** Trusted installs only: official sources, pinned by checksum, into the capabilities folder, no sudo. */
export const RECIPES: Readonly<Record<string, Recipe>> = {
  "openscad-appimage": {
    id: "openscad-appimage",
    title: "OpenSCAD (official AppImage, extracted; no FUSE or sudo)",
    pinned: OPENSCAD_SOURCES.map((s) => `${s.url} sha256:${s.sha}`).join(", falling back to "),
    target: "openscad",
    entry: "AppRun",
    run: (staging) =>
      Effect.gen(function* () {
        yield* linuxX64
        const image = path.join(staging, "openscad.AppImage")
        const [first, second] = OPENSCAD_SOURCES
        yield* download(first.url, first.sha, image).pipe(Effect.catch(() => download(second.url, second.sha, image)))
        yield* attempt(() => fs.chmod(image, 0o755))
        yield* step(image, ["--appimage-extract"], staging)
        return path.join(staging, "squashfs-root")
      }),
  },
  "opencascade-uv": {
    id: "opencascade-uv",
    title: "OpenCascade Python bindings (cadquery-ocp from PyPI in a private uv venv)",
    pinned: `cadquery-ocp==${OCP_VERSION} and its ${OCP_LOCK.trim().split("\n").length - 1} dependencies from PyPI, each wheel pinned by sha256 (--require-hashes); Python 3.12 via uv`,
    target: "cad",
    entry: "bin/python",
    run: (staging) =>
      Effect.gen(function* () {
        yield* linuxX64
        const uv = which("uv")
        if (!uv) return yield* Effect.fail(new ProvisionError("uv is not installed; it is needed to create the OpenCascade environment"))
        const venv = path.join(staging, "cad")
        const lock = path.join(staging, "requirements.txt")
        yield* attempt(() => fs.writeFile(lock, OCP_LOCK))
        yield* step(uv, ["venv", venv, "--python", "3.12", "-q"])
        yield* step(uv, ["pip", "install", "-q", "--python", path.join(venv, "bin", "python"), "--require-hashes", "--only-binary", ":all:", "-r", lock])
        return venv
      }),
  },
  "openpyxl-uv": {
    id: "openpyxl-uv",
    title: "openpyxl (from PyPI in a private uv venv)",
    pinned: `openpyxl==3.1.5 and et-xmlfile==2.0.0 from PyPI, each wheel pinned by sha256 (--require-hashes); Python 3.12 via uv`,
    target: "office",
    entry: "bin/python",
    run: (staging) =>
      Effect.gen(function* () {
        const uv = which("uv")
        if (!uv) return yield* Effect.fail(new ProvisionError("uv is not installed; it is needed to create the openpyxl environment"))
        const venv = path.join(staging, "office")
        const lock = path.join(staging, "requirements.txt")
        yield* attempt(() => fs.writeFile(lock, OPENPYXL_LOCK))
        yield* step(uv, ["venv", venv, "--python", "3.12", "-q"])
        yield* step(uv, ["pip", "install", "-q", "--python", path.join(venv, "bin", "python"), "--require-hashes", "--only-binary", ":all:", "-r", lock])
        return venv
      }),
  },
  "whisper-model": {
    id: "whisper-model",
    title: "whisper.cpp base English model (official ggerganov/whisper.cpp)",
    pinned: `${WHISPER_URL} sha256:${WHISPER_SHA}`,
    target: "whisper/ggml-base.en.bin",
    run: (staging) => download(WHISPER_URL, WHISPER_SHA, path.join(staging, "ggml-base.en.bin")),
  },
}

const LOCK_STALE_MS = 60 * 60_000

/** One install per recipe across every process: an exclusive lock file, taken over only once it is an hour old. */
const lock = (file: string) =>
  attempt(async () => {
    for (let tries = 0; ; tries++) {
      try {
        await (await fs.open(file, "wx")).close()
        return
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST" || tries > 0) throw e
        const age = Date.now() - (await fs.stat(file).then((s) => s.mtimeMs, () => Date.now()))
        if (age < LOCK_STALE_MS) throw new ProvisionError("It is already being installed by another request; try again when that finishes")
        await fs.rm(file, { force: true })
      }
    }
  })

/** Moves a finished build over the target, keeping the old one until the new one is in place. */
const swap = (built: string, target: string) =>
  attempt(async () => {
    await fs.mkdir(path.dirname(target), { recursive: true })
    const old = `${target}.old-${process.pid}`
    await fs.rm(old, { recursive: true, force: true })
    const had = await fs.lstat(target).then(() => true, () => false)
    if (had) await fs.rename(target, old)
    try {
      await fs.rename(built, target)
    } catch (e) {
      if (had) await fs.rename(old, target)
      throw e
    }
    await fs.rm(old, { recursive: true, force: true })
  })

/**
 * Runs a recipe into the capabilities folder. Callers must have the person's approval first. Builds in a private staging
 * folder that is always removed, so a failed or interrupted install leaves nothing behind and never breaks what was there.
 */
export const provision = (recipe: string): Effect.Effect<string, ProvisionError> => {
  const r = RECIPES[recipe]
  return r ? install(r) : Effect.fail(new ProvisionError(`No trusted recipe named ${recipe}`))
}

/** Runs one recipe; exported for tests, which pass their own. */
export const install = (r: Recipe): Effect.Effect<string, ProvisionError> => {
  const root = home()
  const lockFile = path.join(root, `.${r.id}.lock`)
  const target = path.join(root, r.target)
  return attempt(() => fs.mkdir(root, { recursive: true })).pipe(
    Effect.andThen(
      Effect.acquireUseRelease(
        lock(lockFile),
        () =>
          Effect.acquireUseRelease(
            attempt(() => fs.mkdtemp(path.join(root, `.staging-${r.id}-`))),
            (staging) => r.run(staging).pipe(Effect.flatMap((built) => swap(built, target))),
            (staging) => Effect.promise(() => fs.rm(staging, { recursive: true, force: true })),
          ),
        () => Effect.promise(() => fs.rm(lockFile, { force: true })),
      ),
    ),
    Effect.as(r.entry ? path.join(target, r.entry) : target),
  )
}
