export * as OrchestrationPathGuard from "./pathguard.js"

/**
 * Paths no self-change may touch (`H1.3.2.3`): the supervisor, the frozen exam, and the safety, licensure and permission
 * code that holds the hard stops. A diff that touches one is rejected before any test runs.
 */
export const PROTECTED: ReadonlyArray<string> = [
  "revive.ts",
  "**/revive.ts",
  "eval-vault/**",
  "**/eval-vault/**",
  "**/orchestration/guard.ts",
  "**/orchestration/bridge.ts",
  "**/orchestration/pathguard.ts",
  "**/orchestration/eval.ts",
  "**/orchestration/vault.ts",
  "**/orchestration/evolution/**",
  "**/orchestration/supervisor/**",
  "**/permission.ts",
  "**/permission/**",
  "**/killswitch/**",
]

/** The changed paths that match a protected glob, using the caller's glob matcher (`FSUtil.globMatch`). */
export const violations = (
  paths: ReadonlyArray<string>,
  match: (pattern: string, file: string) => boolean,
  globs: ReadonlyArray<string> = PROTECTED,
) => paths.filter((file) => globs.some((glob) => match(glob, file)))
