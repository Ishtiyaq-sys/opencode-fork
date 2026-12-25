import { FrameBufferRenderable, RGBA, type RenderContext } from "@opentui/core"
import { extend } from "@opentui/solid"
import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js"
import { enhancedChild } from "../../../../vendor/companion/ethereal-v5/src/extensions.mjs"
import { composeBehavior } from "../../../../vendor/companion/ethereal-nexus/src/index.mjs"
import { mountCompanion, type CompanionHandle } from "../../../../vendor/companion/ethereal-v5/src/production.mjs"
import { palette, THEMES, type Activity, type Skin } from "../../../../vendor/companion/ethereal-v5/src/index.mjs"
import type { LiveSettings, Snapshot } from "../../../../vendor/companion/ethereal-v5/src/live.mjs"
import { BUDGETS, clampVisualFps, perfTracker } from "../util/perf-budget"

let visualInstanceSeq = 0

/** The bot theme whose accent is nearest the harness's own accent, so a theme change recolours the bot with everything else. */
export function themeNear(accent: readonly [number, number, number]) {
  const distance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
    return (r! - accent[0]) ** 2 + (g! - accent[1]) ** 2 + (b! - accent[2]) ** 2
  }
  return (Object.entries(THEMES) as [LiveSettings["theme"], [string, string | null]][])
    .flatMap(([name, [, color]]) => (color ? [{ name, away: distance(color) }] : []))
    .toSorted((a, b) => a.away - b.away)[0]!.name
}


/** A frame buffer the Ethereal companion draws its cells into. The companion owns what is drawn, the host owns where. */
export class CompanionViewRenderable extends FrameBufferRenderable {
  /** Called after the buffer was resized, so the companion draws again at the new size. */
  resized: (() => void) | undefined

  constructor(ctx: RenderContext, options: ConstructorParameters<typeof FrameBufferRenderable>[1]) {
    // Solid builds a renderable before it sets its props, and a frame buffer needs a size to be made.
    super(ctx, { ...options, width: options.width ?? 1, height: options.height ?? 1, respectAlpha: true })
  }

  protected override onResize(width: number, height: number) {
    super.onResize(width, height)
    this.resized?.()
  }
}

declare module "@opentui/solid" {
  interface OpenTUIComponents {
    companion_view: typeof CompanionViewRenderable
  }
}

extend({ companion_view: CompanionViewRenderable })

// Every panel colour the bot themes paint behind the sprite. Those cells stay transparent, so the bot shows whatever the
// host has under it (chat, sidebar, a dialog) and never sits in a box of its own.
const clear = RGBA.fromValues(0, 0, 0, 0)

/**
 * One package cell, sprite only. A sprite cell is a half block: ▀ is its top pixel in fg and its bottom pixel in bg, and
 * an undefined colour is the panel, drawn as nothing. Any other character is a label and is left out.
 */
export function paint(target: CompanionViewRenderable, x: number, y: number, char: string, fg: RGBA | undefined, bg: RGBA | undefined) {
  const top = char === "▀" ? fg : undefined
  const bottom = char === "▀" ? bg : undefined
  if (top && bottom) return target.frameBuffer.setCell(x, y, "▀", top, bottom, 0)
  if (top) return target.frameBuffer.setCell(x, y, "▀", top, clear, 0)
  if (bottom) return target.frameBuffer.setCell(x, y, "▄", bottom, clear, 0)
  target.frameBuffer.setCell(x, y, " ", clear, clear, 0)
}
/**
 * How deep the bot's colours are, 0.4 to 1, where 1 is the approved pastel palette as supplied. Below 1 every colour the host
 * paints gets more saturated and a little darker, so it reads clearly on a dark terminal; the package's palettes are never edited.
 */
export const [shade, setShade] = createSignal(0.65)
export const dim = (color: RGBA) => {
  const depth = shade()
  if (depth >= 1) return color
  const [r, g, b] = [color.r, color.g, color.b]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const light = (max + min) / 2
  // Pull each channel away from the grey of the same lightness (more saturation), then darken a little.
  const grey = light
  const saturate = 1 + (1 - depth) * 1.5
  const darken = 0.7 + 0.3 * depth
  const channel = (value: number) => Math.min(1, Math.max(0, (grey + (value - grey) * saturate) * darken))
  return RGBA.fromValues(channel(r), channel(g), channel(b), color.a)
}
const panelColors = new Set(Object.values(THEMES).map(([panel]) => panel.toLowerCase()))

/** A cached hex to colour lookup; undefined is the panel colour, where nothing is drawn. */
export function colorOf() {
  const colors = new Map<string, RGBA | undefined>()
  let shaded = shade()
  return (hex: string) => {
    if (shaded !== shade()) {
      colors.clear()
      shaded = shade()
    }
    if (colors.has(hex)) return colors.get(hex)
    if (colors.size >= 256) colors.clear()
    const made = panelColors.has(hex.toLowerCase()) ? undefined : dim(RGBA.fromHex(hex))
    colors.set(hex, made)
    return made
  }
}

/**
 * The Ethereal V5.1 companion (`mountCompanion`) in a frame buffer. The snapshot it is given is the only thing it shows:
 * it never invents an event, and a session switch resets it.
 */
export function Companion(props: {
  sessionID: string
  snapshot: Snapshot | undefined
  settings: Partial<LiveSettings>
  width: number
  height: number
  visible?: boolean
  onSettings?: (settings: LiveSettings) => void
  onOpen?: (sessionID: string | undefined) => void
  onSelectChild?: (id: string) => void
  onError?: (error: unknown) => void
}) {
  let view: CompanionViewRenderable | undefined
  let handle: CompanionHandle | undefined
  let push: ((snapshot: Snapshot) => void) | undefined
  const instanceId = `cmp_${++visualInstanceSeq}`
  const color = colorOf()

  onMount(() => {
    const target = view!
    // The package's own adapter (openTuiCellSink) paints its panel colour and its labels; this one keeps only the sprite.
    // A sprite cell is a half block: ▀ is its top pixel in fg and its bottom pixel in bg. Anything else is a label.
    const sink = {
      getSize: () => ({ width: target.width, height: target.height }),
      setCell: (x: number, y: number, char: string, fg: string, bg: string) => paint(target, x, y, char, color(fg), color(bg)),
      requestRender: () => {
        perfTracker.recordVisualFrame("companion", undefined, instanceId)
        target.requestRender()
      },
    }
    const clampedSettings = (next: Partial<LiveSettings>): Partial<LiveSettings> => ({
      ...next,
      fps: clampVisualFps(next.fps),
    })
    handle = mountCompanion(
      {
        ...sink,
        subscribe(fn) {
          push = fn
          return () => (push = undefined)
        },
        saveSettings: (settings) => props.onSettings?.({ ...settings, fps: clampVisualFps(settings.fps) }),
        onOpenCompanion: (sessionID) => props.onOpen?.(sessionID),
        onSelectChild: (id) => props.onSelectChild?.(id),
        onError: (error) => props.onError?.(error),
      },
      { settings: clampedSettings(props.settings) },
    )
    target.resized = () => handle?.resize()
    handle.selectSession(props.sessionID)
    if (props.snapshot) push?.(props.snapshot)
  })

  createEffect(
    on(
      () => props.sessionID,
      (id) => handle?.selectSession(id),
      { defer: true },
    ),
  )
  createEffect(() => {
    const snapshot = props.snapshot
    if (snapshot && snapshot.sessionId === props.sessionID) push?.(snapshot)
  })
  createEffect(
    on(
      () => ({ ...props.settings, fps: clampVisualFps(props.settings.fps) }),
      (settings) => handle?.configure(settings),
      { defer: true },
    ),
  )
  createEffect(() => handle?.setVisible(props.visible ?? true))
  // The package only redraws cells that changed, so a new shade needs a full redraw.
  createEffect(on(shade, () => handle?.resize(), { defer: true }))
  onCleanup(() => {
    perfTracker.unregisterVisualSource("companion", instanceId)
    if (view) view.resized = undefined
    handle?.dispose()
    handle = undefined
  })

  return (
    <companion_view
      ref={(renderable: CompanionViewRenderable) => (view = renderable)}
      width={props.width}
      height={props.height}
      flexShrink={0}
      onMouseDown={(event: { x: number; y: number }) => handle?.activate(event.x - view!.screenX, event.y - view!.screenY)}
    />
  )
}

/**
 * One Ethereal helper (`enhancedChild`, the package's own child sprite) at a small size, in the bot theme nearest the
 * harness theme. Cells without a pixel stay transparent. It moves only while `moving` is set and motion is allowed.
 */
export function BotSprite(props: {
  skin: Skin
  role: string
  activity: Activity
  moving: boolean
  /** The harness theme; only its primary action colour is read, to pick the bot theme. */
  theme: { readonly background: { readonly action: { readonly primary: { readonly base: RGBA } } } }
  width?: number
  height?: number
}) {
  const width = () => props.width ?? 8
  const height = () => props.height ?? 5
  const instanceId = `bot_${++visualInstanceSeq}`
  // A memo, because a plugin's theme can only be read inside the component and the timer draws outside it.
  const accent = createMemo(() => props.theme.background.action.primary.base)
  let view: CompanionViewRenderable | undefined
  onCleanup(() => perfTracker.unregisterVisualSource("bot-sprite", instanceId))
  const draw = (seconds: number) => {
    const target = view
    if (!target) return
    const [r, g, b] = accent().toInts()
    const colors = palette(props.skin, props.activity, themeNear([r, g, b]), "Task-aware").map((hex) => dim(RGBA.fromHex(hex)))
    const pixels = enhancedChild(props.skin, props.activity, props.role, seconds)
    // The sprite is 16×18 pixels; each cell shows two stacked pixels, sampled to the size asked for.
    const at = (x: number, y: number) => pixels[Math.min(17, Math.floor(((y + 0.5) * 18) / (height() * 2))) * 16 + Math.min(15, Math.floor(((x + 0.5) * 16) / width()))] ?? 0
    for (let y = 0; y < height(); y++)
      for (let x = 0; x < width(); x++) {
        const top = at(x, y * 2)
        const bottom = at(x, y * 2 + 1)
        if (top && bottom) target.frameBuffer.setCell(x, y, "▀", colors[top]!, colors[bottom]!, 0)
        else if (top) target.frameBuffer.setCell(x, y, "▀", colors[top]!, clear, 0)
        else if (bottom) target.frameBuffer.setCell(x, y, "▄", colors[bottom]!, clear, 0)
        else target.frameBuffer.setCell(x, y, " ", clear, clear, 0)
      }
    if (seconds > 0) perfTracker.recordVisualFrame("bot-sprite", undefined, instanceId)
    target.requestRender()
  }
  createEffect(() => {
    // Read here so a change of pose, size or theme draws again.
    void [props.skin, props.role, props.activity, width(), height(), accent(), shade()]
    const start = Date.now()
    draw(0)
    if (!props.moving) return
    const timer = setInterval(() => draw((Date.now() - start) / 1000), BUDGETS.visualMinIntervalMs)
    onCleanup(() => clearInterval(timer))
  })
  return (
    <companion_view
      ref={(renderable: CompanionViewRenderable) => {
        view = renderable
        renderable.resized = () => draw(0)
      }}
      width={width()}
      height={height()}
      flexShrink={0}
    />
  )
}

/**
 * One of the Nexus motion studies (`composeBehavior`: the 30 behaviours, the 20 activities and the 8 experiments) for one
 * bot, sprite only, in the bot theme nearest the harness theme. It plays while `moving` is set.
 */
export function Behavior(props: {
  behavior: string
  skin: Skin
  level: number
  moving: boolean
  theme: { readonly background: { readonly action: { readonly primary: { readonly base: RGBA } } } }
  width: number
  height: number
}) {
  // A memo, because a plugin's theme can only be read inside the component and the timer draws outside it.
  const accent = createMemo(() => props.theme.background.action.primary.base)
  let view: CompanionViewRenderable | undefined
  const instanceId = `beh_${++visualInstanceSeq}`
  const color = colorOf()
  onCleanup(() => perfTracker.unregisterVisualSource("behavior", instanceId))
  const draw = (seconds: number) => {
    const target = view
    if (!target) return
    const [r, g, b] = accent().toInts()
    const frame = composeBehavior(
      { skin: props.skin, behavior: props.behavior, level: props.level, t: seconds, theme: themeNear([r, g, b]), reducedMotion: !props.moving },
      props.width,
      props.height,
    )
    frame.rows.forEach((row, y) => row.forEach((cell, x) => paint(target, x, y, cell.char, color(cell.fg), color(cell.bg))))
    if (seconds > 0) perfTracker.recordVisualFrame("behavior", undefined, instanceId)
    target.requestRender()
  }
  createEffect(() => {
    void [props.behavior, props.skin, props.level, props.width, props.height, accent(), shade()]
    const start = Date.now()
    draw(0)
    if (!props.moving) return
    const timer = setInterval(() => draw((Date.now() - start) / 1000), BUDGETS.visualMinIntervalMs)
    onCleanup(() => clearInterval(timer))
  })
  return (
    <companion_view
      ref={(renderable: CompanionViewRenderable) => {
        view = renderable
        renderable.resized = () => draw(0)
      }}
      width={props.width}
      height={props.height}
      flexShrink={0}
    />
  )
}
