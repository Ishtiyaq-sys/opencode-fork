import { createHash } from "crypto"
import { Effect } from "effect"
import type { FindAdapters } from "@opencode/core/find/adapters"

/** Answers as GitHub does for one repository at one commit: the commit, its tree, each raw file (as text) and each blob. */
export const skillRepo =
  (commit: string, files: Readonly<Record<string, string | Uint8Array>>, modes: Readonly<Record<string, string>> = {}): FindAdapters.Fetcher =>
  (url) => {
    const items = Object.entries(files).map(([path, value]) => {
      const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value
      return { path, bytes, sha: createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex") }
    })
    const ok = (body: string) => Effect.succeed({ status: 200, headers: {}, body })
    if (url.includes("/commits/")) return ok(JSON.stringify({ sha: commit }))
    if (url.includes(`/git/trees/${commit}`))
      return ok(JSON.stringify({ truncated: false, tree: items.map((item) => ({ path: item.path, mode: modes[item.path] ?? "100644", type: "blob", sha: item.sha, size: item.bytes.length })) }))
    const blob = items.find((item) => url.endsWith(`/git/blobs/${item.sha}`))
    if (blob) return ok(JSON.stringify({ encoding: "base64", content: Buffer.from(blob.bytes).toString("base64") }))
    const raw = items.find((item) => url.endsWith(`/${commit}/${item.path}`))
    return raw ? ok(new TextDecoder().decode(raw.bytes)) : Effect.succeed({ status: 404, headers: {}, body: "" })
  }
