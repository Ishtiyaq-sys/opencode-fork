import { Option, Schema } from "effect"

declare const OPENCODE_VERSION: string
declare const OPENCODE_CHANNEL: string
declare const OPENCODE_ARTIFACT: string
declare const OPENCODE_RELEASE_HIGHLIGHTS: string

// A source run carries its commit, so a background server started before newer commits reports a different version and
// the next client replaces it instead of quietly running old code. Uncommitted edits still need a manual restart.
const version = typeof OPENCODE_VERSION === "string" ? OPENCODE_VERSION : sourceVersion()

function sourceVersion() {
  const head = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { env: process.env, cwd: import.meta.dir, stderr: "ignore" })
  const commit = head.exitCode === 0 ? head.stdout.toString().trim() : ""
  return commit ? `local+${commit}` : "local"
}
const channel = typeof OPENCODE_CHANNEL === "string" ? OPENCODE_CHANNEL : "local"
const artifact = typeof OPENCODE_ARTIFACT === "string" ? OPENCODE_ARTIFACT : "cli"
// Stable release builds embed the release notes' Highlights; every other build has none.
const highlights =
  typeof OPENCODE_RELEASE_HIGHLIGHTS === "string"
    ? Option.getOrElse(
        Schema.decodeUnknownOption(
          Schema.fromJsonString(Schema.Array(Schema.Struct({ title: Schema.String, body: Schema.String }))),
        )(OPENCODE_RELEASE_HIGHLIGHTS),
        () => [],
      )
    : []

export {
  version as OPENCODE_VERSION,
  channel as OPENCODE_CHANNEL,
  artifact as OPENCODE_ARTIFACT,
  highlights as OPENCODE_HIGHLIGHTS,
}
export const OPENCODE_LOCAL = channel === "local"
