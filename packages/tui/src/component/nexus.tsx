import { RGBA } from "@opentui/core"
import { createEffect, on, onCleanup, onMount } from "solid-js"
import {
  mountNexus,
  type Handle,
  type Hit,
  type Settings,
  type Snapshot,
} from "../../../../vendor/companion/ethereal-nexus/src/index.mjs"
import { colorOf, CompanionViewRenderable, paint, shade } from "./companion"
import { clampVisualFps, perfTracker } from "../util/perf-budget"

let nexusSeq = 0

const clear = RGBA.fromValues(0, 0, 0, 0)

/**
 * The Ethereal Nexus 2.1 workflow canvas in a frame buffer. The canvas itself is read-only: no `requestEdit` is given, so
 * every edit it offers is refused, never applied. The page around it changes the plan (`run-edit.ts`), and the canvas
 * shows the result once the run does.
 */
export function Nexus(props: {
  snapshot: Snapshot | undefined
  sessionID: string
  settings: Partial<Settings>
  width: number
  height: number
  onInspect?: (hit: Hit) => void
  onError?: (error: unknown) => void
  handle?: (handle: Handle | undefined) => void
}) {
  let view: CompanionViewRenderable | undefined
  let handle: Handle | undefined
  let push: ((snapshot: Snapshot) => void) | undefined
  const instanceId = `nx_${++nexusSeq}`
  const clampedSettings = (next: Partial<Settings>): Partial<Settings> => ({
    ...next,
    fps: clampVisualFps(next.fps),
  })

  onMount(() => {
    const target = view!
    // The package's adapter paints its own panel colour; here the panel stays transparent, so the canvas sits on the
    // harness background. Node labels keep their colours.
    const color = colorOf()
    const sink = {
      getSize: () => ({ width: target.width, height: target.height }),
      setCell: (x: number, y: number, char: string, fg: string, bg: string) => {
        if (char === "▀") return paint(target, x, y, char, color(fg), color(bg))
        // A blank shows only its background; any other character is a label in its own colour.
        target.frameBuffer.setCell(x, y, char, char === " " ? clear : (color(fg) ?? clear), color(bg) ?? clear, 0)
      },
      requestRender: () => {
        perfTracker.recordVisualFrame("nexus", undefined, instanceId)
        target.requestRender()
      },
    }
    handle = mountNexus(
      {
        ...sink,
        subscribe(fn) {
          push = fn
          return () => (push = undefined)
        },
        onInspect: (hit) => props.onInspect?.(hit),
        onError: (error) => props.onError?.(error),
      },
      { settings: clampedSettings(props.settings) },
    )
    target.resized = () => handle?.resize()
    handle.selectSession(props.sessionID)
    props.handle?.(handle)
    if (props.snapshot) push?.(props.snapshot)
  })

  createEffect(on(() => props.sessionID, (id) => handle?.selectSession(id), { defer: true }))
  createEffect(() => {
    const snapshot = props.snapshot
    if (snapshot) push?.(snapshot)
  })
  createEffect(
    on(
      () => clampedSettings(props.settings),
      (settings) => handle?.configure(settings),
      { defer: true },
    ),
  )
  createEffect(on(shade, () => handle?.resize(), { defer: true }))
  onCleanup(() => {
    perfTracker.unregisterVisualSource("nexus", instanceId)
    if (view) view.resized = undefined
    props.handle?.(undefined)
    handle?.dispose()
    handle = undefined
  })

  return (
    <companion_view
      ref={(renderable: CompanionViewRenderable) => (view = renderable)}
      width={props.width}
      height={props.height}
      flexShrink={0}
      onMouseDown={(event: { x: number; y: number }) => {
        const hit = handle?.inspect(event.x - view!.screenX, event.y - view!.screenY)
        if (hit) props.onInspect?.(hit)
      }}
    />
  )
}
