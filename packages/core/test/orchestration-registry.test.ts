import { describe, expect, test } from "bun:test"
import { Flag } from "@opencode/core/flag"
import { OrchestrationRegistry } from "@opencode/core/orchestration/registry"
import { Document, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { Orchestration } from "@opencode/schema/orchestration"
import { Effect, Exit, Layer, Schema } from "effect"
import { testEffect } from "./lib/effect"

const HEADER = "id\tname\ttype\tlevel\tparent\tdetail"
const fixtureUrl = new URL("./fixture/orchestration/registry.tsv", import.meta.url)

const id = (value: string) => Schema.decodeUnknownSync(Orchestration.NodeID)(value)

const document = (experimental?: ConstructorParameters<typeof ConfigExperimental.Info>[0]) =>
  new Document({
    type: "document",
    info: new Info(experimental === undefined ? {} : { experimental: new ConfigExperimental.Info(experimental) }),
  })

const pureIt = testEffect(Layer.empty)

describe("OrchestrationRegistry.parse fixture", () => {
  pureIt.effect("loads the 24-row closed subtree fixture and resolves paths, templates, children and gates", () =>
    Effect.gen(function* () {
      const text = yield* Effect.promise(() => Bun.file(fixtureUrl).text())
      const registry = yield* OrchestrationRegistry.parse(text)

      expect(registry.size).toBe(24)
      expect(String(registry.root)).toBe("ROOT")
      expect(registry.maxDepth).toBe(4)

      expect(registry.byKind("root").length).toBe(1)
      expect(registry.byKind("verifier").length).toBe(1)
      expect(registry.byKind("major-group-lead").length).toBe(2)
      expect(registry.byKind("minor-group-lead").length).toBe(2)
      expect(registry.byKind("broad-occupation-lead").length).toBe(2)
      expect(registry.byKind("occupation-agent").length).toBe(2)
      expect(registry.byKind("general-activity").length).toBe(1)
      expect(registry.byKind("intermediate-activity").length).toBe(1)
      expect(registry.byKind("detailed-activity").length).toBe(2)
      expect(registry.byKind("engine-role").length).toBe(8)
      expect(registry.byKind("extension-lead").length).toBe(1)
      expect(registry.byKind("extension-agent").length).toBe(1)

      expect(registry.byTemplate("root").length).toBe(1)
      expect(registry.byTemplate("lead").length).toBe(7)
      expect(registry.byTemplate("worker").length).toBe(7)
      expect(registry.byTemplate("verifier").length).toBe(1)
      expect(registry.byTemplate("engine").length).toBe(8)

      const developer = yield* registry.get(id("15-1252.00"))
      expect(developer.path.map(String)).toEqual(["ROOT", "15-0000", "15-1200", "15-1250", "15-1252.00"])
      expect(developer.template).toBe("worker")

      const fastPath = yield* registry.get(id("EXT-C4-15"))
      expect(fastPath.template).toBe("worker")
      expect(String(fastPath.parent)).toBe("ROOT-C4")

      const rootNode = yield* registry.get(id("ROOT"))
      expect(rootNode.parent).toBeUndefined()

      const rootChildren = yield* registry.children(id("ROOT"))
      expect(rootChildren.map((child) => String(child.id))).toEqual([
        "11-0000",
        "15-0000",
        "4.A.1.a.1",
        "VERIFIER",
        "H1",
        "H5",
        "ROOT-C4",
      ])

      const depthGuard = yield* registry.get(id("H5.4.1.1"))
      expect(depthGuard.gate).toBe("Spawn at depth maxDepth+1 is refused.")

      const chiefExec = yield* registry.get(id("11-1011.00"))
      expect(chiefExec.gate).toBeUndefined()

      const dwaLeaf = yield* registry.get(id("4.A.1.a.1.I01.D01"))
      expect(String(dwaLeaf.id)).toBe("4.A.1.a.1.I01.D01")
      expect(dwaLeaf.path.map(String)).toEqual(["ROOT", "4.A.1.a.1", "4.A.1.a.1.I01", "4.A.1.a.1.I01.D01"])
    }),
  )

  pureIt.effect("splits gate only on the first Gate: marker and accepts a trailing newline", () =>
    Effect.gen(function* () {
      const tsv = [
        HEADER,
        "ROOT\tMaster Root\troot\tL0\tnone\tOwns tree. Gate: Primary check; Gate: Secondary note.",
        "",
      ].join("\n")
      const registry = yield* OrchestrationRegistry.parse(tsv)
      const rootNode = yield* registry.get(id("ROOT"))
      expect(rootNode.gate).toBe("Primary check; Gate: Secondary note.")
    }),
  )

  pureIt.effect("fails get and children with NotFoundError on unknown node IDs", () =>
    Effect.gen(function* () {
      const text = yield* Effect.promise(() => Bun.file(fixtureUrl).text())
      const registry = yield* OrchestrationRegistry.parse(text)

      const getErr = yield* Effect.flip(registry.get(id("DOES-NOT-EXIST")))
      expect(getErr).toBeInstanceOf(OrchestrationRegistry.NotFoundError)
      expect(String(getErr.id)).toBe("DOES-NOT-EXIST")

      const childrenErr = yield* Effect.flip(registry.children(id("DOES-NOT-EXIST")))
      expect(childrenErr).toBeInstanceOf(OrchestrationRegistry.NotFoundError)
      expect(String(childrenErr.id)).toBe("DOES-NOT-EXIST")
    }),
  )
})

describe("OrchestrationRegistry.parse validation and integrity errors", () => {
  pureIt.effect("rejects missing or invalid header at line 1", () =>
    Effect.gen(function* () {
      const err = yield* Effect.flip(OrchestrationRegistry.parse("wrong\theader"))
      expect(err).toBeInstanceOf(OrchestrationRegistry.ParseError)
      if (err instanceof OrchestrationRegistry.ParseError) {
        expect(err.line).toBe(1)
      }
    }),
  )

  pureIt.effect("rejects 5-field row with ParseError and 1-based line number", () =>
    Effect.gen(function* () {
      const tsv = [
        HEADER,
        "ROOT\tMaster\troot\tL0\tnone\tRoot detail.",
        "11-0000\tManagement\tmajor-group lead\tL1\tROOT",
      ].join("\n")
      const err = yield* Effect.flip(OrchestrationRegistry.parse(tsv))
      expect(err).toBeInstanceOf(OrchestrationRegistry.ParseError)
      if (err instanceof OrchestrationRegistry.ParseError) {
        expect(err.line).toBe(3)
      }
    }),
  )

  pureIt.effect("rejects 7-field row with ParseError and line number", () =>
    Effect.gen(function* () {
      const tsv = [HEADER, "ROOT\tMaster\troot\tL0\tnone\tRoot detail.\textra"].join("\n")
      const err = yield* Effect.flip(OrchestrationRegistry.parse(tsv))
      expect(err).toBeInstanceOf(OrchestrationRegistry.ParseError)
      if (err instanceof OrchestrationRegistry.ParseError) {
        expect(err.line).toBe(2)
      }
    }),
  )

  pureIt.effect("rejects blank column and blank middle line with ParseError", () =>
    Effect.gen(function* () {
      const blankColumnTsv = [HEADER, "ROOT\t   \troot\tL0\tnone\tRoot detail."].join("\n")
      const colErr = yield* Effect.flip(OrchestrationRegistry.parse(blankColumnTsv))
      expect(colErr).toBeInstanceOf(OrchestrationRegistry.ParseError)
      if (colErr instanceof OrchestrationRegistry.ParseError) {
        expect(colErr.line).toBe(2)
      }

      const blankMiddleTsv = [
        HEADER,
        "ROOT\tMaster\troot\tL0\tnone\tRoot detail.",
        "",
        "11-0000\tManagement\tmajor-group lead\tL1\tROOT\tDetail.",
      ].join("\n")
      const midErr = yield* Effect.flip(OrchestrationRegistry.parse(blankMiddleTsv))
      expect(midErr).toBeInstanceOf(OrchestrationRegistry.ParseError)
      if (midErr instanceof OrchestrationRegistry.ParseError) {
        expect(midErr.line).toBe(3)
      }
    }),
  )

  pureIt.effect("rejects CRLF input without normalizing", () =>
    Effect.gen(function* () {
      const crlfTsv = `${HEADER}\nROOT\tMaster\troot\tL0\tnone\tRoot detail.\r\n`
      const err = yield* Effect.flip(OrchestrationRegistry.parse(crlfTsv))
      expect(err).toBeInstanceOf(OrchestrationRegistry.ParseError)
      if (err instanceof OrchestrationRegistry.ParseError) {
        expect(err.line).toBe(2)
      }
    }),
  )

  pureIt.effect("rejects unknown type and unknown level with ParseError", () =>
    Effect.gen(function* () {
      const badType = [HEADER, "ROOT\tMaster\tunknown-type\tL0\tnone\tDetail."].join("\n")
      const typeErr = yield* Effect.flip(OrchestrationRegistry.parse(badType))
      expect(typeErr).toBeInstanceOf(OrchestrationRegistry.ParseError)
      if (typeErr instanceof OrchestrationRegistry.ParseError) {
        expect(typeErr.line).toBe(2)
      }

      const badLevel = [HEADER, "ROOT\tMaster\troot\tL99\tnone\tDetail."].join("\n")
      const levelErr = yield* Effect.flip(OrchestrationRegistry.parse(badLevel))
      expect(levelErr).toBeInstanceOf(OrchestrationRegistry.ParseError)
      if (levelErr instanceof OrchestrationRegistry.ParseError) {
        expect(levelErr.line).toBe(2)
      }
    }),
  )

  pureIt.effect("rejects duplicate ID with IntegrityError naming the duplicate", () =>
    Effect.gen(function* () {
      const tsv = [
        HEADER,
        "ROOT\tMaster\troot\tL0\tnone\tDetail.",
        "11-0000\tLead A\tmajor-group lead\tL1\tROOT\tDetail A.",
        "11-0000\tLead B\tmajor-group lead\tL1\tROOT\tDetail B.",
      ].join("\n")
      const err = yield* Effect.flip(OrchestrationRegistry.parse(tsv))
      expect(err).toBeInstanceOf(OrchestrationRegistry.IntegrityError)
      if (err instanceof OrchestrationRegistry.IntegrityError) {
        expect(String(err.id)).toBe("11-0000")
      }
    }),
  )

  pureIt.effect("rejects unresolved parent with IntegrityError naming the orphan node", () =>
    Effect.gen(function* () {
      const tsv = [
        HEADER,
        "ROOT\tMaster\troot\tL0\tnone\tDetail.",
        "15-1210\tComputer Analysts\tbroad-occupation lead\tL3\t15-1000\tDetail.",
      ].join("\n")
      const err = yield* Effect.flip(OrchestrationRegistry.parse(tsv))
      expect(err).toBeInstanceOf(OrchestrationRegistry.IntegrityError)
      if (err instanceof OrchestrationRegistry.IntegrityError) {
        expect(String(err.id)).toBe("15-1210")
      }
    }),
  )

  pureIt.effect("rejects missing root, multiple roots, and root with non-root kind", () =>
    Effect.gen(function* () {
      const noRootErr = yield* Effect.flip(OrchestrationRegistry.parse(HEADER))
      expect(noRootErr).toBeInstanceOf(OrchestrationRegistry.IntegrityError)

      const twoRootsTsv = [
        HEADER,
        "ROOT\tMaster\troot\tL0\tnone\tDetail.",
        "ROOT2\tSecond\troot\tL0\tnone\tDetail.",
      ].join("\n")
      const twoRootsErr = yield* Effect.flip(OrchestrationRegistry.parse(twoRootsTsv))
      expect(twoRootsErr).toBeInstanceOf(OrchestrationRegistry.IntegrityError)
      if (twoRootsErr instanceof OrchestrationRegistry.IntegrityError) {
        expect(String(twoRootsErr.id)).toBe("ROOT2")
      }

      const wrongKindRootTsv = [HEADER, "ROOT\tNot Root Kind\tmajor-group lead\tL1\tnone\tDetail."].join("\n")
      const wrongKindErr = yield* Effect.flip(OrchestrationRegistry.parse(wrongKindRootTsv))
      expect(wrongKindErr).toBeInstanceOf(OrchestrationRegistry.IntegrityError)
      if (wrongKindErr instanceof OrchestrationRegistry.IntegrityError) {
        expect(String(wrongKindErr.id)).toBe("ROOT")
      }
    }),
  )

  pureIt.effect("rejects parent cycles with IntegrityError", () =>
    Effect.gen(function* () {
      const cycleTsv = [
        HEADER,
        "ROOT\tMaster\troot\tL0\tnone\tDetail.",
        "NODE-A\tNode A\tmajor-group lead\tL1\tNODE-B\tDetail A.",
        "NODE-B\tNode B\tminor-group lead\tL2\tNODE-A\tDetail B.",
      ].join("\n")
      const err = yield* Effect.flip(OrchestrationRegistry.parse(cycleTsv))
      expect(err).toBeInstanceOf(OrchestrationRegistry.IntegrityError)
      if (err instanceof OrchestrationRegistry.IntegrityError) {
        expect(String(err.id)).toBe("NODE-A")
      }
    }),
  )
})

const disabledIt = testEffect(
  OrchestrationRegistry.layer.pipe(
    Layer.provide(Flag.testLayer([document({ orchestration: false })], { app: { channel: "dev" } })),
  ),
)

const enabledIt = testEffect(
  OrchestrationRegistry.layer.pipe(
    Layer.provide(Flag.testLayer([document({ orchestration: true })], { app: { channel: "latest" } })),
  ),
)

describe("OrchestrationRegistry.Service flag gating", () => {
  disabledIt.effect("fails with FlagDisabledError when orchestration flag is off", () =>
    Effect.gen(function* () {
      const service = yield* OrchestrationRegistry.Service
      const tsv = [HEADER, "ROOT\tMaster\troot\tL0\tnone\tDetail."].join("\n")
      const exit = yield* Effect.exit(service.load(tsv))
      expect(Exit.isFailure(exit)).toBe(true)
      const err = yield* Effect.flip(service.load(tsv))
      expect(err).toBeInstanceOf(OrchestrationRegistry.FlagDisabledError)
      if (err instanceof OrchestrationRegistry.FlagDisabledError) {
        expect(err.key).toBe("orchestration")
      }
    }),
  )

  enabledIt.effect("loads the registry when orchestration flag is enabled", () =>
    Effect.gen(function* () {
      const service = yield* OrchestrationRegistry.Service
      const tsv = [HEADER, "ROOT\tMaster\troot\tL0\tnone\tDetail."].join("\n")
      const registry = yield* service.load(tsv)
      expect(registry.size).toBe(1)
      expect(String(registry.root)).toBe("ROOT")
    }),
  )
})

describe("OrchestrationRegistry real AGENT_REGISTRY.tsv", () => {
  test.skipIf(process.env.AGENT_REGISTRY_TSV === undefined)(
    "loads all 4,501 rows with exact template and kind counts",
    async () => {
      const path = process.env.AGENT_REGISTRY_TSV
      if (!path) return
      const text = await Bun.file(path).text()
      const registry = await Effect.runPromise(OrchestrationRegistry.parse(text))

      expect(registry.size).toBe(4501)
      expect(String(registry.root)).toBe("ROOT")
      expect(registry.maxDepth).toBe(4)

      expect(registry.byTemplate("root").length).toBe(1)
      expect(registry.byTemplate("lead").length).toBe(584)
      expect(registry.byTemplate("worker").length).toBe(3619)
      expect(registry.byTemplate("verifier").length).toBe(1)
      expect(registry.byTemplate("engine").length).toBe(296)

      expect(registry.byKind("occupation-agent").length).toBe(1016)
      expect(registry.byKind("detailed-activity").length).toBe(2087)
      expect(registry.byKind("engine-role").length).toBe(296)
      expect(registry.byKind("extension-agent").length).toBe(143)
    },
  )
})
