export * as LaptopVision from "./vision.js"

import { spawn } from "child_process"
import crypto from "crypto"
import { existsSync, readFileSync, rmSync } from "fs"
import path from "path"
import { Context, Duration, Effect, Option, Schema } from "effect"
import { Global } from "@opencode/util/global"
import { LaptopKwin } from "./kwin.js"

export class VisionError extends Schema.TaggedError<VisionError>()("LaptopVision.Error", { message: Schema.String }) {}

/** A word or line OCR found on screen, in screen pixels (`H4.3.2`). */
export interface Box {
  readonly text: string
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly confidence: number
}

/** A command on PATH, or undefined. */
export const which = (name: string, searchPath: string = process.env.PATH ?? "") =>
  searchPath
    .split(path.delimiter)
    .map((dir) => path.join(dir, name))
    .find((file) => existsSync(file))

/**
 * Environment overrides for every command the laptop tools run. Empty means the user's real desktop; a virtual desktop
 * (feature #11) sets `DISPLAY` or `WAYLAND_DISPLAY` here so capture, input and apps act in the hidden session. An
 * `undefined` value removes the variable.
 */
export class DisplayEnv extends Context.Reference<Readonly<Record<string, string | undefined>>>(
  "@opencode/LaptopVision/DisplayEnv",
  { defaultValue: () => ({}) },
) {}

/** A virtual display without a session bus of its own (xvfb): what is asked over D-Bus there is answered by the person's real desktop. */
export const borrowsBus = (display: Readonly<Record<string, string | undefined>>) =>
  (display.DISPLAY !== undefined || display.WAYLAND_DISPLAY !== undefined) && display.DBUS_SESSION_BUS_ADDRESS === undefined

/**
 * Set on every process started for the laptop agent, valued with the server's pid, so the emergency stop (`G11`) can
 * find and end them from outside the server, even when the server itself is hung.
 */
export const AGENT_MARKER = "OPENCODE_LAPTOP_AGENT"

/** `process.env` with the display overrides applied and the agent marker set. */
export const mergedEnv = (extra: Readonly<Record<string, string | undefined>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries({ ...process.env, [AGENT_MARKER]: String(process.pid), ...extra }).flatMap((entry) => (entry[1] === undefined ? [] : [[entry[0], entry[1]]])),
  )

/** Runs a command to completion, collecting its output; a missing binary or non-zero exit is a VisionError. It ends with its caller. */
export const exec = (command: string, args: ReadonlyArray<string>): Effect.Effect<string, VisionError> =>
  Effect.flatMap(DisplayEnv, (extra) =>
    Effect.tryPromise({
      try: (signal) =>
        new Promise<string>((resolve, reject) => {
          const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"], env: mergedEnv(extra), signal, killSignal: "SIGKILL" })
          const out: string[] = []
          const err: string[] = []
          child.stdout?.on("data", (chunk: Buffer) => out.push(chunk.toString("utf8")))
          child.stderr?.on("data", (chunk: Buffer) => err.push(chunk.toString("utf8")))
          child.on("error", reject)
          child.on("close", (code) =>
            code === 0 ? resolve(out.join("")) : reject(new Error(`${command} exited ${code}: ${err.join("").trim()}`)),
          )
        }),
      catch: (error) => new VisionError({ message: String(error) }),
    }),
  )

export interface CaptureOptions {
  /** `window` grabs only the active window (`ScreenShot2` / `spectacle`), which cuts vision tokens by most of the screen. */
  readonly mode?: "screen" | "window"
  /** Optional KWin window UUID for `ScreenShot2.CaptureWindow`. */
  readonly windowId?: string
  /** Skip KWin `ScreenShot2` and go straight to CLI grabbers (`spectacle`, `grim`, `import`). */
  readonly skipKwin?: boolean
  /** How long a CLI grabber may take. */
  readonly limit?: Duration.Duration
}

const isWaylandEnv = (extra: Readonly<Record<string, string | undefined>>) => {
  const sessionType = extra.XDG_SESSION_TYPE ?? process.env.XDG_SESSION_TYPE
  if (sessionType === "x11") return false
  if (sessionType === "wayland") return true
  const wayland = "WAYLAND_DISPLAY" in extra ? extra.WAYLAND_DISPLAY : process.env.WAYLAND_DISPLAY
  return wayland !== undefined && wayland.length > 0
}

const GRAB_LIMIT = Duration.seconds(10)
/** A grabber that got no picture from the compositor waited for ever, and took gigabytes of memory while it did. */
const grab = (file: string, command: string, args: ReadonlyArray<string>, limit: Duration.Duration) =>
  exec(command, args).pipe(
    Effect.timeoutOrElse({ duration: limit, orElse: () => Effect.fail(new VisionError({ message: `${command} gave no picture within ${Duration.toSeconds(limit)} seconds` })) }),
    Effect.as(file),
  )

/**
 * Captures the screen to a PNG (`H4.3.1`, `C1`) with the fastest available grabber: KWin `ScreenShot2` over D-Bus on
 * Wayland, falling back to KDE `spectacle`, wlroots `grim`, or X11 ImageMagick `import`. Capture only reads pixels; it
 * never moves the pointer or types.
 */
export const capture = (file: string, options: CaptureOptions = {}) =>
  Effect.gen(function* () {
    const extra = yield* DisplayEnv
    const limit = options.limit ?? GRAB_LIMIT
    // spectacle writes nothing on a bare X server such as Xvfb; read that root window directly.
    if (extra.XDG_SESSION_TYPE === "x11" && which("import"))
      return yield* grab(file, "import", ["-window", "root", file], limit)
    if (!options.skipKwin && isWaylandEnv(extra) && which("python3")) {
      const fast = yield* LaptopKwin.screenshot(file, { mode: options.mode, windowId: options.windowId }).pipe(
        Effect.as(file),
        Effect.option,
      )
      if (Option.isSome(fast)) return fast.value
    }
    if (which("spectacle"))
      return yield* grab(file, "spectacle", ["-b", "-n", options.mode === "window" ? "-a" : "-f", "-o", file], limit)
    if (which("grim")) return yield* grab(file, "grim", [file], limit)
    if (which("import")) return yield* grab(file, "import", ["-window", "root", file], limit)
    return yield* new VisionError({ message: "No screen grabber found (KWin ScreenShot2, spectacle, grim or import)" })
  })

/**
 * Captures a full-resolution frame for evidence at `fullFile` and downscales a model-sized copy at `modelFile`
 * (`C1`), returning both paths and the scale factor for coordinate mapping.
 */
export const captureForModel = (
  fullFile: string,
  modelFile: string,
  options: CaptureOptions & { readonly maxEdge?: number; readonly grab?: (file: string) => Effect.Effect<string, VisionError> } = {},
) =>
  Effect.gen(function* () {
    yield* options.grab ? options.grab(fullFile) : capture(fullFile, options)
    const maxEdge = options.maxEdge ?? 1280
    const scaled = yield* downscale(fullFile, modelFile, maxEdge)
    return { full: fullFile, model: scaled.file, scale: scaled.scale, width: scaled.width, height: scaled.height }
  })

/** ImageMagick 7 is `magick`, ImageMagick 6 is `convert`; `identify` follows the same split. */
const magick = (...args: ReadonlyArray<string>) =>
  which("magick")
    ? exec("magick", args)
    : which("convert")
      ? exec("convert", args)
      : Effect.fail(new VisionError({ message: "ImageMagick is not installed" }))

export const imageSize = (file: string) =>
  (which("magick") ? exec("magick", ["identify", "-format", "%w %h", file]) : exec("identify", ["-format", "%w %h", file])).pipe(
    Effect.flatMap((output) => {
      const [width, height] = output.trim().split(/\s+/).map(Number)
      return width && height
        ? Effect.succeed({ width, height })
        : Effect.fail(new VisionError({ message: `Could not read the size of ${file}` }))
    }),
  )

/**
 * Shrinks an image so its longest edge is at most `maxEdge` (never enlarges) and returns how many original pixels one
 * output pixel covers, so OCR boxes found in the small image map back to screen coordinates.
 */
export const downscale = (file: string, out: string, maxEdge: number) =>
  Effect.gen(function* () {
    const size = yield* imageSize(file)
    const scale = Math.max(1, Math.max(size.width, size.height) / maxEdge)
    yield* magick(file, "-resize", `${maxEdge}x${maxEdge}>`, out)
    return { file: out, scale, ...size }
  })

export interface Region {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Crops a screen region and enlarges it `zoom` times for dense or tiny content; returns the crop's origin and scale. */
export const zoomRegion = (file: string, out: string, region: Region, zoom = 2) =>
  magick(
    file,
    "-crop",
    `${Math.round(region.width)}x${Math.round(region.height)}+${Math.round(region.x)}+${Math.round(region.y)}`,
    "+repage",
    "-filter",
    "Lanczos",
    "-resize",
    `${Math.round(zoom * 100)}%`,
    out,
  ).pipe(Effect.as({ file: out, originX: region.x, originY: region.y, zoom }))

/** Maps boxes read from a downscaled or zoomed image back to screen pixels. */
export const toScreen = (
  boxes: ReadonlyArray<Box>,
  view: { readonly scale?: number; readonly zoom?: number; readonly originX?: number; readonly originY?: number },
): ReadonlyArray<Box> => {
  const factor = (view.scale ?? 1) / (view.zoom ?? 1)
  return boxes.map((box) => ({
    ...box,
    x: Math.round((view.originX ?? 0) + box.x * factor),
    y: Math.round((view.originY ?? 0) + box.y * factor),
    width: Math.round(box.width * factor),
    height: Math.round(box.height * factor),
  }))
}

export interface Point {
  readonly x: number
  readonly y: number
}

export interface CoordinateSpace {
  /** Display HiDPI scale factor (e.g. 1, 1.25, 1.5, 2). Screenshot physical pixels are divided by `displayScale`. */
  readonly displayScale?: number
  /** Downscale ratio returned by `downscale()` when the image was shrunk for the model. */
  readonly imageScale?: number
  /** Zoom multiplier returned by `zoomRegion()` when a region was enlarged. */
  readonly zoom?: number
  /** Origin of a cropped region or window in logical coordinates. */
  readonly originX?: number
  readonly originY?: number
  /** Logical top-left offset of the monitor in a multi-monitor desktop. */
  readonly monitorOffsetX?: number
  readonly monitorOffsetY?: number
}

/**
 * Centralized coordinate mapper (`A5`, `B6`): converts screenshot pixels (including downscaled/zoomed frames on
 * HiDPI fractional scales and multi-monitor layouts) into logical desktop driver coordinates.
 */
export const toLogicalPoint = (point: Point, space: CoordinateSpace = {}): Point => {
  const displayScale = space.displayScale && space.displayScale > 0 ? space.displayScale : 1
  const imageFactor = (space.imageScale ?? 1) / (space.zoom ?? 1)
  return {
    x: Math.round((space.monitorOffsetX ?? 0) + (space.originX ?? 0) + (point.x * imageFactor) / displayScale),
    y: Math.round((space.monitorOffsetY ?? 0) + (space.originY ?? 0) + (point.y * imageFactor) / displayScale),
  }
}

/** Converts a window-relative point into logical desktop coordinates (`B6`). */
export const fromWindowPoint = (windowOrigin: Point, point: Point, displayScale = 1): Point =>
  toLogicalPoint(point, { originX: windowOrigin.x, originY: windowOrigin.y, displayScale })

/** Resolves the logical click centre of an AT-SPI element box or OCR/vision box (`B6`). */
export const centerOfBounds = (
  bounds: Region,
  space: CoordinateSpace = {},
): Point =>
  toLogicalPoint(
    { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    space,
  )

/** True when a logical point lies within `[0, width) x [0, height)` (`B4`). */
export const withinBounds = (point: Point, bounds: { readonly width: number; readonly height: number }) =>
  Number.isFinite(point.x) &&
  Number.isFinite(point.y) &&
  point.x >= 0 &&
  point.y >= 0 &&
  point.x < bounds.width &&
  point.y < bounds.height

/** Reads `tesseract … tsv` output into word boxes with their confidence. */
export const parseTsv = (tsv: string): ReadonlyArray<Box> =>
  tsv
    .split("\n")
    .slice(1)
    .map((line) => line.split("\t"))
    .flatMap((cols) => {
      if (cols.length < 12 || cols[0] !== "5") return []
      const text = (cols[11] ?? "").trim()
      const confidence = Number(cols[10])
      if (text.length === 0 || !(confidence >= 0)) return []
      return [
        {
          text,
          x: Number(cols[6]),
          y: Number(cols[7]),
          width: Number(cols[8]),
          height: Number(cols[9]),
          confidence,
        },
      ]
    })

export interface OcrOptions {
  /** Tesseract language pack(s), e.g. `"eng"` or `"eng+deu"` (`C5`). */
  readonly lang?: string
  /** Page segmentation mode (`--psm`, default 11). */
  readonly psm?: number
  /** Automatically upscale small images/crops before OCR and map boxes back (`C5`). Defaults to true. */
  readonly upscaleSmall?: boolean
  /** Small-dimension threshold in px below which upscaling runs (default 320px width or 120px height). */
  readonly minDimension?: number
  /** Upscale factor for small regions (default 2). */
  readonly upscaleFactor?: number
  /** Reuse cached boxes by frame SHA-256 hash (`C5`). Defaults to true. */
  readonly useCache?: boolean
}

const MAX_CACHE_ENTRIES = 64
const ocrCache = new Map<string, ReadonlyArray<Box>>()
const grounderCache = new Map<string, ReadonlyArray<Box>>()
let ocrCacheHits = 0
let ocrCacheMisses = 0
let grounderCacheHits = 0
let grounderCacheMisses = 0

const putBounded = <V>(map: Map<string, V>, key: string, value: V) => {
  if (map.has(key)) map.delete(key)
  map.set(key, value)
  if (map.size > MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

/** Clears OCR and visual-grounder frame-hash caches (`C5`, `C6`). */
export const clearCaches = () => {
  ocrCache.clear()
  grounderCache.clear()
  ocrCacheHits = 0
  ocrCacheMisses = 0
  grounderCacheHits = 0
  grounderCacheMisses = 0
}

/** Cache hit/miss statistics for benchmarking and diagnostics (`C5`, `C6`). */
export const cacheStats = () => ({
  ocrEntries: ocrCache.size,
  ocrHits: ocrCacheHits,
  ocrMisses: ocrCacheMisses,
  grounderEntries: grounderCache.size,
  grounderHits: grounderCacheHits,
  grounderMisses: grounderCacheMisses,
})

/** Computes a deterministic SHA-256 content hash of an image file (`C5`, `C6`). */
export const frameHash = (file: string): string =>
  crypto.createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 24)

/** OCR boxes of an image with optional language packs, automatic small-region upscaling, and frame-hash caching (`H4.3.2`, `C5`). */
export const ocr = (image: string, options: OcrOptions = {}) =>
  Effect.gen(function* () {
    if (!which("tesseract")) return yield* new VisionError({ message: "tesseract is not installed" })
    const lang = options.lang ?? "eng"
    const psm = options.psm ?? 11
    const upscaleSmall = options.upscaleSmall ?? true
    const useCache = options.useCache ?? true

    const hash = useCache && existsSync(image) ? frameHash(image) : undefined
    const cacheKey = hash ? `${hash}:${lang}:${psm}:${upscaleSmall ? "up" : "raw"}` : undefined
    if (cacheKey) {
      const hit = ocrCache.get(cacheKey)
      if (hit) {
        ocrCacheHits += 1
        return hit
      }
      ocrCacheMisses += 1
    }

    let sourceImage = image
    let scaleApplied = 1
    let tempFile: string | undefined

    if (upscaleSmall && (which("magick") || which("convert"))) {
      const sizeOpt = yield* imageSize(image).pipe(Effect.option)
      if (Option.isSome(sizeOpt)) {
        const minW = options.minDimension ?? 320
        const minH = Math.min(120, minW)
        if (sizeOpt.value.width < minW || sizeOpt.value.height < minH) {
          const factor = Math.max(2, options.upscaleFactor ?? 2)
          tempFile = Global.temporary(`ocr-up-${crypto.randomBytes(6).toString("hex")}.png`)
          const scaled = yield* magick(image, "-filter", "Lanczos", "-resize", `${Math.round(factor * 100)}%`, tempFile).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          )
          if (scaled) {
            sourceImage = tempFile
            scaleApplied = factor
          }
        }
      }
    }

    const args = [sourceImage, "-", "--psm", String(psm), ...(lang ? ["-l", lang] : []), "tsv"]
    const rawBoxes = yield* exec("tesseract", args).pipe(
      Effect.map(parseTsv),
      Effect.ensuring(
        Effect.sync(() => {
          if (tempFile && existsSync(tempFile)) rmSync(tempFile, { force: true })
        }),
      ),
    )

    const boxes: ReadonlyArray<Box> =
      scaleApplied > 1
        ? rawBoxes.map((box) => ({
            ...box,
            x: Math.round(box.x / scaleApplied),
            y: Math.round(box.y / scaleApplied),
            width: Math.round(box.width / scaleApplied),
            height: Math.round(box.height / scaleApplied),
          }))
        : rawBoxes

    if (cacheKey) putBounded(ocrCache, cacheKey, boxes)
    return boxes
  })

const ExternalBoxes = Schema.Array(
  Schema.Struct({
    text: Schema.String,
    x: Schema.Number,
    y: Schema.Number,
    width: Schema.Number,
    height: Schema.Number,
    confidence: Schema.optionalKey(Schema.Number),
  }),
)
const decodeExternal = Schema.decodeUnknownOption(Schema.fromJsonString(ExternalBoxes))

export interface GroundWithOptions {
  /** Optional target label passed to the grounder via `OPENCODE_GROUNDER_LABEL` and used in the cache key (`C6`). */
  readonly label?: string
  /** Reuse cached boxes by frame SHA-256 hash + label (`C6`). Defaults to true. */
  readonly useCache?: boolean
}

/**
 * A pluggable visual grounder (`H4.3.2`, feature #8, `C6`): any command that takes an image path and prints a JSON array of
 * `{text, x, y, width, height}` boxes, such as a `UI-TARS-1.5-7B` or OmniParser wrapper. Cached by frame hash and label.
 */
export const groundWith = (
  image: string,
  command = process.env.OPENCODE_LAPTOP_GROUNDER,
  options: GroundWithOptions = {},
) =>
  Effect.gen(function* () {
    if (!command) return [] as ReadonlyArray<Box>
    const useCache = options.useCache ?? true
    const labelKey = (options.label ?? "*").trim().toLowerCase()
    const hash = useCache && existsSync(image) ? frameHash(image) : undefined
    const cacheKey = hash ? `${hash}:${command}:${labelKey}` : undefined
    if (cacheKey) {
      const hit = grounderCache.get(cacheKey)
      if (hit) {
        grounderCacheHits += 1
        return hit
      }
      grounderCacheMisses += 1
    }
    const output = yield* exec("sh", ["-c", `${command} "$1"`, "sh", image]).pipe(
      options.label
        ? Effect.provideService(DisplayEnv, { OPENCODE_GROUNDER_LABEL: options.label })
        : (eff) => eff,
    )
    const decoded = decodeExternal(output)
    if (Option.isNone(decoded)) return yield* new VisionError({ message: "The grounder printed something other than a JSON array of boxes" })
    const boxes = decoded.value.map((box) => ({ ...box, confidence: box.confidence ?? 100 }))
    if (cacheKey) putBounded(grounderCache, cacheKey, boxes)
    return boxes
  })

/**
 * Grounding pipeline (`C6`): checks accessibility tree boxes first, then OCR, and invokes the local visual grounder
 * ONLY when both tree and OCR fail to locate the target label.
 */
export const groundTarget = (
  image: string,
  label: string,
  options: {
    readonly treeBoxes?: ReadonlyArray<Box>
    readonly ocrOptions?: OcrOptions
    readonly grounderCommand?: string
    readonly skipOcr?: boolean
  } = {},
) =>
  Effect.gen(function* () {
    if (options.treeBoxes && options.treeBoxes.length > 0) {
      const treeHit = ground(options.treeBoxes, label)
      if (treeHit) {
        return {
          found: true as const,
          source: "tree" as const,
          point: treeHit,
          boxes: options.treeBoxes,
          grounderInvoked: false,
        }
      }
    }
    const ocrBoxes = options.skipOcr
      ? ([] as ReadonlyArray<Box>)
      : yield* ocr(image, options.ocrOptions).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Box>))
    const ocrHit = ground(ocrBoxes, label)
    if (ocrHit) {
      return {
        found: true as const,
        source: "ocr" as const,
        point: ocrHit,
        boxes: ocrBoxes,
        grounderInvoked: false,
      }
    }
    // Small menu letters are often misread ("Fil"), and read well in a larger picture.
    const larger = options.skipOcr
      ? ([] as ReadonlyArray<Box>)
      : yield* ocr(image, { ...options.ocrOptions, minDimension: Number.MAX_SAFE_INTEGER, upscaleFactor: 3, useCache: false }).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Box>))
    const largerHit = ground(larger, label)
    if (largerHit) return { found: true as const, source: "ocr" as const, point: largerHit, boxes: larger, grounderInvoked: false }
    const cmd = options.grounderCommand ?? process.env.OPENCODE_LAPTOP_GROUNDER
    if (!cmd) {
      return {
        found: false as const,
        source: "none" as const,
        boxes: ocrBoxes,
        grounderInvoked: false,
      }
    }
    const grounderBoxes = yield* groundWith(image, cmd, { label })
    const grounderHit = ground(grounderBoxes, label)
    if (grounderHit) {
      return {
        found: true as const,
        source: "grounder" as const,
        point: grounderHit,
        boxes: grounderBoxes,
        grounderInvoked: true,
      }
    }
    return {
      found: false as const,
      source: "none" as const,
      boxes: [...ocrBoxes, ...grounderBoxes],
      grounderInvoked: true,
    }
  })

export interface GpuHardwareInfo {
  readonly devices: ReadonlyArray<string>
  readonly vramMb?: number
  readonly recommendation: string
  readonly recommendedModel: {
    readonly name: "UI-TARS-1.5-7B"
    readonly license: "Apache-2.0"
    readonly localFitsFp16: boolean
    readonly localFitsQuant4: boolean
  }
}

const quoted = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`

/** Asks an OpenAI-compatible vision server for one element and prints it as a box; stdlib only. */
const GROUNDER_SCRIPT = `
import base64, json, os, re, sys, urllib.request
args = dict(zip(sys.argv[1:-1:2], sys.argv[2:-1:2]))
label = os.environ.get("OPENCODE_GROUNDER_LABEL", "")
if not label:
    print("[]"); sys.exit()
image = base64.b64encode(open(sys.argv[-1], "rb").read()).decode()
ask = "Find this element on the screenshot: " + label + ". Answer only with its centre in image pixels as (x,y), or NONE when it is not there."
body = {"model": args["--model"], "temperature": 0, "max_tokens": 128, "messages": [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "data:image/png;base64," + image}}, {"type": "text", "text": ask}]}]}
request = urllib.request.Request(args["--endpoint"].rstrip("/") + "/chat/completions", json.dumps(body).encode(), {"content-type": "application/json"})
answer = json.load(urllib.request.urlopen(request, timeout=60))["choices"][0]["message"]["content"]
found = re.search(r"\\(\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)", answer)
print(json.dumps([{"text": label, "x": float(found[1]) - 8, "y": float(found[2]) - 8, "width": 16, "height": 16}] if found else []))
`

/** Builds a safe shell wrapper command invoking an OpenAI-compatible local `UI-TARS-1.5-7B` grounding server (`C6`). */
export const buildUiTarsCommand = (options: {
  readonly endpoint: string
  readonly model?: string
  readonly helperScript?: string
}): string => {
  const model = options.model ?? "UI-TARS-1.5-7B"
  const script = options.helperScript ? quoted(options.helperScript) : `python3 -I -c ${quoted(GROUNDER_SCRIPT)}`
  return `${script} --endpoint ${quoted(options.endpoint)} --model ${quoted(model)}`
}

/**
 * Grounds a target label to a click point: the box (or consecutive boxes, for several words) whose text matches,
 * case-insensitively. Returns the centre to click.
 */
export const ground = (boxes: ReadonlyArray<Box>, label: string) => {
  const words = label.toLowerCase().split(/\s+/).filter(Boolean)
  // A grounder may return one box for a whole phrase ("gear icon"); OCR returns one box per word.
  const phrase = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
  const whole = boxes.find((box) => phrase(box.text) === phrase(label))
  if (whole)
    return {
      x: whole.x,
      y: whole.y,
      width: whole.width,
      height: whole.height,
      centerX: Math.round(whole.x + whole.width / 2),
      centerY: Math.round(whole.y + whole.height / 2),
    }
  const normalized = boxes.map((box) => box.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ""))
  const start = normalized.findIndex((_, index) =>
    words.every((word, offset) => normalized[index + offset] === word.replace(/[^\p{L}\p{N}]+/gu, "")),
  )
  if (start < 0) return undefined
  const span = boxes.slice(start, start + words.length)
  const left = Math.min(...span.map((box) => box.x))
  const top = Math.min(...span.map((box) => box.y))
  const right = Math.max(...span.map((box) => box.x + box.width))
  const bottom = Math.max(...span.map((box) => box.y + box.height))
  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    centerX: Math.round((left + right) / 2),
    centerY: Math.round((top + bottom) / 2),
  }
}

export type InputDriver =
  | { readonly kind: "xdotool" }
  | { readonly kind: "ydotool" }
  | { readonly kind: "unavailable"; readonly reason: string }

/** The input driver this session can use (`H4.3.3`): X11 `xdotool`, Wayland `ydotool`, or a stated reason why none. */
export const inputDriver = (env: Readonly<Record<string, string | undefined>> = process.env): InputDriver => {
  const wayland = env.XDG_SESSION_TYPE === "wayland" || env.WAYLAND_DISPLAY !== undefined
  // The caller's environment decides what is installed, not the server's.
  const search = env.PATH ?? process.env.PATH ?? ""
  if (!wayland && which("xdotool", search)) return { kind: "xdotool" }
  if (wayland && which("ydotool", search)) return { kind: "ydotool" }
  return {
    kind: "unavailable",
    reason: wayland
      ? "Wayland session without ydotool: pointer and keyboard injection is not possible; use L1 or L2 instead"
      : "No xdotool on this X11 session",
  }
}

/** Clicks a screen point and optionally types, through the available driver. */
export const click = (point: { readonly x: number; readonly y: number }, text?: string) =>
  Effect.gen(function* () {
    const driver = inputDriver()
    if (driver.kind === "unavailable") return yield* new VisionError({ message: driver.reason })
    if (driver.kind === "xdotool") {
      yield* exec("xdotool", ["mousemove", String(point.x), String(point.y), "click", "1"])
      if (text) yield* exec("xdotool", ["type", "--delay", "20", text])
      return driver.kind
    }
    yield* exec("ydotool", ["mousemove", "--absolute", "-x", String(point.x), "-y", String(point.y)])
    yield* exec("ydotool", ["click", "0xC0"])
    if (text) yield* exec("ydotool", ["type", text])
    return driver.kind
  })
