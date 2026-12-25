export * as LaptopChange from "./change.js"

import { readFileSync, writeFileSync } from "fs"
import { deflateSync, inflateSync } from "zlib"
import { Effect } from "effect"
import { LaptopVision } from "./vision.js"

/**
 * Pure-Bun PNG codec + visual change detection (`C7`) and region masking (`C10`):
 * - Computes 64-bit difference perceptual hashes (dHash) and pixel diffs in milliseconds without spawning subprocesses.
 * - Detects localized spinners/progress animations by repeated change inside a region while the outside frame is stable.
 * - Provides opaque PNG region masking so password/secure fields are blurred/blacked out before evidence frames save.
 */

export interface RgbaImage {
  readonly width: number
  readonly height: number
  /** Tightly packed RGBA bytes (`width * height * 4`). */
  readonly data: Uint8Array
}

export interface FrameDiff {
  readonly changed: boolean
  readonly diffRatio: number
  readonly changedPixels: number
  readonly totalPixels: number
  readonly hammingDistance: number
  readonly hashBefore: string
  readonly hashAfter: string
  readonly region?: LaptopVision.Region
}

export interface CompareOptions {
  readonly region?: LaptopVision.Region
  /** Per-channel delta threshold (0..255) before a pixel counts as changed. Defaults to 8. */
  readonly channelThreshold?: number
  /** Fraction of pixels in the region that must change for `changed: true`. Defaults to 0.002 (0.2%). */
  readonly minDiffRatio?: number
}

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const writeChunk = (type: string, payload: Uint8Array) => {
  const out = new Uint8Array(12 + payload.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, payload.length, false)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(payload, 8)
  view.setUint32(8 + payload.length, crc32(out.subarray(4, 8 + payload.length)), false)
  return out
}

/** Encodes an RGBA image to a standard 8-bit RGBA PNG buffer. */
export const encodePng = (image: RgbaImage): Uint8Array => {
  const rowBytes = image.width * 4
  const raw = new Uint8Array((rowBytes + 1) * image.height)
  for (let y = 0; y < image.height; y++) {
    const dst = y * (rowBytes + 1)
    raw[dst] = 0
    raw.set(image.data.subarray(y * rowBytes, (y + 1) * rowBytes), dst + 1)
  }
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, image.width, false)
  view.setUint32(4, image.height, false)
  ihdr[8] = 8
  ihdr[9] = 6
  const idat = deflateSync(raw, { level: 1 })
  const chunks = [PNG_SIG, writeChunk("IHDR", ihdr), writeChunk("IDAT", idat), writeChunk("IEND", new Uint8Array(0))]
  const total = chunks.reduce((sum, item) => sum + item.length, 0)
  const merged = new Uint8Array(total)
  let offset = 0
  for (const part of chunks) {
    merged.set(part, offset)
    offset += part.length
  }
  return merged
}

/** Decodes an 8-bit non-interlaced PNG (grayscale, RGB, grayscale+alpha, RGBA, or indexed) to RGBA pixels. */
export const decodePng = (bytes: Uint8Array): RgbaImage => {
  if (bytes.length < 24 || !PNG_SIG.every((value, index) => bytes[index] === value)) {
    throw new Error("Invalid PNG signature")
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let palette: Uint8Array | undefined
  const idatParts: Uint8Array[] = []

  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false)
    const tag = String.fromCharCode(bytes[offset + 4]!, bytes[offset + 5]!, bytes[offset + 6]!, bytes[offset + 7]!)
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (tag === "IHDR") {
      const ihdr = new DataView(data.buffer, data.byteOffset, data.byteLength)
      width = ihdr.getUint32(0, false)
      height = ihdr.getUint32(4, false)
      bitDepth = data[8]!
      colorType = data[9]!
      if (data[12] !== 0) throw new Error("Interlaced PNG is not supported")
    } else if (tag === "PLTE") {
      palette = data
    } else if (tag === "IDAT") {
      idatParts.push(data)
    } else if (tag === "IEND") {
      break
    }
    offset += 12 + length
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8) {
    throw new Error(`Unsupported PNG format: ${width}x${height} bitDepth=${bitDepth} colorType=${colorType}`)
  }

  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 || colorType === 3 ? 1 : 0
  if (bpp === 0) throw new Error(`Unsupported PNG colorType ${colorType}`)

  const totalCompressed = idatParts.reduce((sum, part) => sum + part.length, 0)
  const compressed = new Uint8Array(totalCompressed)
  let pos = 0
  for (const part of idatParts) {
    compressed.set(part, pos)
    pos += part.length
  }
  const inflated = inflateSync(compressed)
  const stride = width * bpp
  const recon = new Uint8Array(height * stride)

  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)]!
    const srcRow = y * (stride + 1) + 1
    const dstRow = y * stride
    for (let x = 0; x < stride; x++) {
      const raw = inflated[srcRow + x]!
      const a = x >= bpp ? recon[dstRow + x - bpp]! : 0
      const b = y > 0 ? recon[dstRow - stride + x]! : 0
      const c = x >= bpp && y > 0 ? recon[dstRow - stride + x - bpp]! : 0
      const value =
        filter === 0
          ? raw
          : filter === 1
            ? (raw + a) & 0xff
            : filter === 2
              ? (raw + b) & 0xff
              : filter === 3
                ? (raw + ((a + b) >> 1)) & 0xff
                : (raw + paeth(a, b, c)) & 0xff
      recon[dstRow + x] = value
    }
  }

  const rgba = new Uint8Array(width * height * 4)
  if (colorType === 6) {
    rgba.set(recon)
    return { width, height, data: rgba }
  }
  for (let i = 0; i < width * height; i++) {
    const dst = i * 4
    if (colorType === 2) {
      rgba[dst] = recon[i * 3]!
      rgba[dst + 1] = recon[i * 3 + 1]!
      rgba[dst + 2] = recon[i * 3 + 2]!
      rgba[dst + 3] = 255
    } else if (colorType === 0) {
      const v = recon[i]!
      rgba[dst] = v
      rgba[dst + 1] = v
      rgba[dst + 2] = v
      rgba[dst + 3] = 255
    } else if (colorType === 4) {
      const v = recon[i * 2]!
      rgba[dst] = v
      rgba[dst + 1] = v
      rgba[dst + 2] = v
      rgba[dst + 3] = recon[i * 2 + 1]!
    } else if (colorType === 3 && palette) {
      const idx = recon[i]! * 3
      rgba[dst] = palette[idx] ?? 0
      rgba[dst + 1] = palette[idx + 1] ?? 0
      rgba[dst + 2] = palette[idx + 2] ?? 0
      rgba[dst + 3] = 255
    }
  }
  return { width, height, data: rgba }
}

export const readPng = (file: string): Effect.Effect<RgbaImage, LaptopVision.VisionError> =>
  Effect.try({
    try: () => decodePng(new Uint8Array(readFileSync(file))),
    catch: (error) => new LaptopVision.VisionError({ message: `Failed to read PNG ${file}: ${String(error)}` }),
  })

export const writePng = (file: string, image: RgbaImage): Effect.Effect<string, LaptopVision.VisionError> =>
  Effect.try({
    try: () => {
      writeFileSync(file, encodePng(image))
      return file
    },
    catch: (error) => new LaptopVision.VisionError({ message: `Failed to write PNG ${file}: ${String(error)}` }),
  })

const clampRegion = (image: RgbaImage, region?: LaptopVision.Region) => {
  if (!region) return { x: 0, y: 0, width: image.width, height: image.height }
  const x = Math.max(0, Math.min(image.width - 1, Math.floor(region.x)))
  const y = Math.max(0, Math.min(image.height - 1, Math.floor(region.y)))
  const right = Math.max(x + 1, Math.min(image.width, Math.ceil(region.x + region.width)))
  const bottom = Math.max(y + 1, Math.min(image.height, Math.ceil(region.y + region.height)))
  return { x, y, width: right - x, height: bottom - y }
}

const luma = (image: RgbaImage, x: number, y: number) => {
  const idx = (y * image.width + x) * 4
  return 0.299 * image.data[idx]! + 0.587 * image.data[idx + 1]! + 0.114 * image.data[idx + 2]!
}

/** 64-bit difference hash (dHash) over an image or sub-region (`C7`). */
export const dHash = (image: RgbaImage, region?: LaptopVision.Region): string => {
  const box = clampRegion(image, region)
  let bits = 0n
  for (let row = 0; row < 8; row++) {
    const sy = box.y + Math.min(box.height - 1, Math.floor(((row + 0.5) * box.height) / 8))
    for (let col = 0; col < 8; col++) {
      const sx1 = box.x + Math.min(box.width - 1, Math.floor((col * box.width) / 9))
      const sx2 = box.x + Math.min(box.width - 1, Math.floor(((col + 1) * box.width) / 9))
      bits = (bits << 1n) | (luma(image, sx1, sy) < luma(image, sx2, sy) ? 1n : 0n)
    }
  }
  return bits.toString(16).padStart(16, "0")
}

/** Hamming distance (0..64) between two 64-bit hex hashes. */
export const hammingDistance = (a: string, b: string): number => {
  let xor = BigInt(`0x${a}`) ^ BigInt(`0x${b}`)
  let count = 0
  while (xor > 0n) {
    count += Number(xor & 1n)
    xor >>= 1n
  }
  return count
}

/** Compares two decoded RGBA images over the full frame or a target region (`C7`). */
export const compareImages = (before: RgbaImage, after: RgbaImage, options: CompareOptions = {}): FrameDiff => {
  const threshold = options.channelThreshold ?? 8
  const minDiffRatio = options.minDiffRatio ?? 0.002
  const hashBefore = dHash(before, options.region)
  const hashAfter = dHash(after, options.region)
  const distance = hammingDistance(hashBefore, hashAfter)

  if (before.width !== after.width || before.height !== after.height) {
    return {
      changed: true,
      diffRatio: 1,
      changedPixels: Math.max(before.width * before.height, after.width * after.height),
      totalPixels: Math.max(before.width * before.height, after.width * after.height),
      hammingDistance: distance,
      hashBefore,
      hashAfter,
      ...(options.region ? { region: options.region } : {}),
    }
  }

  const box = clampRegion(before, options.region)
  let changedPixels = 0
  const totalPixels = box.width * box.height
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      const idx = (y * before.width + x) * 4
      if (
        Math.abs(before.data[idx]! - after.data[idx]!) > threshold ||
        Math.abs(before.data[idx + 1]! - after.data[idx + 1]!) > threshold ||
        Math.abs(before.data[idx + 2]! - after.data[idx + 2]!) > threshold
      ) {
        changedPixels++
      }
    }
  }
  const diffRatio = totalPixels > 0 ? changedPixels / totalPixels : 0
  return {
    changed: diffRatio >= minDiffRatio,
    diffRatio,
    changedPixels,
    totalPixels,
    hammingDistance: distance,
    hashBefore,
    hashAfter,
    ...(options.region ? { region: options.region } : {}),
  }
}

/** Compares two PNG files on disk (`C7`). */
export const compareFrames = (beforeFile: string, afterFile: string, options: CompareOptions = {}) =>
  Effect.gen(function* () {
    const before = yield* readPng(beforeFile)
    const after = yield* readPng(afterFile)
    return compareImages(before, after, options)
  })

/** The smallest box that holds every pixel that differs, or undefined when nothing does. */
export const changedRegion = (before: RgbaImage, after: RgbaImage, threshold = 8): LaptopVision.Region | undefined => {
  if (before.width !== after.width || before.height !== after.height) return undefined
  let [left, top, right, bottom] = [before.width, before.height, -1, -1]
  for (let y = 0; y < before.height; y++)
    for (let x = 0; x < before.width; x++) {
      const at = (y * before.width + x) * 4
      if (
        Math.abs(before.data[at]! - after.data[at]!) <= threshold &&
        Math.abs(before.data[at + 1]! - after.data[at + 1]!) <= threshold &&
        Math.abs(before.data[at + 2]! - after.data[at + 2]!) <= threshold
      )
        continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  return right < 0 ? undefined : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}

/** Whether one small part of the screen keeps moving while the rest stands still, as a loading sign does. */
export const stillLoading = (frames: ReadonlyArray<RgbaImage>): boolean => {
  const first = frames[0]
  const boxes = frames.slice(1).flatMap((frame, index) => changedRegion(frames[index]!, frame) ?? [])
  if (!first || boxes.length === 0) return false
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  const region = {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  }
  if (region.width * region.height > first.width * first.height * 0.1) return false
  // A blinking cursor is a thin line, not a loading sign.
  if (region.width < 8 || region.height < 8) return false
  return detectSpinner(frames, region).spinning
}

/**
 * Detects a spinner or progress indicator (`C7`): consecutive frames repeatedly change inside `region` while pixels
 * outside `region` stay essentially static.
 */
export const detectSpinner = (
  frames: ReadonlyArray<RgbaImage>,
  region: LaptopVision.Region,
  options: { readonly minRegionRatio?: number; readonly maxOutsideRatio?: number; readonly channelThreshold?: number } = {},
) => {
  if (frames.length < 3) return { spinning: false, regionChanges: 0, outsideStable: true }
  const minRegionRatio = options.minRegionRatio ?? 0.01
  const maxOutsideRatio = options.maxOutsideRatio ?? 0.005
  const threshold = options.channelThreshold ?? 8

  let regionChanges = 0
  let outsideStable = true

  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1]!
    const next = frames[i]!
    const inner = compareImages(prev, next, { region, channelThreshold: threshold, minDiffRatio: minRegionRatio })
    if (inner.changed) regionChanges++
    const whole = compareImages(prev, next, { channelThreshold: threshold, minDiffRatio: 0 })
    const outsideChanged = Math.max(0, whole.changedPixels - inner.changedPixels)
    const outsideTotal = Math.max(1, whole.totalPixels - inner.totalPixels)
    if (outsideChanged / outsideTotal > maxOutsideRatio) outsideStable = false
  }

  return {
    spinning: regionChanges >= frames.length - 1 && outsideStable,
    regionChanges,
    outsideStable,
  }
}

/**
 * Paints opaque solid black over every sensitive bounding box (e.g. password fields from `C3`) in an RGBA image before
 * saving to disk (`C10`, `G8`). Returns a new image without mutating the input.
 */
export const maskRegions = (
  image: RgbaImage,
  regions: ReadonlyArray<LaptopVision.Region>,
  padding = 2,
): RgbaImage => {
  const copy = new Uint8Array(image.data)
  for (const rawRegion of regions) {
    const box = clampRegion(image, {
      x: rawRegion.x - padding,
      y: rawRegion.y - padding,
      width: rawRegion.width + padding * 2,
      height: rawRegion.height + padding * 2,
    })
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) {
        const idx = (y * image.width + x) * 4
        copy[idx] = 0
        copy[idx + 1] = 0
        copy[idx + 2] = 0
        copy[idx + 3] = 255
      }
    }
  }
  return { width: image.width, height: image.height, data: copy }
}
