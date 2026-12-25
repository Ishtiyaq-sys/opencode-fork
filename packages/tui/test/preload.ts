import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { NativeError, NativeStatus, OptimizedBuffer } from "@opentui/core"

// Tests set feature flags through the TUI config; a developer's OPENCODE_FLAGS, such as `all`, would override them.
delete process.env.OPENCODE_FLAGS
// A suite started without a terminal (`/evolve`, CI) has no TERM, and the bot is then drawn as plain text.
process.env.TERM ??= "xterm-256color"

// Pages remember their last view in the state folder, which must not be the person's own.
process.env.XDG_STATE_HOME = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "opencode-tui-state-"))

// Workaround: OpenTUI's test renderer can read a frame while the native writer is still flushing
// output, which throws OutputBusy until the event loop runs. Frame reads poll, so fall back to the
// last frame read from the buffer. Remove once captureCharFrame waits for output idle upstream.
const frames = new WeakMap<OptimizedBuffer, Uint8Array>()
const getRealCharBytes = OptimizedBuffer.prototype.getRealCharBytes
OptimizedBuffer.prototype.getRealCharBytes = function (addLineBreaks) {
  try {
    const bytes = getRealCharBytes.call(this, addLineBreaks)
    frames.set(this, bytes)
    return bytes
  } catch (error) {
    if (!(error instanceof NativeError) || error.status !== NativeStatus.OutputBusy) throw error
    return frames.get(this) ?? new Uint8Array()
  }
}
const spans = new WeakMap<OptimizedBuffer, ReturnType<OptimizedBuffer["getSpanLines"]>>()
const getSpanLines = OptimizedBuffer.prototype.getSpanLines
OptimizedBuffer.prototype.getSpanLines = function () {
  try {
    const lines = getSpanLines.call(this)
    spans.set(this, lines)
    return lines
  } catch (error) {
    if (!(error instanceof NativeError) || error.status !== NativeStatus.OutputBusy) throw error
    return spans.get(this) ?? []
  }
}
