export * as ChainFolder from "./folder.js"

import path from "path"
import type { HarnessIdentity } from "@opencode/schema/harness-identity"

/**
 * The folder every part of a chain shares (`L4`): the handoff files and whatever a later part needs from an earlier one.
 * It sits in the data folder, not in the project, so a handoff never lands in a repository.
 */
export const dir = (data: string, chain: HarnessIdentity.ChainID) => path.join(data, "chains", chain)
