export * as VerifierOffice from "./office.js"

import { execFile } from "child_process"
import fs from "fs/promises"
import path from "path"
import { Effect } from "effect"
import { Global } from "@opencode/util/global"
import { CapabilityRuntime } from "../capability-runtime.js"

const TIMEOUT_MS = 120_000

// LibreOffice normally trusts the values another program stored in an xlsx; 0 is "always recalculate".
const RECALCULATE = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>0</value></prop></item></oor:items>
`

export const exec = (command: string, args: ReadonlyArray<string>) =>
  Effect.callback<{ readonly ok: boolean; readonly stdout: string; readonly error: string }>((resume) => {
    const child = execFile(command, [...args], { timeout: TIMEOUT_MS, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
      resume(Effect.succeed({ ok: !error, stdout, error: stderr.trim().split("\n")[0] || (error?.message ?? "") })),
    )
    return Effect.sync(() => child.kill())
  })

/** Runs `use` with a private folder. It is under the cache folder, not `/tmp`: a Flatpak LibreOffice cannot see the host's `/tmp`. */
export const scratch = <A>(use: (directory: string) => Effect.Effect<A>) =>
  Effect.acquireUseRelease(
    Effect.promise(async () => {
      await fs.mkdir(path.join(Global.Path.cache, "verify"), { recursive: true })
      return fs.mkdtemp(path.join(Global.Path.cache, "verify", "run-"))
    }),
    use,
    (directory) => Effect.promise(() => fs.rm(directory, { recursive: true, force: true })),
  )

export type Converted = { readonly file: string } | { readonly unavailable: string } | { readonly failed: string }

/** Converts a copy of an office file, every formula recalculated. The original is never opened by LibreOffice, so it gets no lock file. */
export const convert = (file: string, format: "pdf" | "xlsx", directory: string): Effect.Effect<Converted> =>
  Effect.gen(function* () {
    const office = CapabilityRuntime.locate("libreoffice")
    if (!office) return { unavailable: "LibreOffice is not installed" }
    const input = path.join(directory, `input${path.extname(file).toLowerCase()}`)
    yield* Effect.promise(async () => {
      await fs.mkdir(path.join(directory, "profile", "user"), { recursive: true })
      await Bun.write(path.join(directory, "profile", "user", "registrymodifications.xcu"), RECALCULATE)
      await fs.copyFile(file, input)
    })
    const ran = yield* exec(office.path, [
      `-env:UserInstallation=file://${path.join(directory, "profile")}`,
      "--headless",
      "--norestore",
      "--convert-to",
      format,
      "--outdir",
      path.join(directory, "out"),
      input,
    ])
    const output = path.join(directory, "out", `input.${format}`)
    // LibreOffice exits 0 when it cannot load a file, so the output is the only proof.
    if (yield* Effect.promise(() => Bun.file(output).exists())) return { file: output }
    return { failed: ran.error || "LibreOffice produced no output" }
  })
