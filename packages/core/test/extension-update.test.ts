import { expect, test } from "bun:test"
import { ExtensionUpdate as U } from "@opencode/core/extension-update"

const before: U.Snapshot = {
  publisher: "acme",
  tools: { read: { hash: "h1", write: false }, send: { hash: "h2", write: true } },
  granted: ["read"],
  hosts: ["api.acme.test"],
  env: ["ACME_KEY"],
  permissions: ["network"],
  installScripts: [],
  binaries: [],
  dependencies: ["zod@3.22.0"],
}
const ok: U.Context = { releaseAgeMs: 10 * 86_400_000, quarantineMs: 7 * 86_400_000, trial: { ran: true, regressed: false }, previousKept: true }
const reasons = (after: U.Snapshot, context = ok) => {
  const decision = U.decide(before, after, context)
  return decision.auto ? [] : decision.reasons
}

test("an update that changes nothing the person granted, after the quarantine and a clean trial, is automatic", () => {
  expect(U.decide(before, { ...before, dependencies: ["zod@3.22.1"] }, ok)).toEqual({ auto: true })
})

test("each widening is a card: definition, write tool, host, variable, permission, script, binary, publisher", () => {
  expect(reasons({ ...before, tools: { ...before.tools, read: { hash: "h9", write: false } } })).toEqual(["the definition of the granted tool read changed"])
  expect(reasons({ ...before, tools: { ...before.tools, delete: { hash: "h3", write: true } } })).toEqual(["a new write tool delete"])
  expect(reasons({ ...before, hosts: [...before.hosts, "evil.test"] })).toEqual(["a new host evil.test"])
  expect(reasons({ ...before, env: [...before.env, "HOME_TOKEN"] })).toEqual(["a new environment variable HOME_TOKEN"])
  expect(reasons({ ...before, permissions: [...before.permissions, "fs"] })).toEqual(["a new permission fs"])
  expect(reasons({ ...before, installScripts: ["postinstall"] })).toEqual(["a new install script postinstall"])
  expect(reasons({ ...before, binaries: ["helper"] })).toEqual(["a new binary helper"])
  expect(reasons({ ...before, publisher: "someone-else" })).toEqual(["the publisher changed from acme to someone-else"])
})

test("a new read-only tool is fine, a removed granted tool and a floating dependency are not", () => {
  expect(reasons({ ...before, tools: { ...before.tools, list: { hash: "h4", write: false } } })).toEqual([])
  const { read: _read, ...rest } = before.tools
  expect(reasons({ ...before, tools: rest })).toEqual(["the granted tool read is gone"])
  expect(reasons({ ...before, dependencies: [...before.dependencies, "left-pad@^1.0.0"] })).toEqual(["the dependency left-pad@^1.0.0 is not pinned to an exact version"])
})

test("a young release, a missing or regressed trial and a lost previous version each stop it", () => {
  expect(reasons(before, { ...ok, releaseAgeMs: 86_400_000 })).toEqual(["the release is younger than the quarantine period"])
  expect(reasons(before, { ...ok, trial: { ran: false, regressed: false } })).toEqual(["no vault trial of the new version was run"])
  expect(reasons(before, { ...ok, trial: { ran: true, regressed: true } })).toEqual(["the vault trial regressed"])
  expect(reasons(before, { ...ok, previousKept: false })).toEqual(["the previous version is not kept, so the update cannot be undone"])
})
