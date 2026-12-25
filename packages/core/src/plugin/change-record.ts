export * as ChangeRecordPlugin from "./change-record.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { ChangeRecord } from "../change/record.js"
import { Flag } from "../flag.js"
import { Session } from "../session.js"

// `Y12`: a Code Mode program is one `execute` call that may write through its inner tools or through `Bun` and `path`. The
// outer call is bracketed once and covers all of it; its inner calls (`codemode: true`) are skipped so a change is not recorded twice.
const brackets = (event: { readonly tool: string; readonly codemode: boolean }) =>
  !event.codemode && (event.tool === "execute" || ChangeRecord.WRITING_TOOLS.has(event.tool))

/** `H5`: brackets every tool call that can change files with two working-tree snapshots, so each change has a record and an undo. */
export const Plugin = define({
  id: "opencode.change.record",
  effect: (ctx) =>
    Effect.gen(function* () {
      const flags = yield* Flag.Service
      const sessions = yield* Session.Service
      const changes = yield* ChangeRecord.Service
      yield* ctx.tool.hook("execute.before", (event) =>
        Effect.gen(function* () {
          if (!brackets(event) || !(yield* flags.enabled("change_record"))) return
          const session = yield* sessions.get(event.sessionID).pipe(Effect.orElseSucceed(() => undefined))
          if (session) yield* changes.begin({ sessionID: event.sessionID, callID: event.id, tool: event.tool, directory: session.location.directory })
        }),
      )
      yield* ctx.tool.hook("execute.after", (event) =>
        brackets(event) ? Effect.asVoid(changes.end(event.id)) : Effect.void,
      )
    }),
})
