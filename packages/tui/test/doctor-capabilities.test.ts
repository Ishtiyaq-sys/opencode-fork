import { expect, test } from "bun:test"
import { capabilityCheck, fetchDoctorChecks, modelCheck } from "../src/util/doctor"

test("capability doctor row: ok when everything not Off is usable, warn for a missing one, fail for a broken one", () => {
  const ok = { id: "ffmpeg", kind: "runtime", mode: "auto", status: "ok", usable: true }
  const off = { id: "tool:bash", kind: "tool", mode: "off", status: "unknown", usable: false, reason: "turned off" }
  expect(capabilityCheck([ok, off])).toMatchObject({ status: "ok", detail: "1 usable · 1 off · 0 unusable" })
  const missing = { id: "openscad", kind: "runtime", mode: "auto", status: "missing", usable: false, provision: "openscad-appimage" }
  expect(capabilityCheck([ok, off, missing])).toMatchObject({ status: "warn", detail: "1 usable · 1 off · 1 unusable: openscad (installable)" })
  const failed = { id: "mcp:db", kind: "mcp", mode: "on", status: "failed", usable: false }
  expect(capabilityCheck([ok, failed]).status).toBe("fail")
  // A server switched off in the config is off, not broken.
  const switchedOff = { id: "mcp:git", kind: "mcp", mode: "auto", status: "missing", usable: false, reason: "disabled in config" }
  expect(capabilityCheck([ok, switchedOff])).toMatchObject({ status: "ok", detail: "1 usable · 1 off · 0 unusable" })
  expect(capabilityCheck(undefined).status).toBe("warn")
})

test("model rows: signed out is a failure, and a configured model that cannot be used is named with its setting", async () => {
  const listed = { data: [] as Array<{ providerID: string; id: string }> }
  const empty = { list: async () => ({ data: [] }) }
  const client = { config: { get: async () => [] }, model: { list: async () => listed }, mcp: empty, skill: empty, plugin: empty } as unknown as Parameters<typeof fetchDoctorChecks>[0]
  const signIn = async () => (await fetchDoctorChecks(client)).find((check) => check.id === "providers")
  expect((await signIn())?.status).toBe("fail")
  listed.data = [{ providerID: "acme", id: "big" }, { providerID: "acme", id: "small" }]
  expect(await signIn()).toMatchObject({ status: "ok", detail: "1 provider(s) connected" })

  const docs = [
    { model: "acme/gone", agents: { reviewer: { model: "acme/small" } } },
    { model: "acme/big#high", experimental: { fallback_model: "other/x", orchestration: { tiers: { cheap: { providerID: "acme", model: "lost" } } } } },
  ] as unknown as Parameters<typeof modelCheck>[0]
  expect(modelCheck(docs, listed.data)).toMatchObject({ status: "warn", detail: expect.stringContaining("fallback_model: other/x, tiers.cheap: acme/lost") })
  expect(modelCheck([docs[1]!].map((doc) => ({ ...doc, experimental: undefined })) as typeof docs, listed.data).status).toBe("ok")
})
