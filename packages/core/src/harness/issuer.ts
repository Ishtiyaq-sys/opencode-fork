export * as TrustedIssuer from "./issuer.js"

import { HarnessFirewall } from "./firewall.js"

/**
 * `§8.17`: the process's one evolution-authority issuer, claimed when this module first loads. Only the trusted
 * manual `/evolve` controller imports it; it never crosses a process boundary, so a candidate build, its tests or an MCP
 * server cannot reach it. Authorization still needs the person's action recorded by that controller.
 */
const claimed = HarnessFirewall.claimIssuer()
if (!claimed) throw new Error("The evolution issuer was claimed before the trusted controller loaded")
export const issuer: HarnessFirewall.Issuer = claimed
