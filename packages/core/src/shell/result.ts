export * as ShellResult from "./result.js"

import os from "os"
import type { Shell } from "@opencode/schema/shell"
import { BackgroundResult } from "../session/background-result.js"

export type Result = {
  info: Shell.Info
  // `killed` says why a command was killed when no exit code or signal of its own tells, e.g. the process daemon stopped.
  capture: { output: string; truncated: boolean; killed?: string } | undefined
}

type Output = { output: string; truncated: boolean; exit?: number; signal?: string; timeout?: boolean; killed?: string }

/** What the model reads for a command that printed nothing; the output itself stays empty. A failed exit has its own notice. */
export const noOutput = (exit?: number) => (exit === 0 ? "(no output, exit code 0)" : "(no output)")

const missing = "Shell command output is no longer available."
export const unavailable: Shell.Output = {
  output: missing,
  cursor: Buffer.byteLength(missing),
  size: Buffer.byteLength(missing),
  truncated: false,
}

export function output(result: Result): Output {
  return {
    output: result.capture?.output ?? unavailable.output,
    truncated: result.capture?.truncated ?? false,
    ...(result.info.exit !== undefined ? { exit: result.info.exit } : {}),
    ...(result.info.signal !== undefined ? { signal: result.info.signal } : {}),
    ...(result.info.status === "timeout" ? { timeout: true } : {}),
    ...(result.capture?.killed !== undefined ? { killed: result.capture.killed } : {}),
  }
}

/** Over this many lines of output the model gets a digest and the full output stays in the file. */
export const DIGEST_ABOVE = 80
export const TAIL_LINES = 20
export const FAILURE_LINES = 40

// What a failing command's output is searched for: failed tests, errors, and the stack frames that follow them.
const FAILURE = /\(fail\)|\bFAIL(ED)?\b|\b(Syntax|Type|Reference|Range|Assertion)?Error\b|\berror:|\bpanic\b|Traceback|^\s+at\s.+:\d+/

const LOOKUPS = new Set(["ls", "find", "fd", "tree", "cat", "head", "tail", "grep", "rg", "sed", "awk", "jq", "git", "stat", "du", "df", "ps", "sort", "uniq", "cut", "wc", "echo", "printf", "cd", "pwd", "true", "bat", "eza", "column", "nl"])
const isLookup = (command: string) => {
  const programs = command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "_").split(/&&|\|\||[;|\n]/).map((part) => part.trim().split(/\s+/)[0] ?? "").filter((word) => word !== "")
  return programs.length > 0 && programs.every((program) => LOOKUPS.has(program))
}

/**
 * The check digest: a command that printed a lot (and so would flood the conversation) is shown as its last lines when it
 * passed, or as the lines that say what failed when it did not. Nothing is lost; the full output is in `file`.
 */
export function digest(result: Output, file: string, command = ""): Output & { outputPath?: string } {
  // A listing or a file that was asked for is the answer: its last 20 lines sent the model back for the rest, again and again.
  if (result.exit === 0 && isLookup(command)) return result
  // Output the shell already cut carries its own note, between the kept start and end (`[lines 3-2481 of 2500 cut (…); …]`)
  // or at the end (`[showing lines 501-2500 of 2500; …]`). The digest replaces that note, and counts the command's real
  // total from it rather than the lines that survived the cut.
  const note = result.truncated
    ? /\n*\[(?:(?:part of )?lines? [\d-]+ of (\d+) cut|showing [^\]]*?of (\d+))[^\]]*\]\n*/.exec(result.output)
    : null
  const body = note
    ? result.output.slice(0, note.index) + (note[1] ? "\n" : "") + result.output.slice(note.index + note[0].length)
    : result.output
  const lines = body.replace(/\n$/, "").split("\n")
  if (lines.length <= DIGEST_ABOVE) return result
  const total = note ? Number(note[1] ?? note[2]) : lines.length
  const passed = result.exit === 0 && result.signal === undefined && !result.timeout && result.killed === undefined
  const matched = lines.flatMap((line, index) => (FAILURE.test(line) ? [index] : []))
  const shown = passed ? lines.slice(-TAIL_LINES) : (matched.length > 0 ? matched.slice(0, FAILURE_LINES).map((index) => lines[index]!) : lines.slice(-FAILURE_LINES))
  const what = passed ? `the last ${shown.length} lines` : matched.length > 0 ? `${shown.length} of ${matched.length} failure lines` : `the last ${shown.length} lines`
  return { ...result, output: `[${total} lines of output; showing ${what}; full output saved to ${file}]\n${shown.join("\n")}`, outputPath: file }
}

// What the model gets for a command stopped because the user interrupted its call (`message`): the output so far,
// where the full output is, and the shell ID, even when the output fits (which `output` leaves unsaid). `output` and
// `notice` are its two parts, so a renderer can show the output like a finished call's, then the notice.
export function interrupted(result: Result) {
  const capture = result.capture
  const stopping = result.info.status === "running" ? "; it is still being stopped" : ""
  const stopped = `Command interrupted by the user (shell ID: ${result.info.id})${stopping}.`
  const [output, notice] = !capture
    ? [unavailable.output, stopped]
    : capture.truncated
      ? [capture.output, stopped]
      : capture.output === ""
        ? ["", `[no output; output file: ${result.info.file}]\n\n${stopped}`]
        : [capture.output.replace(/\n$/, ""), `[full output saved to ${result.info.file}]\n\n${stopped}`]
  return { output, notice, message: output ? `${output}\n\n${notice}` : notice }
}

export function notice(output: Pick<Output, "exit" | "signal" | "timeout" | "killed">, timeout?: number) {
  if (output.killed !== undefined) return output.killed
  if (output.timeout)
    return `Command timed out${timeout ? ` after ${timeout / 1_000} seconds` : ""}. If it needs longer and isn't waiting for input, rerun with a larger timeout.\nExit code: ${exitCode(output)}`
  if (output.signal !== undefined || (output.exit !== undefined && output.exit !== 0))
    return `Exit code: ${exitCode(output)}`
}

// A signal reads as the shell's 128 + signal number convention, followed by its name.
function exitCode(output: Pick<Output, "exit" | "signal">) {
  if (output.exit !== undefined) return output.exit
  const signal = output.signal === undefined ? undefined : os.constants.signals[output.signal as NodeJS.Signals]
  return signal === undefined ? "unknown" : `${128 + signal} (${output.signal})`
}

export function metadata(output: Output) {
  return {
    truncated: output.truncated,
    ...(output.exit !== undefined ? { exit: output.exit } : {}),
    ...(output.signal !== undefined ? { signal: output.signal } : {}),
    ...(output.timeout !== undefined ? { timeout: output.timeout } : {}),
    ...(output.killed !== undefined ? { killed: true } : {}),
  }
}

// A command can print text that looks like an exit notice. Keep the boundary
// between the command's own text and the notice the shell appended.
function backgroundMetadata(output: Output) {
  return { outputLength: (output.output || noOutput(output.exit)).length }
}

export function notification(input: {
  shellID: string
  jobID?: string
  command: string
  state: "completed" | "cancelled" | "error"
  text: string
  output?: Output
}) {
  return {
    text: BackgroundResult.render(
      `kind="shell" id="${input.jobID ?? input.shellID}" state="${input.state}" command="${input.command}"`,
      input.text,
    ),
    metadata: {
      source: "shell",
      shellID: input.shellID,
      ...(input.jobID !== undefined ? { jobID: input.jobID } : {}),
      state: input.state,
      ...(input.output ? metadata(input.output) : {}),
      ...(input.jobID !== undefined && input.output ? backgroundMetadata(input.output) : {}),
    },
  }
}

export function userNotification(result: Result) {
  const captured = output(result)
  const status =
    result.info.status === "killed"
      ? "Cancelled"
      : captured.exit === 0
        ? undefined
        : (notice(captured) ?? "Exit code: unknown")
  const message = notification({
    shellID: result.info.id,
    command: result.info.command,
    state: result.info.status === "killed" ? "cancelled" : "completed",
    text: [captured.output || noOutput(captured.exit), status].filter((item) => item !== undefined && item !== "").join("\n\n"),
    output: captured,
  })
  return { ...message, text: `The following shell command was executed by the user:\n${message.text}` }
}
