import { describe, expect, test } from "bun:test"
import { ShellResult } from "@opencode/core/shell/result"
import { Shell } from "@opencode/schema/shell"

const info = (status: Shell.Status): Shell.Info => ({
  id: Shell.ID.make("sh_result"),
  status,
  command: "work",
  cwd: "/tmp",
  shell: "/bin/sh",
  file: "/tmp/sh_result.out",
  metadata: {},
  time: { started: 0, completed: 1 },
})

describe("ShellResult.interrupted", () => {
  test("names the output file and the shell even when the output fits", () => {
    expect(
      ShellResult.interrupted({ info: info("killed"), capture: { output: "partial\n", truncated: false } }),
    ).toEqual({
      output: "partial",
      notice: "[full output saved to /tmp/sh_result.out]\n\nCommand interrupted by the user (shell ID: sh_result).",
      message:
        "partial\n\n[full output saved to /tmp/sh_result.out]\n\nCommand interrupted by the user (shell ID: sh_result).",
    })
  })

  test("keeps a truncated tail's own notice", () => {
    const output = "tail\n\n[showing lines 9-10 of 10; full output saved to /tmp/sh_result.out]"
    expect(ShellResult.interrupted({ info: info("killed"), capture: { output, truncated: true } })).toEqual({
      output,
      notice: "Command interrupted by the user (shell ID: sh_result).",
      message: `${output}\n\nCommand interrupted by the user (shell ID: sh_result).`,
    })
  })

  test("says once that there was no output, and that a command still stopping is not done", () => {
    expect(
      ShellResult.interrupted({ info: info("running"), capture: { output: "", truncated: false } }),
    ).toEqual({
      output: "",
      notice:
        "[no output; output file: /tmp/sh_result.out]\n\nCommand interrupted by the user (shell ID: sh_result); it is still being stopped.",
      message:
        "[no output; output file: /tmp/sh_result.out]\n\nCommand interrupted by the user (shell ID: sh_result); it is still being stopped.",
    })
  })
})

describe("ShellResult.output", () => {
  test("reports a command killed without an exit code or signal of its own", () => {
    const lost = ShellResult.output({
      info: info("killed"),
      capture: { output: "partial\n", truncated: false, killed: "Command was killed: the process daemon stopped" },
    })
    expect(ShellResult.notice(lost)).toBe("Command was killed: the process daemon stopped")
    expect(ShellResult.metadata(lost)).toMatchObject({ killed: true })
  })

  test("keeps a removed command's result unchanged", () => {
    const removed = ShellResult.output({ info: info("killed"), capture: undefined })
    expect(removed).toEqual({ output: ShellResult.unavailable.output, truncated: false })
    expect(ShellResult.notice(removed)).toBeUndefined()
  })
})

describe("ShellResult.digest", () => {
  const numbered = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`)
  const file = "/tmp/sh_result.out"

  test("short output is untouched", () => {
    const result = { output: numbered(80).join("\n"), truncated: false, exit: 0 }
    expect(ShellResult.digest(result, file)).toBe(result)
  })

  test("a passing noisy command shows its last 20 lines and where the rest is", () => {
    const digest = ShellResult.digest({ output: numbered(2000).join("\n"), truncated: false, exit: 0 }, file)
    const lines = digest.output.split("\n")
    expect(lines[0]).toBe(`[2000 lines of output; showing the last 20 lines; full output saved to ${file}]`)
    expect(lines.slice(1)).toEqual(numbered(2000).slice(-20))
    expect(digest.outputPath).toBe(file)
    // 2,000 lines became 21: 98.95% fewer lines reach the model.
    expect(lines.length).toBe(21)
  })

  test("a listing is shown whole, because its start is as much the answer as its end", () => {
    const result = { output: numbered(300).join("\n"), truncated: false, exit: 0 }
    const whole = (command: string) => ShellResult.digest(result, file, command) === result
    expect(["ls -la /home/me", "cd src && rg -n 'a | bun test' .", "find . -name '*.ts' | head -200", "git log --oneline"].map(whole)).toEqual(Array(4).fill(true))
    expect(["bun test", "ls && bun test", "cat a.txt | node build.js", ""].map(whole)).toEqual(Array(4).fill(false))
  })

  test("a failing command shows the lines that say what failed, at most 40, not the noise around them", () => {
    const noise = numbered(300)
    const output = [...noise.slice(0, 100), "(fail) adds > rejects blanks", "error: expect(received).toBe(expected)", "      at /repo/a.test.ts:12:5", ...noise.slice(100)].join("\n")
    const digest = ShellResult.digest({ output, truncated: false, exit: 1 }, file)
    expect(digest.output).toContain("3 of 3 failure lines")
    expect(digest.output).toContain("(fail) adds > rejects blanks")
    expect(digest.output).toContain("at /repo/a.test.ts:12:5")
    expect(digest.output).not.toContain("line 5\n")
    const many = Array.from({ length: 300 }, (_, index) => `FAIL case ${index}`).join("\n")
    expect(ShellResult.digest({ output: many, truncated: false, exit: 1 }, file).output.split("\n").length).toBe(41)
  })

  test("a failure with no recognisable error line falls back to the last 40 lines", () => {
    const digest = ShellResult.digest({ output: numbered(200).join("\n"), truncated: false, exit: 2 }, file)
    expect(digest.output.split("\n").slice(1)).toEqual(numbered(200).slice(-40))
  })
})

describe("ShellResult.digest of output the shell already cut", () => {
  test("counts the command's real total from the shell's note and replaces the note", () => {
    const tail = Array.from({ length: 2000 }, (_, index) => `line ${index + 501}`).join("\n")
    const output = `${tail}\n\n[showing lines 501-2500 of 2500; full output saved to /tmp/sh_result.out]`
    const digest = ShellResult.digest({ output, truncated: true, exit: 0 }, "/tmp/sh_result.out")
    const lines = digest.output.split("\n")
    expect(lines[0]).toBe("[2500 lines of output; showing the last 20 lines; full output saved to /tmp/sh_result.out]")
    expect(lines.at(-1)).toBe("line 2500")
    expect(lines).toHaveLength(21)
  })
})
