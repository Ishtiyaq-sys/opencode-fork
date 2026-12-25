export * as SessionAffinity from "./affinity.js"

import { Effect } from "effect"
import type { SessionSchema } from "./schema.js"

type Lineage = Pick<SessionSchema.Info, "id" | "parentID" | "fork">

// TODO: Should the `model.request` hook expose affinity so plugins stop deriving it from `ctx.session.get`?
/**
 * The Session ID that groups model requests for provider cache routing: the root of the session's lineage, so a subagent's own
 * subagent and a fork of a fork share the root's cache. A session whose lineage has not been resolved yet gets its direct
 * parent's (or fork source's), as before.
 */
export const get = (session: Lineage) => {
  const link = session.parentID ?? session.fork?.sessionID
  const known = roots.get(session.id)
  return known && known.link === link ? known.root : (link ?? session.id)
}

// A session's parent and fork source never change, so the root derived from them is kept for the life of the process. The link
// it was derived from is kept with it, so an id that is reused with another lineage is never given the old root.
const roots = new Map<string, { readonly link: string | undefined; readonly root: string }>()

/** Walks parent and fork links to the root and remembers it for `get`. Call once per session before building its requests. */
export const resolve = (lookup: (id: SessionSchema.ID) => Effect.Effect<Lineage | undefined>, session: Lineage) =>
  Effect.gen(function* () {
    const link = session.parentID ?? session.fork?.sessionID
    const known = roots.get(session.id)
    if (known && known.link === link) return known.root
    let root: string = session.id
    let next = link
    // A lineage is a few levels deep; the bound only stops a corrupt cycle.
    for (let depth = 0; depth < 16 && next; depth++) {
      root = next
      const parent = yield* lookup(next as SessionSchema.ID)
      next = parent?.parentID ?? parent?.fork?.sessionID
    }
    if (roots.size > 5000) roots.clear()
    roots.set(session.id, { link, root })
    return root
  })
