export * as ChainNext from "./next.js"

import { createHash } from "crypto"
import { SessionMessage } from "@opencode/schema/session-message"
import { SessionID } from "@opencode/schema/session-id"

/** A chain asks the person before it starts a part past this one (`X9`), so a loop of handoffs cannot run unwatched. */
export const MAX_PARTS_BEFORE_ASKING = 8

const digest = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 24)

/**
 * The id of the part that continues `from` (`X12`). It is derived, not random, so a rollover cut short by a crash and run
 * again adopts the session it already created instead of starting a second one. It names the session it continues, not
 * only the chain: an automation's runs share one chain, and two of them rolling over must not land in one session.
 */
export const sessionID = (from: SessionID, part: number) => SessionID.make(`ses_${digest(`${from}:${part}`)}_p${part}`)

/** The handoff prompt's inbox id: admitting it twice is a no-op, so a retried rollover never sends the handoff twice. */
export const handoffID = (next: SessionID) => SessionMessage.ID.make(`msg_handoff_${digest(next)}`)
