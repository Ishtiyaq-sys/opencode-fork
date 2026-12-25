export * as ControlHalt from "./halt.js"

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { Control } from "@opencode/schema/control"
import { OrchestrationHome } from "../orchestration/home.js"

/**
 * The global halt a Stop-All leaves behind (`§9.3`): while it holds, the scheduler admits no background work and
 * automations do not fire, until the person resumes. It is a file in the harness home so it survives a restart, read once
 * and then kept in memory so the scheduler can ask on every admission without touching the disk.
 */
const file = () => path.join(OrchestrationHome.dir(), "control", "halt.json")

const read = (): Control.HaltState => {
  const text = (() => {
    // A missing or unreadable file means no halt.
    try {
      return readFileSync(file(), "utf8")
    } catch {
      return undefined
    }
  })()
  const parsed = (() => {
    if (!text) return undefined
    try {
      return JSON.parse(text) as Partial<Control.HaltState>
    } catch {
      return undefined
    }
  })()
  if (parsed?.halted !== true) return { halted: false }
  return {
    halted: true,
    ...(typeof parsed.since === "number" ? { since: parsed.since } : {}),
    ...(typeof parsed.reason === "string" ? { reason: parsed.reason } : {}),
  }
}

const memory: { home?: string; stamp?: string; state?: Control.HaltState } = {}

/** The file's change stamp: another process's halt or resume changes it, so every process sees it on its next check. */
const stamp = () => {
  const stat = statSync(file(), { throwIfNoEntry: false })
  return stat ? `${stat.mtimeMs}:${stat.size}:${stat.ino}` : "none"
}

/** The current halt, re-read whenever the file changes (one stat per check) or the harness home moves. */
export const current = (): Control.HaltState => {
  const home = OrchestrationHome.dir()
  const now = stamp()
  if (memory.home !== home || memory.stamp !== now || !memory.state) {
    memory.home = home
    memory.stamp = now
    memory.state = read()
  }
  return memory.state
}

export const halted = () => current().halted

const save = (state: Control.HaltState) => {
  mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 })
  const temporary = `${file()}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 })
  renameSync(temporary, file())
  memory.home = OrchestrationHome.dir()
  memory.stamp = stamp()
  memory.state = state
  return state
}

export const halt = (reason: string, now = Date.now()) => save({ halted: true, since: now, reason })

export const resume = () => save({ halted: false })
