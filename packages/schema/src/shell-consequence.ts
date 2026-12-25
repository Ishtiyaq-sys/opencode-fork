export * as ShellConsequence from "./shell-consequence.js"

import { Schema } from "effect"

export const Risk = Schema.Literals(["low", "medium", "high"])
export type Risk = typeof Risk.Type

/** `none`: it cannot be taken back. `git`: version control can restore it. `nothing-changes`: it only reads. */
export const Undo = Schema.Literals(["none", "git", "nothing-changes"])
export type Undo = typeof Undo.Type

/** What a shell command will do, in words a person can judge, attached to its permission request (`U8`). */
export const Info = Schema.Struct({
  /** One plain sentence per command in the line. */
  steps: Schema.Array(Schema.Struct({ words: Schema.String, risk: Risk })),
  /** Files and folders the commands name. */
  paths: Schema.Array(Schema.String),
  undo: Undo,
  risk: Risk,
})
export type Info = typeof Info.Type

/** The request's metadata is untrusted JSON from the server; a missing or malformed value shows no card. */
export const read = (metadata: unknown): Info | undefined => {
  const value = (metadata as { readonly consequence?: unknown } | undefined)?.consequence
  const decoded = Schema.decodeUnknownOption(Info)(value)
  return decoded._tag === "Some" ? decoded.value : undefined
}
