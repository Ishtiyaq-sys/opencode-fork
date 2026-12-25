import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { SessionAffinity } from "@opencode/core/session/affinity"

type Row = { id: string; parentID?: string; fork?: { sessionID: string } }
const lineage = (rows: Row[]) => (id: string) => Effect.succeed(rows.find((row) => row.id === id) as never)
const resolve = (rows: Row[], id: string) => Effect.runPromise(SessionAffinity.resolve(lineage(rows), rows.find((row) => row.id === id) as never))

describe("the cache affinity of a session", () => {
  test("a nested child, and a fork of a child, route with the root", async () => {
    const rows: Row[] = [
      { id: "ses_root" },
      { id: "ses_lead", parentID: "ses_root" },
      { id: "ses_worker", parentID: "ses_lead" },
      { id: "ses_sub", parentID: "ses_worker" },
      { id: "ses_fork", fork: { sessionID: "ses_worker" } },
    ]
    expect(await resolve(rows, "ses_root")).toBe("ses_root")
    expect(await resolve(rows, "ses_lead")).toBe("ses_root")
    expect(await resolve(rows, "ses_sub")).toBe("ses_root")
    expect(await resolve(rows, "ses_fork")).toBe("ses_root")
    // Once resolved, the synchronous reader the provider plugins use agrees.
    expect(SessionAffinity.get(rows[3] as never)).toBe("ses_root")
  })

  test("an unresolved session keeps the direct parent, and a loop in the data ends", async () => {
    expect(SessionAffinity.get({ id: "ses_unseen", parentID: "ses_p" } as never)).toBe("ses_p")
    const loop: Row[] = [{ id: "ses_a", parentID: "ses_b" }, { id: "ses_b", parentID: "ses_a" }]
    expect(typeof (await resolve(loop, "ses_a"))).toBe("string")
  })
})
