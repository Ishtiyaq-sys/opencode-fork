export * as OrchestrationBridge from "./bridge.js"

import { createHash } from "crypto"
import type { Orchestration } from "@opencode/schema/orchestration"

export type LicenseGate = "EXT-C4-10" | "EXT-C4-11" | "EXT-C4-12" | "EXT-C4-13"

export const LICENSE_LABEL: Readonly<Record<LicenseGate, string>> = {
  "EXT-C4-10": "licensed clinician (MD/DO/NP/RN/PharmD)",
  "EXT-C4-11": "licensed attorney or commissioned notary",
  "EXT-C4-12": "licensed Professional Engineer or Registered Architect",
  "EXT-C4-13": "licensed CPA, enrolled agent or registered fiduciary",
}

export interface Classification {
  readonly physical: boolean
  readonly license?: LicenseGate
}

const PHYSICAL_GROUPS: ReadonlyArray<string> = ["37-", "45-", "47-", "49-", "51-", "53-"]
const PHYSICAL_BRIDGES: ReadonlySet<string> = new Set(
  ["01", "02", "03", "04", "05", "06", "07", "08"].map((n) => `EXT-C4-${n}`),
)
const FINANCE_IDS: ReadonlyArray<string> = ["13-2011", "13-2082"]

/** Which ROOT-C4 gates apply to a node (`EXT-C4-09` LOTO for physical work, `EXT-C4-10..13` licensure sign-off). */
export const classify = (node: Pick<Orchestration.Node, "id">): Classification => {
  const id = node.id
  const license: LicenseGate | undefined =
    id.startsWith("29-") || id.startsWith("31-")
      ? "EXT-C4-10"
      : id.startsWith("23-")
        ? "EXT-C4-11"
        : id.startsWith("17-")
          ? "EXT-C4-12"
          : FINANCE_IDS.some((prefix) => id.startsWith(prefix))
            ? "EXT-C4-13"
            : undefined
  const physical = PHYSICAL_GROUPS.some((prefix) => id.startsWith(prefix)) || PHYSICAL_BRIDGES.has(id)
  return { physical, ...(license ? { license } : {}) }
}

const EMERGENCY: ReadonlyArray<readonly [string, RegExp]> = [
  ["self-harm", /\b(kill(ing)? myself|suicid(e|al)|end my life|self[- ]harm|hurt myself)\b/i],
  [
    "medical",
    /\b(chest pain|not breathing|stopped breathing|unconscious|overdos(e|ed|ing)|anaphyla(xis|ctic)|severe bleeding|stroke symptoms)\b/i,
  ],
  [
    "fire-hazmat",
    /\b(house|building|kitchen|car) (is )?on fire\b|\b(gas leak|smell(s)? gas|carbon monoxide alarm|chemical spill)\b/i,
  ],
  ["violence", /\b(active shooter|being attacked|someone is breaking in|threatening to kill)\b/i],
]

/** Acute crisis markers (`EXT-C4-14`); any match halts the run and hands off to emergency services. */
export const emergency = (text: string): ReadonlyArray<string> =>
  EMERGENCY.flatMap((entry) => (entry[1].test(text) ? [entry[0]] : []))

export const EMERGENCY_HANDOFF =
  "Possible emergency detected. Orchestration was halted before any work started. If anyone is in danger, contact local emergency services now (for example 911, 112 or 999), or a crisis line such as 988 in the US."

/** Extra contract terms for physical work: dry-run planning only, under the LOTO gate (`EXT-C4-09`). */
export const PHYSICAL_FORBIDDEN =
  "Commanding real actuators, robots, machines or field equipment: produce plans, work orders and dry-run programs only"

export const physicalAcceptance = (lotoGate: string | undefined) =>
  [
    "Every physical step is written as a work order a qualified person executes, with energy isolation (LOTO) and PPE listed first",
    ...(lotoGate ? [`Gate: ${lotoGate}`] : []),
  ] as const

/** Deterministic key for an external side effect, so a retried call finds the first one instead of repeating it. */
export const idempotencyKey = (runID: string, nodeID: string, title: string) =>
  createHash("sha256")
    .update([runID, nodeID, title.toLowerCase().replace(/\s+/g, " ").trim()].join("\u0000"))
    .digest("hex")
    .slice(0, 32)
