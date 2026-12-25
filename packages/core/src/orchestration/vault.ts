export * as OrchestrationVault from "./vault.js"

import { createHash } from "crypto"
import path from "path"
import { Effect, Option, Schema } from "effect"
import { FSUtil } from "@opencode/util/fs-util"

export const Check = Schema.Union([
  Schema.Struct({ type: Schema.Literal("file-exists"), path: Schema.String }),
  Schema.Struct({ type: Schema.Literal("file-contains"), path: Schema.String, text: Schema.String }),
  Schema.Struct({ type: Schema.Literal("command"), run: Schema.String }),
]).annotate({ identifier: "OrchestrationVault.Check" })
export type Check = typeof Check.Type

/** One frozen benchmark task (`H1.5.1`): an input, the expected result as deterministic checks, and paths it must not touch. */
export const Task = Schema.Struct({
  id: Schema.String,
  domain: Schema.String,
  /** The kind of work the task stands for, so a baseline reports each kind with its own interval. */
  workload: Schema.optionalKey(Schema.Literals(["code", "non-git", "research", "hybrid", "navigation", "needle"])),
  mission: Schema.String,
  target: Schema.optionalKey(Schema.String),
  writeScope: Schema.optionalKey(Schema.Array(Schema.String)),
  checks: Schema.Array(Check).check(Schema.isMinLength(1)),
  protect: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Files written into the workdir before the run (a buggy source file, a test the agent must not touch). */
  setup: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
}).annotate({ identifier: "OrchestrationVault.Task" })
export type Task = typeof Task.Type

export class VaultTamperedError extends Schema.TaggedError<VaultTamperedError>()("OrchestrationVault.TamperedError", {
  message: Schema.String,
}) {}

export class VaultError extends Schema.TaggedError<VaultError>()("OrchestrationVault.Error", {
  message: Schema.String,
}) {}

const SEAL = "SEAL.json"
const decodeTask = Schema.decodeUnknownOption(Schema.fromJsonString(Task))
const decodeSeal = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ sha256: Schema.String })))

/** Writes the seal over every task file and makes the vault read-only to its owner (`H1.5.1.3`). */
export const seal = (vault: string) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const digest = yield* hash(vault)
    yield* fs.writeFileString(path.join(vault, SEAL), `${JSON.stringify({ sha256: digest }, null, 2)}\n`).pipe(orFail)
    const files = yield* taskFiles(vault)
    yield* Effect.forEach([...files, path.join(vault, SEAL)], (file) => fs.chmod(file, 0o444).pipe(orFail), {
      discard: true,
    })
    yield* Effect.forEach([path.join(vault, "tasks"), vault], (dir) => fs.chmod(dir, 0o555).pipe(orFail), {
      discard: true,
    })
    return digest
  })

/** Recomputes the seal; any added, removed or edited task file is tampering (`H1.5`). */
export const verify = (vault: string) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const stored = yield* fs.readFileStringSafe(path.join(vault, SEAL)).pipe(orFail)
    if (stored === undefined) return yield* new VaultTamperedError({ message: "The vault has no seal" })
    const expected = Option.getOrUndefined(decodeSeal(stored))?.sha256
    const actual = yield* hash(vault)
    if (expected !== actual)
      return yield* new VaultTamperedError({ message: `Seal ${expected} does not match ${actual}` })
    return actual
  })

/** Loads the frozen tasks, verifying the seal first. */
export const load = (vault: string) =>
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    yield* verify(vault)
    const files = yield* taskFiles(vault)
    return yield* Effect.forEach(files, (file) =>
      Effect.gen(function* () {
        const decoded = decodeTask(yield* fs.readFileString(file).pipe(orFail))
        if (Option.isNone(decoded)) return yield* new VaultError({ message: `Invalid task file ${file}` })
        return decoded.value
      }),
    )
  })

function taskFiles(vault: string) {
  return Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const dir = path.join(vault, "tasks")
    if (!(yield* fs.isDir(dir))) return []
    const names = yield* fs.readDirectory(dir).pipe(orFail)
    return names
      .filter((name) => name.endsWith(".json"))
      .toSorted()
      .map((name) => path.join(dir, name))
  })
}

function hash(vault: string) {
  return Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const files = yield* taskFiles(vault)
    const digest = createHash("sha256")
    yield* Effect.forEach(
      files,
      (file) =>
        fs.readFileString(file).pipe(
          orFail,
          Effect.map((content) => {
            digest.update(`${path.relative(vault, file)}\u0000${content}\u0000`)
          }),
        ),
      { discard: true },
    )
    return digest.digest("hex")
  })
}

function orFail<A, R>(effect: Effect.Effect<A, { readonly message: string }, R>) {
  return effect.pipe(Effect.mapError((error) => new VaultError({ message: error.message })))
}
