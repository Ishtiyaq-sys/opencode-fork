import { Schema } from "effect"

export class InstallError extends Schema.TaggedError<InstallError>()("Find.InstallError", { message: Schema.String }) {}
