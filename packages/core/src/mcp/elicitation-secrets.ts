export * as ElicitationSecrets from "./elicitation-secrets.js"

// Words that name a secret or a payment detail. Form mode shows the answer in the session and returns it to the server
// that asked, so it must never collect these (MCP spec 2026-07-28): a server that needs one uses URL mode instead.
const SECRET =
  /pass(?:word|code|phrase)|\bpin\b|api[\s_-]?key|access[\s_-]?key|secret|token|credential|private[\s_-]?key|ssh[\s_-]?key|\bcvv\b|\bcvc\b|card[\s_-]?(?:number|no)|credit[\s_-]?card|debit[\s_-]?card|\biban\b|account[\s_-]?number|routing[\s_-]?number|\bssn\b/i

interface Property {
  readonly title?: string
  readonly description?: string
  readonly format?: string
}

/** The first field of a form-mode request that asks for a secret or a payment detail, by its key, title or description. */
export function secretField(params: {
  readonly message?: string
  readonly requestedSchema: { readonly properties: Readonly<Record<string, Property>> }
}) {
  return Object.entries(params.requestedSchema.properties).find(([key, property]) =>
    SECRET.test(`${key} ${property.title ?? ""} ${property.description ?? ""}`),
  )?.[0]
}
