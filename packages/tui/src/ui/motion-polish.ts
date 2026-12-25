import type { ToastOptions } from "./toast"

/**
 * Motion, title, OSC 9;4 progress, sound gate, and toast formatting polish (`U19`).
 * Timings: ~120 ms for small changes, 200-300 ms to enter/leave, 600 ms for travel.
 * Glyphs: strictly one-cell BMP symbols from a tested set, never emoji.
 */

export const MOTION_MS = {
  micro: 120,
  enter: 240,
  leave: 220,
  travel: 600,
} as const

export const ONE_CELL_GLYPHS = {
  idle: "·",
  running: "▪",
  waiting: "▫",
  passed: "✓",
  failed: "✗",
  travel: "▸",
  arrowDown: "▾",
  bullet: "•",
} as const

export const TESTED_ONE_CELL_SET = new Set<string>([
  "·",
  "▪",
  "▫",
  "■",
  "□",
  "✓",
  "✗",
  "▸",
  "▾",
  "•",
  "◐",
  "◓",
  "◑",
  "◒",
  "─",
  "│",
  "┌",
  "┐",
  "└",
  "┘",
  "═",
  "║",
  "-",
  "\\",
  "|",
  "/",
])

const EMOJI_PATTERN = /\p{Emoji_Presentation}/u

export function isTestedOneCellGlyph(glyph: string): boolean {
  return glyph.length === 1 && TESTED_ONE_CELL_SET.has(glyph) && !EMOJI_PATTERN.test(glyph)
}

export type TabState = "idle" | "running" | "waiting" | "passed" | "failed"

export function formatTabTitle(input: { state: TabState; title?: string }): string {
  const glyph = ONE_CELL_GLYPHS[input.state]
  const clean = (input.title ?? "").replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim()
  if (!clean) return input.state === "idle" ? "OpenCode" : `${glyph} OpenCode`
  const clipped = clean.length > 40 ? `${clean.slice(0, 37)}…` : clean
  if (input.state === "idle") return `OC | ${clipped}`
  return `${glyph} OC | ${clipped}`
}

export type Osc94State = "clear" | "normal" | "error" | "indeterminate" | "paused"

const OSC94_CODE: Readonly<Record<Osc94State, number>> = {
  clear: 0,
  normal: 1,
  error: 2,
  indeterminate: 3,
  paused: 4,
}

export function supportsOsc94(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (env.TERM === "dumb" || env.TMUX || env.STY) return false
  if (env.WT_SESSION) return true
  const program = (env.TERM_PROGRAM ?? "").toLowerCase()
  return (
    program === "ghostty" ||
    program === "wezterm" ||
    program === "iterm.app" ||
    program === "vscode" ||
    Boolean(env.KITTY_WINDOW_ID) ||
    Boolean(env.GHOSTTY_RESOURCES_DIR)
  )
}

export function osc94Progress(
  state: Osc94State,
  percent?: number,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  if (!supportsOsc94(env)) return ""
  const code = OSC94_CODE[state]
  if (state === "clear" || state === "indeterminate") return `\x1b]9;4;${code};0\x07`
  const clamped = Math.max(0, Math.min(100, Math.round(percent ?? 0)))
  return `\x1b]9;4;${code};${clamped}\x07`
}

export function shouldPlaySound(
  config: { animations?: boolean; attention?: { sound?: boolean } } | undefined,
): boolean {
  return config?.animations !== false && config?.attention?.sound === true
}

export function formatDuration(ms: number): string {
  const safe = Math.max(0, Math.round(ms))
  if (safe < 1_000) return `${safe}ms`
  if (safe < 60_000) return `${(safe / 1_000).toFixed(1)}s`
  const minutes = Math.floor(safe / 60_000)
  const seconds = Math.round((safe % 60_000) / 1_000)
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
}

export function formatPassedRunToast(input: {
  label?: string
  durationMs: number
  duration?: number
}): ToastOptions {
  const name = input.label?.trim() || "Run"
  return {
    title: `${ONE_CELL_GLYPHS.passed} ${name} passed`,
    message: `Finished in ${formatDuration(input.durationMs)}`,
    variant: "success",
    duration: input.duration ?? 5_000,
  }
}
