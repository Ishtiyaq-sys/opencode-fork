import { RendererControlState, type CliRenderer } from "@opentui/core"
import { osc94Progress, type Osc94State } from "../ui/motion-polish"

type TitleRenderer = Pick<CliRenderer, "isDestroyed" | "controlState" | "setTerminalTitle">

// OpenTUI rejects terminal control from suspend() until resume() completes, e.g. while $EDITOR runs.
export function setTerminalTitle(renderer: TitleRenderer, title: string) {
  if (renderer.isDestroyed || renderer.controlState === RendererControlState.EXPLICIT_SUSPENDED) return
  renderer.setTerminalTitle(title.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " "))
}

export function writeOsc94Progress(
  renderer: Pick<CliRenderer, "isDestroyed" | "controlState">,
  state: Osc94State,
  percent?: number,
  options?: {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly write?: (seq: string) => void
  },
) {
  if (renderer.isDestroyed || renderer.controlState === RendererControlState.EXPLICIT_SUSPENDED) return
  const seq = osc94Progress(state, percent, options?.env)
  if (!seq) return
  if (options?.write) {
    options.write(seq)
    return
  }
  if (process.stdout.isTTY) process.stdout.write(seq)
}

export function destroyRenderer(renderer: TitleRenderer & Pick<CliRenderer, "destroy">) {
  if (renderer.isDestroyed) return
  writeOsc94Progress(renderer, "clear")
  setTerminalTitle(renderer, "")
  renderer.destroy()
}
