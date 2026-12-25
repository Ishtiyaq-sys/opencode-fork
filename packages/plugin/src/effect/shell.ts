import type { Hooks } from "./registration.js"

export interface ShellCreateBefore {
  command: string
  /** The Session that asked for the command, when one did. */
  readonly sessionID?: string
  cwd: string
  timeout: number
  shell: string
  env: Record<string, string | undefined>
}

export interface ShellHooks {
  readonly "create.before": ShellCreateBefore
}

export interface ShellDomain {
  readonly hook: Hooks<ShellHooks>
}
