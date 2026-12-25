export * as GatewayProviders from "./providers.js"

import type { Gateway } from "@opencode/schema/gateway"
import path from "node:path"
import { pathToFileURL } from "node:url"

type Offered = Omit<Gateway.Connectable, "importable">

// Free providers without an account (`noauth`) are left out: they need a browser runtime and answered 503 when tried.
const METHOD: Record<string, Offered["method"] | undefined> = {
  oauth: "signin",
  "api-key": "key",
  "web-cookie": "session",
  local: "server",
}
const FIRST = ["codex", "claude", "antigravity", "github", "gemini", "openai", "anthropic", "openrouter", "deepseek", "xai", "groq", "mistral", "kilocode", "cursor", "kiro", "qwen", "ollama-local"]
const KINDS: ReadonlyArray<Offered["method"]> = ["signin", "key", "session", "server"]
const rank = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length)

const known = new Map<string, Promise<Offered[]>>()

/** Every AI provider the installed OmniRoute can use, read from its own catalogue so that none is missing or out of date. */
export function all(root: string) {
  const found = known.get(root) ?? read(root)
  known.set(root, found)
  return found
}

async function read(root: string): Promise<Offered[]> {
  const catalogue = await import(pathToFileURL(path.join(root, "bin", "cli", "provider-catalog.mjs")).href)
  const entries: ReadonlyArray<{ id: string; name?: string; category: string; website?: string | null; deprecated?: boolean; hasFree?: boolean }> =
    catalogue.loadAvailableProviders(root)
  return entries
    .flatMap((entry): Offered[] => {
      const method = METHOD[entry.category]
      if (!method || entry.deprecated) return []
      return [{ id: entry.id, name: entry.name ?? entry.id, method, free: entry.hasFree === true, ...(entry.website ? { website: entry.website } : {}) }]
    })
    .toSorted((a, b) => KINDS.indexOf(a.method) - KINDS.indexOf(b.method) || rank(a.id) - rank(b.id) || a.name.localeCompare(b.name))
}
