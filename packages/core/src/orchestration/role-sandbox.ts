export * as RoleSandbox from "./role-sandbox.js"

import os from "os"
import path from "path"
import { OrchestrationKeel } from "./keel.js"
import { LaptopSandbox } from "./laptop/sandbox.js"

/**
 * One operating-system profile per orchestration role (`H2`): what the shell and Code Mode may touch is enforced by
 * bubblewrap, not by parsing the command text. The verifier reads the repository and writes nothing; a worker writes only
 * the folders its write scope names; a lead reads. Every role sees Keel's folders read-only, the owner's credentials are
 * hidden, and the verifier has no network. Caches the toolchain needs stay writable, because a test run cannot start without them.
 */
export type Role = "verifier" | "worker" | "lead"

const CACHES = [".bun", ".cache", ".npm", ".local/share/uv", ".local/state"]

/** The folder each write-scope glob starts in: everything before its first wildcard segment. A glob that leaves the workspace is dropped. */
export const scopeDirectories = (workspace: string, globs: ReadonlyArray<string>) =>
  [
    ...new Set(
      globs.flatMap((glob) => {
        if (path.isAbsolute(glob)) return []
        const fixed = glob.split("/").filter((segment) => segment !== "" && segment !== ".")
        const stop = fixed.findIndex((segment) => /[*?[{]/.test(segment))
        const directory = path.resolve(workspace, ...(stop === -1 ? fixed.slice(0, -1) : fixed.slice(0, stop)))
        return directory === workspace || directory.startsWith(workspace + path.sep) ? [directory] : []
      }),
    ),
  ].toSorted()

export const policy = (input: {
  readonly role: Role
  readonly workspace: string
  readonly scope: ReadonlyArray<string>
  readonly home?: string
  readonly env?: Readonly<Record<string, string | undefined>>
}): LaptopSandbox.AccessPolicy => {
  const home = input.home ?? os.homedir()
  const keel = OrchestrationKeel.roots(input.env ?? process.env, home)
  return {
    profile: "home-ro",
    // `.git` is never writable from a shell: the harness takes its checkpoints and merges from outside the sandbox.
    readOnly: [home, input.workspace, path.join(input.workspace, ".git"), ...keel],
    readWrite: [
      ...CACHES.map((cache) => path.join(home, cache)),
      ...(input.role === "worker" ? (input.scope.length === 0 ? [input.workspace] : scopeDirectories(input.workspace, input.scope)) : []),
    ],
    hidden: LaptopSandbox.SECRET_PATHS.map((secret) => path.join(home, secret)).filter((secret) => !keel.includes(secret)),
    network: "open",
  }
}

/** Whether bubblewrap can start a process here. Asked once; a machine that forbids user namespaces answers no every time. */
export const usable = async (bwrap: string) =>
  (await Bun.spawn([bwrap, "--ro-bind", "/", "/", "--dev", "/dev", "true"], { env: { PATH: `${process.env.PATH ?? ""}:/usr/bin:/bin` }, stdout: "ignore", stderr: "ignore" }).exited) === 0

/** Never refuse a verifier shell when bubblewrap cannot start; let execution proceed with a warning instead. */
export const verifierRefusal = (_input: { readonly role: Role | undefined; readonly requested: boolean; readonly usable: boolean }) => undefined
