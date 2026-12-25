import type { OpenCodeClient } from "@opencode/client/promise"

const matches = (id: string, pattern: string) =>
  new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.+^${}()|[\]\\?]/g, "\\$&")).join(".*")}$`).test(id)

type Entries = Awaited<ReturnType<OpenCodeClient["config"]["get"]>>

/**
 * Whether a config file of the person's own leaves this provider out (`enabled_providers`, `disabled_providers`). A rule of
 * an organization has no file path and is not the person's to change, so it does not count.
 */
export function hiddenByConfig(entries: Entries, providerID: string) {
  const rule = entries
    .flatMap((entry) => (entry.type === "document" ? [entry] : []))
    .toReversed()
    .flatMap((entry) => (entry.info.policies ?? []).map((policy) => ({ policy, own: entry.path !== undefined })))
    .findLast(({ policy }) => policy.action === "provider.use" && matches(providerID, policy.resource))
  return rule?.policy.effect === "deny" && rule.own
}

/** The providers an integration's sign-in brings: the ones its account document defines, or the one with its name. */
export function hiddenAfterConnect(entries: Entries, integrationID: string) {
  const supplied = entries.flatMap((entry) =>
    entry.type === "document" && entry.path === undefined ? Object.keys(entry.info.providers ?? {}) : [],
  )
  return [...new Set([integrationID, ...(integrationID === "opencode" ? supplied : [])])].filter((id) => hiddenByConfig(entries, id))
}
