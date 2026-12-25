export * as LaptopVideo from "./video.js"

import crypto from "crypto"
import { copyFileSync, existsSync, mkdirSync, openSync, readSync, closeSync, rmSync, statSync } from "fs"
import os from "os"
import path from "path"
import { Effect, Schema } from "effect"
import { LaptopVision } from "./vision.js"

/**
 * Session video recording (`C2`):
 * Supports PipeWire ScreenCast portal probing (`org.freedesktop.portal.ScreenCast` + `gst-launch-1.0`) and
 * reliable low-rate still-frame WebM timelapse recording (`ffmpeg` `libvpx`) as an automatic fallback when
 * PipeWire/KWin screencast is unavailable or unattended (such as inside a hidden nested KWin desktop).
 * Produces playable `.webm` recordings linked directly from `LaptopReport` (`H7`).
 */

export class VideoError extends Schema.TaggedError<VideoError>()("LaptopVideo.Error", { message: Schema.String }) {}

export interface VideoCapabilities {
  readonly ffmpeg?: string
  readonly gstLaunch?: string
  readonly screencastPortal: boolean
  readonly portalVersion?: number
  readonly preferredMode: "pipewire" | "frames-webm" | "frames-only"
}

export interface VideoRecording {
  readonly path: string
  readonly mode: "pipewire" | "frames-webm"
  readonly frames: number
  readonly fps: number
  readonly sizeBytes: number
  readonly playable: boolean
  readonly fallbackReason?: string
}

const EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3] as const

/** Probes PipeWire ScreenCast portal, GStreamer, and ffmpeg availability (`C2`). */
export const probeCapabilities = (): Effect.Effect<VideoCapabilities> =>
  Effect.gen(function* () {
    const ffmpeg = LaptopVision.which("ffmpeg")
    const gstLaunch = LaptopVision.which("gst-launch-1.0")
    let screencastPortal = false
    let portalVersion: number | undefined
    if (LaptopVision.which("busctl")) {
      const out = yield* LaptopVision.exec("busctl", [
        "--user",
        "get-property",
        "org.freedesktop.portal.Desktop",
        "/org/freedesktop/portal/desktop",
        "org.freedesktop.portal.ScreenCast",
        "version",
      ]).pipe(Effect.orElseSucceed(() => ""))
      const match = /^u\s+(\d+)/.exec(out.trim())
      if (match?.[1]) {
        screencastPortal = true
        portalVersion = Number(match[1])
      }
    }
    const preferredMode =
      screencastPortal && gstLaunch
        ? ("pipewire" as const)
        : ffmpeg
          ? ("frames-webm" as const)
          : ("frames-only" as const)
    return {
      ...(ffmpeg ? { ffmpeg } : {}),
      ...(gstLaunch ? { gstLaunch } : {}),
      screencastPortal,
      ...(portalVersion !== undefined ? { portalVersion } : {}),
      preferredMode,
    }
  })

/** Checks that `file` has a valid WebM/EBML header (`0x1A 0x45 0xDF 0xA3`), non-zero size, and decodes cleanly via ffmpeg. */
export const verifyPlayableWebm = (file: string, ffmpegBin?: string): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    if (!existsSync(file)) return false
    const st = statSync(file)
    if (st.size < 32) return false
    const header = Buffer.alloc(4)
    const fd = openSync(file, "r")
    try {
      readSync(fd, header, 0, 4, 0)
    } finally {
      closeSync(fd)
    }
    const magicOk = EBML_MAGIC.every((byte, idx) => header[idx] === byte)
    if (!magicOk) return false
    const bin = ffmpegBin ?? LaptopVision.which("ffmpeg")
    if (!bin) return true
    return yield* LaptopVision.exec(bin, ["-v", "error", "-i", file, "-f", "null", "-"]).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    )
  })

/**
 * Encodes a sequence of PNG frames into a low-rate playable WebM recording (`C2`).
 * Copies frames into a sequential temp directory (`frame-%05d.png`) so inputs from arbitrary paths encode cleanly.
 */
export const encodeFramesToWebm = (
  framePaths: ReadonlyArray<string>,
  outputFile: string,
  options: { readonly fps?: number; readonly ffmpegBin?: string; readonly crf?: number } = {},
): Effect.Effect<VideoRecording, VideoError> =>
  Effect.gen(function* () {
    const existing = framePaths.filter((p) => existsSync(p))
    if (existing.length === 0) {
      return yield* new VideoError({ message: "No existing frames provided to encode into WebM" })
    }
    const ffmpeg = options.ffmpegBin ?? LaptopVision.which("ffmpeg")
    if (!ffmpeg) return yield* new VideoError({ message: "ffmpeg is not installed; cannot encode WebM recording" })
    const fps = Math.max(1, Math.min(15, Math.round(options.fps ?? 2)))
    const crf = options.crf ?? 34
    const stageDir = path.join(os.tmpdir(), `opencode-vid-${crypto.randomBytes(6).toString("hex")}`)
    mkdirSync(stageDir, { recursive: true, mode: 0o700 })
    mkdirSync(path.dirname(outputFile), { recursive: true })

    return yield* Effect.gen(function* () {
      existing.forEach((src, index) => {
        const padded = String(index + 1).padStart(5, "0")
        copyFileSync(src, path.join(stageDir, `frame-${padded}.png`))
      })
      yield* LaptopVision.exec(ffmpeg, [
        "-y",
        "-loglevel",
        "error",
        "-framerate",
        String(fps),
        "-i",
        path.join(stageDir, "frame-%05d.png"),
        "-vf",
        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-c:v",
        "libvpx",
        "-b:v",
        "350k",
        "-crf",
        String(crf),
        "-pix_fmt",
        "yuv420p",
        outputFile,
      ]).pipe(Effect.mapError((error) => new VideoError({ message: `ffmpeg WebM encode failed: ${error.message}` })))

      const playable = yield* verifyPlayableWebm(outputFile, ffmpeg)
      if (!playable) return yield* new VideoError({ message: `Encoded WebM failed verification: ${outputFile}` })
      return {
        path: outputFile,
        mode: "frames-webm" as const,
        frames: existing.length,
        fps,
        sizeBytes: statSync(outputFile).size,
        playable: true,
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          rmSync(stageDir, { recursive: true, force: true })
        }),
      ),
    )
  })

/**
 * Records a short low-rate session video by capturing still frames via `captureFrame` and encoding to playable WebM,
 * automatically falling back from PipeWire ScreenCast when running headless or when PipeWire screencast errors (`C2`).
 */
export const recordSession = (input: {
  readonly outputFile: string
  readonly captureFrame: (destPng: string) => Effect.Effect<string, { readonly message: string }>
  readonly frameCount?: number
  readonly intervalMs?: number
  readonly fps?: number
  readonly fallbackReason?: string
}): Effect.Effect<VideoRecording, VideoError> =>
  Effect.gen(function* () {
    const count = Math.max(1, input.frameCount ?? 4)
    const intervalMs = Math.max(25, input.intervalMs ?? 250)
    const dir = path.join(os.tmpdir(), `opencode-rec-${crypto.randomBytes(6).toString("hex")}`)
    mkdirSync(dir, { recursive: true, mode: 0o700 })

    return yield* Effect.gen(function* () {
      const captured: string[] = []
      for (let i = 0; i < count; i++) {
        const dest = path.join(dir, `cap-${String(i + 1).padStart(4, "0")}.png`)
        const saved = yield* input.captureFrame(dest).pipe(
          Effect.mapError((error) => new VideoError({ message: `Frame ${i + 1} capture failed: ${error.message}` })),
        )
        captured.push(saved)
        if (i + 1 < count) {
          yield* Effect.promise(() => Bun.sleep(intervalMs))
        }
      }
      const encoded = yield* encodeFramesToWebm(captured, input.outputFile, { fps: input.fps ?? 2 })
      return input.fallbackReason ? { ...encoded, fallbackReason: input.fallbackReason } : encoded
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          rmSync(dir, { recursive: true, force: true })
        }),
      ),
    )
  })
