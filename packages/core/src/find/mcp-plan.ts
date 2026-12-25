export * as McpPlan from "./mcp-plan.js"

import type { FindAdapters } from "./adapters.js"

/**
 * `I3`: the config entry a registry listing asks for, worked out and not written. A package runs through its ecosystem's
 * launcher (`npx`, `uvx`), a remote entry is a URL. Anything else, such as a container image, is reported as unsupported
 * instead of guessed. Writing the entry belongs to the installer that shows the person an admit card first (`F6`).
 */
export type Config =
  | { readonly type: "local"; readonly command: ReadonlyArray<string> }
  | { readonly type: "remote"; readonly url: string }

export type Plan =
  | {
      readonly ok: true
      readonly name: string
      readonly config: Config
      /** Variables the server reads, for the person to fill in; their values are never part of the plan. */
      readonly environment: ReadonlyArray<string>
    }
  | { readonly ok: false; readonly name: string; readonly reason: string }

/** The short name a config key can use: the last path part of `io.github.user/server-name`. */
export const configName = (registryName: string) =>
  (registryName.split("/").at(-1) ?? registryName)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")

export const plan = (candidate: FindAdapters.Candidate): Plan => {
  const name = configName(candidate.name)
  if (candidate.kind !== "mcp" || candidate.mcp === undefined || name === "")
    return { ok: false, name: candidate.name, reason: "This is not an MCP registry entry." }
  const { package: pkg, remote, environment } = candidate.mcp
  if (pkg?.type === "npm")
    return {
      ok: true,
      name,
      config: {
        type: "local",
        command: ["npx", "-y", pkg.version ? `${pkg.identifier}@${pkg.version}` : pkg.identifier],
      },
      environment,
    }
  if (pkg?.type === "pypi")
    return {
      ok: true,
      name,
      config: { type: "local", command: ["uvx", pkg.version ? `${pkg.identifier}==${pkg.version}` : pkg.identifier] },
      environment,
    }
  if (remote && /^https:\/\//.test(remote.url))
    return { ok: true, name, config: { type: "remote", url: remote.url }, environment }
  return {
    ok: false,
    name: candidate.name,
    reason: pkg
      ? `Packages of type "${pkg.type}" are not installed automatically.`
      : "The entry lists no package and no secure remote address.",
  }
}
