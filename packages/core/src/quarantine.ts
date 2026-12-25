export * as Quarantine from "./quarantine.js"

import fs from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { HarnessFirewall } from "./harness/firewall.js"

/**
 * Runs an untrusted command (`CH-95`, a skill script or an unreviewed extension) in the strictest sandbox the harness has:
 * an empty environment, no network, a time limit, a throwaway home as the only folder it can write, and the person's
 * credentials hidden. Where that cannot be had, the command does not run.
 */
export interface Result {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  readonly timedOut: boolean
}

export interface Options {
  readonly timeoutMs?: number
  /** Variables to pass; the default environment is only a bare PATH. */
  readonly env?: Readonly<Record<string, string>>
}

const OUTPUT_LIMIT = 64_000

/** The sandbox has its own /tmp, so a script downloaded there is shown to it with the folder it came in. */
const inTmp = (argv: ReadonlyArray<string>) =>
  argv.map((item) => path.resolve("/", item)).filter((item) => item.startsWith("/tmp/")).map((item) => (path.dirname(item) === "/tmp" ? item : path.dirname(item)))

export const run = async (argv: ReadonlyArray<string>, options: Options = {}): Promise<Result> => {
  const home = await fs.mkdtemp(path.join(process.env.TMPDIR ?? os.tmpdir(), "quarantine-"))
  try {
    const program = await Effect.runPromise(HarnessFirewall.confineToFolders([home], argv, { chdir: home, network: false, readable: inTmp(argv) }))
    if ("refused" in program) throw new Error(program.refused)
    const child = Bun.spawn([...program.argv], {
      cwd: home,
      env: { PATH: "/usr/bin:/bin", HOME: home, TMPDIR: home, ...options.env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill("SIGKILL")
    }, options.timeoutMs ?? 30_000)
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    clearTimeout(timer)
    return {
      exitCode: timedOut ? null : exitCode,
      stdout: stdout.slice(0, OUTPUT_LIMIT),
      stderr: stderr.slice(0, OUTPUT_LIMIT),
      timedOut,
    }
  } finally {
    await fs.rm(home, { recursive: true, force: true })
  }
}
