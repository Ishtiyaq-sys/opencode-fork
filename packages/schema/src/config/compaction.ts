export * as ConfigCompaction from "./compaction.js"

import { Schema } from "effect"
import { NonNegativeInt, PositiveInt, optional } from "../schema.js"

export class Keep extends Schema.Class<Keep>("Config.Compaction.Keep")({
  tokens: NonNegativeInt.pipe(optional),
}) {}

/** A share of the model's window such as "20%" or "12.5%", from 1% up to but not including 100%. */
export const Percent = Schema.String.check(Schema.isPattern(/^([1-9]\d?(\.\d+)?)%$/u)).annotate({
  identifier: "Config.Compaction.Percent",
})
export type Percent = typeof Percent.Type

/** When a session hands over to a fresh one (`L5`). Read only with the `session_rollover` flag on; the first limit reached counts. */
export class Rollover extends Schema.Class<Rollover>("Config.Compaction.Rollover")({
  share: Percent.pipe(optional).annotate({
    description: 'Roll over when the prompt fills this share of the model\'s window, such as "60%". Defaults to "60%".',
  }),
  tokens: PositiveInt.pipe(optional).annotate({
    description: "Roll over when the prompt reaches this many tokens, which matters for very large windows where a share is too much.",
  }),
  compactions: PositiveInt.pipe(optional).annotate({
    description: "Roll over at this compaction of one session instead of compacting again. Defaults to 2.",
  }),
  steps: PositiveInt.pipe(optional).annotate({ description: "Roll over after this many steps in one session." }),
}) {}

export class Info extends Schema.Class<Info>("Config.Compaction")({
  auto: Schema.Boolean.pipe(optional),
  background: Schema.Boolean.pipe(optional).annotate({
    description:
      "Write the summary in the background as the session nears automatic compaction, so it does not wait for one (default: true). A summary that is never used still costs tokens.",
  }),
  keep: Keep.pipe(optional),
  buffer: Schema.Union([Percent, NonNegativeInt]).pipe(optional).annotate({
    description:
      'Room kept free below the model\'s context window before automatic compaction, as a share of the window from "1%" to "99%", such as "20%" to compact at 80% full. A token count is also accepted.',
  }),
  threshold: Percent.pipe(optional).annotate({
    description:
      'Compact in the background once the conversation fills this share of the usable context (the window less the room buffer keeps free). The summary is written beside the work and swapped in when it is ready, so nothing waits. Defaults to "60%"; "99%" leaves only the window-based trigger.',
  }),
  trigger: PositiveInt.pipe(optional).annotate({
    description:
      "Compact automatically once the prompt reaches this many tokens, even when the window-based trigger set by buffer comes later. On a very large window a share of it can be too much to carry, such as 600000 tokens at 60% of a million; 150000 is a reasonable limit there. Unset: only the window-based trigger applies.",
  }),
  rollover: Rollover.pipe(optional),
}) {}
