import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { DurableEventManifest } from "../src/durable-event-manifest.js"
import { EventManifest } from "../src/event-manifest.js"
import { HarnessEvent } from "../src/harness-event.js"
import { HarnessIdentity } from "../src/harness-identity.js"
import { SessionID } from "../src/session-id.js"

const known = new Set([
  ...EventManifest.Latest.keys(),
  ...DurableEventManifest.Durable.keys().toArray().map((key) => key.replace(/\.\d+$/, "")),
  ...HarnessEvent.Definitions.map((definition) => definition.type),
])

describe("Y14: the event contract between features", () => {
  test("every row names a publisher, at least one listener and event types that exist", () => {
    HarnessEvent.Contract.forEach((row) => {
      expect(row.publisher.length).toBeGreaterThan(0)
      expect(row.listeners.length).toBeGreaterThan(0)
      row.types.forEach((type) => expect(known.has(type)).toBe(true))
    })
  })

  test("the events of the backlog are all there, once", () => {
    expect(HarnessEvent.Contract.length).toBe(16)
    expect(new Set(HarnessEvent.Contract.map((row) => row.id)).size).toBe(16)
  })

  // `harness.version.recorded` carries `person` instead: a change to the harness can be made outside any session.
  test("a new harness event is declared in the contract, and carries the identity or at least the person", () => {
    const declared = new Set(HarnessEvent.Contract.flatMap((row) => row.types as ReadonlyArray<string>))
    HarnessEvent.Definitions.forEach((definition) => {
      expect(definition.type.startsWith("harness.")).toBe(true)
      expect(declared.has(definition.type)).toBe(true)
      expect(Object.keys(definition.data.fields).some((field) => field === "identity" || field === "person")).toBe(true)
    })
  })

  test("harness events stay out of the public manifest until a publisher exists", () => {
    HarnessEvent.Definitions.forEach((definition) => expect(EventManifest.Latest.has(definition.type)).toBe(false))
  })
})

describe("X1: ids shared by every feature", () => {
  const session = SessionID.make("ses_abc123")
  const identity = { person: HarnessIdentity.PersonID.create(), chain: HarnessIdentity.ChainID.fromRoot(session), sessionID: session }

  test("a chain is derived from its root session, so every process agrees on it", () => {
    expect(HarnessIdentity.ChainID.fromRoot(session)).toBe(HarnessIdentity.ChainID.fromRoot(SessionID.make("ses_abc123")))
    expect(String(HarnessIdentity.ChainID.fromRoot(session))).toBe("chn_abc123")
  })

  test("an event carries the identity and survives encoding", () => {
    const encoded = Schema.encodeSync(HarnessEvent.BudgetThreshold.data)({ identity, scope: "chain", used: 9, limit: 10, percent: 90 })
    expect(Schema.decodeUnknownSync(HarnessEvent.BudgetThreshold.data)(encoded).identity.chain as string).toBe("chn_abc123")
  })

  test("a prefix that is not an id is refused", () => {
    expect(() => Schema.decodeUnknownSync(HarnessIdentity.PersonID)("usr_1")).toThrow()
    expect(HarnessIdentity.metadata(identity).identity).toBe(identity)
  })
})
