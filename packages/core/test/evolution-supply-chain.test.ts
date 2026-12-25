import { expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { EvolutionSupplyChain } from "@opencode/core/evolution/supply-chain"
import { EvolutionVerification } from "@opencode/core/evolution/verification"

const lock = (packages: Record<string, string>) => `{
  "lockfileVersion": 1,
  "workspaces": { "": { "name": "x", }, },
  "packages": {
${Object.entries(packages)
  .map(([key, value]) => `    "${key}": ${value},`)
  .join("\n")}
  },
}
`

test("the resolved dependency inventory is read from the lockfile and a change's additions are inspected", () => {
  const before = lock({ effect: `["effect@4.1.0", "", {}, "sha512-aaa"]`, "@opencode/core": `["@opencode/core@workspace:packages/core"]` })
  const after = lock({
    effect: `["effect@4.2.0", "", {}, "sha512-bbb"]`,
    "@opencode/core": `["@opencode/core@workspace:packages/core"]`,
    leftpad: `["leftpad@github:someone/leftpad#abc", {}, "someone-leftpad-abc"]`,
    nohash: `["nohash@1.0.0", "", {}]`,
  })
  const parsed = EvolutionSupplyChain.parseLock(after)!
  expect(parsed.get("effect")).toEqual({ name: "effect", version: "4.2.0", source: "registry", integrity: "sha512-bbb" })
  expect(parsed.get("@opencode/core")?.source).toBe("workspace")
  expect(parsed.get("leftpad")?.source).toBe("github")
  const diff = EvolutionSupplyChain.diffLock(EvolutionSupplyChain.parseLock(before)!, parsed)
  expect(diff.added.map((item) => item.name).sort()).toEqual(["leftpad", "nohash"])
  expect(diff.changed.map((item) => `${item.before.version}→${item.after.version}`)).toEqual(["4.1.0→4.2.0"])
  expect(EvolutionSupplyChain.provenanceIssues([...diff.added, ...diff.changed.map((item) => item.after)]).sort()).toEqual([
    "leftpad comes from a github source, not the registry",
    "leftpad@github:someone/leftpad#abc has no integrity hash in the lockfile",
    "nohash@1.0.0 has no integrity hash in the lockfile",
  ])
  expect(EvolutionSupplyChain.parseLock("not json")).toBeUndefined()
})

test("unpinned ranges, licenses and newly introduced advisories are judged", async () => {
  expect(EvolutionSupplyChain.unpinned("^1.2.3")).toBe(true)
  expect(EvolutionSupplyChain.unpinned("1.2.3")).toBe(false)
  expect(EvolutionSupplyChain.unpinned("latest")).toBe(true)
  expect(EvolutionSupplyChain.rangeIssues("package.json", JSON.stringify({ dependencies: { a: "1.0.0" } }), JSON.stringify({ dependencies: { a: "1.0.0", b: "^2.0.0", c: "3.0.0", d: "workspace:*" } }))).toEqual([
    "package.json: b is not pinned (^2.0.0)",
  ])
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-supply-"))
  for (const [name, license] of [["mit-lib", "MIT"], ["gpl-lib", "GPL-3.0-only"]] as const) {
    fs.mkdirSync(path.join(root, "node_modules", name), { recursive: true })
    fs.writeFileSync(path.join(root, "node_modules", name, "package.json"), JSON.stringify({ name, license }))
  }
  const found = await EvolutionSupplyChain.licenses(root, [
    { name: "mit-lib", version: "1.0.0", source: "registry", integrity: "sha512-x" },
    { name: "gpl-lib", version: "1.0.0", source: "registry", integrity: "sha512-x" },
    { name: "missing-lib", version: "1.0.0", source: "registry", integrity: "sha512-x" },
  ])
  expect(EvolutionSupplyChain.licenseIssues(found)).toEqual(["gpl-lib@1.0.0 is GPL-3.0-only (copyleft: review before release)", "missing-lib@1.0.0 has no license we could read"])
  const audit = (ids: ReadonlyArray<[string, string]>) => JSON.stringify(Object.fromEntries(ids.map(([name, severity]) => [name, [{ id: `${name}-1`, severity, title: `${name} issue` }]])))
  const before = EvolutionSupplyChain.parseAudit(audit([["old", "high"]]))!
  const after = EvolutionSupplyChain.parseAudit(`warning first\n${audit([["old", "high"], ["new", "critical"], ["minor", "low"]])}`)!
  expect(EvolutionSupplyChain.newAdvisories(before, after).map((item) => item.package)).toEqual(["new", "minor"])
  // A new critical advisory fails the check; a dependency change that could not be audited only warns.
  const added = { lockBefore: lock({}), lockAfter: lock({ fresh: `["fresh@1.0.0", "", {}, "sha512-c"]` }), manifests: [], licenses: [], evidence: [] }
  expect(EvolutionSupplyChain.check({ ...added, auditBefore: before, auditAfter: after }).status).toBe("failed")
  expect(EvolutionSupplyChain.check(added)).toMatchObject({ status: "warning", details: expect.arrayContaining(["the advisory database could not be reached; vulnerabilities were not checked"]) })
  expect(EvolutionSupplyChain.check({ lockBefore: lock({}), lockAfter: lock({}), manifests: [], licenses: [], evidence: [] })).toMatchObject({ status: "passed", summary: "no dependency change" })
  // The full inventory is stable for the same lockfile.
  const one = EvolutionSupplyChain.inventoryOf(EvolutionSupplyChain.parseLock(added.lockAfter)!)
  expect(one.hash).toBe(EvolutionSupplyChain.inventoryOf(EvolutionSupplyChain.parseLock(added.lockAfter)!).hash)
})

test("this repository's own lockfile parses into a complete inventory", () => {
  const text = fs.readFileSync(path.join(import.meta.dir, "..", "..", "..", "bun.lock"), "utf8")
  const parsed = EvolutionSupplyChain.parseLock(text)!
  expect(parsed.size).toBeGreaterThan(100)
  expect(parsed.get("effect")?.integrity).toMatch(/^sha512-/)
})

test("regression selection finds the tests that import a changed module", async () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-select-"))
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  write("packages/core/src/orchestration/spine.ts", "export const spine = 1\n")
  write("packages/core/test/spine.test.ts", `import { spine } from "../src/orchestration/spine"\n`)
  write("packages/core/test/deep/spine-more.test.ts", `import { spine } from "@opencode/core/orchestration/spine.js"\n`)
  write("packages/core/test/other.test.ts", `import { spineless } from "../src/spineless"\n`)
  write("packages/core/test/titled.test.ts", `import { test } from "bun:test"\ntest("spine", () => {})\n`)
  const selected = await EvolutionVerification.selectTests(root, ["packages/core/src/orchestration/spine.ts", "README.md"])
  expect(selected.get("packages/core")).toEqual(["./test/deep/spine-more.test.ts", "./test/spine.test.ts"])
})

test("hidden sources, failed audits, a deleted lockfile, install-script trust and loose ranges are caught", () => {
  // A plain-looking package whose second field is a download address is not from the registry.
  const tarball = lock({ evil: `["evil@1.0.0", "https://evil.example/evil-1.0.0.tgz", {}, "sha512-x"]`, local: `["local@./vendor/local.tgz", "", {}, "sha512-y"]` })
  const parsed = EvolutionSupplyChain.parseLock(tarball)!
  expect(parsed.get("evil")?.source).toBe("tarball")
  expect(parsed.get("local")?.source).toBe("tarball")
  expect(EvolutionSupplyChain.check({ lockBefore: lock({}), lockAfter: tarball, manifests: [], licenses: [], evidence: [] }).status).toBe("failed")
  // A package listed twice is refused outright; a comma inside a string is kept.
  expect(EvolutionSupplyChain.parseLock(lock({ a: `["a@github:x/a#1", {}, "x-a-1"]` }).replace(`"a": [`, `"a": ["a@1.0.0", "", {}, "sha512-z"],\n    "a": [`))).toBeUndefined()
  expect(EvolutionSupplyChain.parseLock(lock({ "b,]": `["b,]@1.0.0", "", {}, "sha512-q"]` }))?.get("b,]")?.name).toBe("b,]")
  expect(EvolutionSupplyChain.parseLock(lock({ q: `["q@1.0.0", "", { "note": "a \\"quoted,]\\" word" }, "sha512-q"]` }))?.get("q")?.version).toBe("1.0.0")
  // An error object or an unexpected exit is no audit at all.
  expect(EvolutionSupplyChain.parseAudit(`{"error":"network"}`)).toBeUndefined()
  expect(EvolutionSupplyChain.parseAudit(`{}`, 2)).toBeUndefined()
  expect(EvolutionSupplyChain.parseAudit(`{}`, 0)).toEqual([])
  // Deleting the lockfile fails; trusting a package's install scripts fails; overrides only warn.
  expect(EvolutionSupplyChain.check({ lockBefore: lock({}), manifests: [], licenses: [], evidence: [] })).toMatchObject({ status: "failed", summary: "the change deletes the lockfile" })
  const trusting = lock({}).replace(`"packages": {`, `"trustedDependencies": ["evil"],\n  "packages": {`)
  expect(EvolutionSupplyChain.check({ lockBefore: lock({}), lockAfter: trusting, manifests: [], licenses: [], evidence: [] }).status).toBe("failed")
  expect(
    EvolutionSupplyChain.check({ lockBefore: lock({}), lockAfter: lock({}), manifests: [{ file: "package.json", before: "{}", after: JSON.stringify({ trustedDependencies: ["evil"] }) }], licenses: [], evidence: [] }).status,
  ).toBe("failed")
  expect(EvolutionSupplyChain.check({ lockBefore: lock({}), lockAfter: lock({}), manifests: [{ file: "package.json", before: "{}", after: JSON.stringify({ overrides: { a: "1.0.0" } }) }], licenses: [], evidence: [] }).status).toBe("warning")
  expect(EvolutionSupplyChain.check({ lockBefore: lock({}), lockAfter: lock({}), manifests: [], licenses: [], changedFiles: ["packages/core/.npmrc"], evidence: [] }).status).toBe("warning")
  for (const range of ["1.x", "1", "1.2", "beta", "npm:x@^1"]) expect(EvolutionSupplyChain.unpinned(range)).toBe(true)
  expect(EvolutionSupplyChain.unpinned("npm:@scope/x@1.2.3")).toBe(false)
})

test("regression selection follows modules that import a changed module, and tests kept beside the source", async () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "oc-select-"))
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  write("packages/core/src/store/index.ts", "export const store = 1\n")
  write("packages/core/src/session.ts", `import { store } from "./store"\nexport const session = store\n`)
  write("packages/core/src/session.test.ts", `import { session } from "./session"\n`)
  write("packages/core/test/session.test.ts", `import { session } from "../src/session"\n`)
  write("packages/core/test/unrelated.test.ts", `import { other } from "../src/other"\n`)
  const selected = await EvolutionVerification.selectTests(root, ["packages/core/src/store/index.ts"])
  expect(selected.get("packages/core")).toEqual(["./src/session.test.ts", "./test/session.test.ts"])
})
