export * as ExtensionUpdate from "./extension-update.js"

/**
 * Whether an update of an installed extension may be applied without a card (`E4`, the safe-update rule). Every condition
 * must hold; the first one that fails is named so the card can say why. Widening a grant, a new write tool, host, variable,
 * install script or binary, or any changed definition of a tool already granted is never automatic.
 */
export interface Snapshot {
  readonly publisher: string
  /** Every tool with the hash of its definition (name, description, schemas) and whether it can change anything. */
  readonly tools: Readonly<Record<string, { readonly hash: string; readonly write: boolean }>>
  /** Tools the person has granted. */
  readonly granted: ReadonlyArray<string>
  readonly hosts: ReadonlyArray<string>
  readonly env: ReadonlyArray<string>
  readonly permissions: ReadonlyArray<string>
  readonly installScripts: ReadonlyArray<string>
  readonly binaries: ReadonlyArray<string>
  /** Dependencies as `name@exact-version`. */
  readonly dependencies: ReadonlyArray<string>
}

export interface Context {
  /** How long ago the new release was published. */
  readonly releaseAgeMs: number
  readonly quarantineMs: number
  /** The vault trial of the new version against the old one. */
  readonly trial: { readonly ran: boolean; readonly regressed: boolean }
  /** The previous version is still on disk, so the update can be undone. */
  readonly previousKept: boolean
}

export type Decision = { readonly auto: true } | { readonly auto: false; readonly reasons: ReadonlyArray<string> }

const added = (before: ReadonlyArray<string>, after: ReadonlyArray<string>) => after.filter((item) => !before.includes(item))
const pinned = (dependency: string) => /@\d[^@]*$/.test(dependency) && !/[\^~*xX]|latest/.test(dependency.split("@").at(-1) ?? "")

export function decide(before: Snapshot, after: Snapshot, context: Context): Decision {
  const reasons = [
    ...(before.publisher === after.publisher ? [] : [`the publisher changed from ${before.publisher} to ${after.publisher}`]),
    ...before.granted
      .filter((tool) => after.tools[tool] !== undefined && after.tools[tool].hash !== before.tools[tool]?.hash)
      .map((tool) => `the definition of the granted tool ${tool} changed`),
    ...before.granted.filter((tool) => after.tools[tool] === undefined).map((tool) => `the granted tool ${tool} is gone`),
    ...Object.entries(after.tools)
      .filter(([name, tool]) => before.tools[name] === undefined && tool.write)
      .map(([name]) => `a new write tool ${name}`),
    ...added(before.hosts, after.hosts).map((host) => `a new host ${host}`),
    ...added(before.env, after.env).map((name) => `a new environment variable ${name}`),
    ...added(before.permissions, after.permissions).map((permission) => `a new permission ${permission}`),
    ...added(before.installScripts, after.installScripts).map((script) => `a new install script ${script}`),
    ...added(before.binaries, after.binaries).map((binary) => `a new binary ${binary}`),
    ...added(before.dependencies, after.dependencies)
      .filter((dependency) => !pinned(dependency))
      .map((dependency) => `the dependency ${dependency} is not pinned to an exact version`),
    ...(context.releaseAgeMs < context.quarantineMs ? ["the release is younger than the quarantine period"] : []),
    ...(!context.trial.ran ? ["no vault trial of the new version was run"] : context.trial.regressed ? ["the vault trial regressed"] : []),
    ...(context.previousKept ? [] : ["the previous version is not kept, so the update cannot be undone"]),
  ]
  return reasons.length === 0 ? { auto: true } : { auto: false, reasons }
}
