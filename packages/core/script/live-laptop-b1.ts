#!/usr/bin/env bun
/**
 * Live check for B1 (EIS input into the nested KWin). Run on the KDE desktop, outside any sandbox:
 *   bun script/live-laptop-b1.ts (from packages/core)
 * Starts a hidden nested KWin, opens two kdialogs inside it, closes the first with an EIS pointer click on its
 * button and the second with an EIS Enter key, and checks each dialog process exited. Your own pointer and
 * windows are never targeted: every event goes over the nested KWin's private bus.
 */
import { mkdtemp, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { LaptopEis } from "../src/orchestration/laptop/eis.ts"
import { LaptopInput } from "../src/orchestration/laptop/input.ts"
import { LaptopVirtual } from "../src/orchestration/laptop/virtual.ts"
import { LaptopVision } from "../src/orchestration/laptop/vision.ts"
import { LaptopWait } from "../src/orchestration/laptop/wait.ts"

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const exited = (pid: number) =>
  LaptopWait.waitUntil(() => Effect.sync(() => (alive(pid) ? undefined : true)), { timeoutMs: 5000, intervalMs: 100 })

// Moves the dialog to the top-left corner without decorations, so AT-SPI's window-relative bounds are screen points.
const pinToCorner = (caption: string) =>
  Effect.gen(function* () {
    const dir = yield* Effect.promise(() => mkdtemp(path.join(os.tmpdir(), "opencode-b1-")))
    const file = path.join(dir, "pin.js")
    yield* Effect.promise(() =>
      writeFile(
        file,
        `for (const w of workspace.windowList()) { if (w.caption.indexOf(${JSON.stringify(caption)}) >= 0) { w.noBorder = true; w.frameGeometry = { x: 0, y: 0, width: w.frameGeometry.width, height: w.frameGeometry.height } } }\n`,
      ),
    )
    const kwin = ["--session", "--dest", "org.kde.KWin"]
    const loaded = yield* LaptopVision.exec("gdbus", ["call", ...kwin, "-o", "/Scripting", "-m", "org.kde.kwin.Scripting.loadScript", file, "b1pin"])
    const id = /(\d+)/.exec(loaded)?.[1]
    yield* LaptopVision.exec("gdbus", ["call", ...kwin, "-o", `/Scripting/Script${id}`, "-m", "org.kde.kwin.Script.run"])
    yield* Effect.sleep("300 millis")
    yield* LaptopVision.exec("gdbus", ["call", ...kwin, "-o", "/Scripting", "-m", "org.kde.kwin.Scripting.unloadScript", "b1pin"]).pipe(Effect.ignore)
    yield* Effect.promise(() => rm(dir, { recursive: true, force: true }))
  })

const main = Effect.gen(function* () {
  const display = yield* LaptopVirtual.start({ backend: "kwin", size: "800x600" })
  const inDisplay = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.provideService(LaptopVision.DisplayEnv, display.env))
  if (!LaptopEis.ready(display.env)) return yield* Effect.fail(new Error("nested display is not EIS-ready (no private bus or no libei)"))

  const first = yield* LaptopVirtual.launchIn(display, "kdialog", ["--title", "B1 pointer", "--msgbox", "EIS pointer check"])
  const button = yield* inDisplay(LaptopWait.waitForElement("kdialog", "button", "OK", { timeoutMs: 10000, depth: 14 }))
  if (!button.met || !button.value.bounds) return yield* Effect.fail(new Error("OK button not found over AT-SPI"))
  yield* inDisplay(pinToCorner("B1 pointer"))
  const again = yield* inDisplay(LaptopWait.waitForElement("kdialog", "button", "OK", { timeoutMs: 5000, depth: 14 }))
  const bounds = again.met && again.value.bounds ? again.value.bounds : button.value.bounds
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height / 2
  const pointerDriver = yield* inDisplay(LaptopInput.perform({ kind: "click", x, y }))
  const pointerClosed = yield* exited(first)
  console.log(`pointer: driver=${pointerDriver} click=(${x},${y}) dialog closed=${pointerClosed.met}`)

  const second = yield* LaptopVirtual.launchIn(display, "kdialog", ["--title", "B1 keyboard", "--msgbox", "EIS keyboard check"])
  yield* inDisplay(LaptopWait.waitForElement("kdialog", "button", "OK", { timeoutMs: 10000, depth: 14 }))
  const keyDriver = yield* inDisplay(LaptopInput.perform({ kind: "hotkey", keys: "enter" }))
  const keyClosed = yield* exited(second)
  console.log(`keyboard: driver=${keyDriver} dialog closed=${keyClosed.met}`)

  if (pointerDriver !== "eis" || keyDriver !== "eis" || !pointerClosed.met || !keyClosed.met) {
    return yield* Effect.fail(new Error("B1 live check failed"))
  }
  console.log("B1 live check passed")
})

Effect.runPromise(Effect.scoped(main)).catch((error) => {
  console.error(String(error))
  process.exitCode = 1
})
