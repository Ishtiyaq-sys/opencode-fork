import { describe, expect, test } from "bun:test"
import { Result, Schema, SchemaAST, SchemaRepresentation } from "effect"
import { Automation } from "../src/automation.js"
import { ConfigExperimental } from "../src/config/experimental.js"
import { ConfigFlag } from "../src/config/flag.js"
import { Orchestration } from "../src/orchestration.js"
import { SessionID } from "../src/session-id.js"

describe("Orchestration", () => {
  test("exports carry Orchestration.* schema identifiers", () => {
    expect(SchemaAST.resolveIdentifier(Orchestration.NodeID.ast)).toBe("Orchestration.NodeID")
    expect(Orchestration.Kind.ast.annotations?.identifier).toBe("Orchestration.Kind")
    expect(Orchestration.Level.ast.annotations?.identifier).toBe("Orchestration.Level")
    expect(Orchestration.Template.ast.annotations?.identifier).toBe("Orchestration.Template")
    expect(Orchestration.Row.ast.annotations?.identifier).toBe("Orchestration.Row")
    expect(Orchestration.Node.ast.annotations?.identifier).toBe("Orchestration.Node")
    expect(Orchestration.Route.ast.annotations?.identifier).toBe("Orchestration.Route")
    expect(Orchestration.Outcome.ast.annotations?.identifier).toBe("Orchestration.Outcome")
    expect(Orchestration.Contract.ast.annotations?.identifier).toBe("Orchestration.Contract")
    expect(Orchestration.Escalation.ast.annotations?.identifier).toBe("Orchestration.Escalation")
    expect(Orchestration.Verdict.ast.annotations?.identifier).toBe("Orchestration.Verdict")
    expect(Orchestration.NodeResult.ast.annotations?.identifier).toBe("Orchestration.NodeResult")
    expect(Orchestration.RunResult.ast.annotations?.identifier).toBe("Orchestration.RunResult")
  })

  test("NodeID trims outer whitespace and rejects blank strings", () => {
    const decode = Schema.decodeUnknownSync(Orchestration.NodeID)
    expect(String(decode("  15-1252.00  "))).toBe("15-1252.00")
    expect(String(decode("4.A.1.a.1.I01.D01"))).toBe("4.A.1.a.1.I01.D01")
    expect(() => decode("")).toThrow()
    expect(() => decode("   ")).toThrow()
  })

  test("Kind, Level and Template match closed literal sets and reject unknown values", () => {
    const kinds = [
      "root",
      "major-group-lead",
      "minor-group-lead",
      "broad-occupation-lead",
      "occupation-agent",
      "general-activity",
      "intermediate-activity",
      "detailed-activity",
      "engine-role",
      "extension-lead",
      "extension-agent",
      "verifier",
    ] as const
    expect(kinds.map((value) => Schema.decodeUnknownSync(Orchestration.Kind)(value))).toEqual([...kinds])
    expect(kinds.length).toBe(12)
    expect(() => Schema.decodeUnknownSync(Orchestration.Kind)("unknown-kind")).toThrow()

    const levels = ["L0", "L1", "L2", "L3", "L4", "A1", "A2", "A3", "E1", "E2", "E3", "E4", "X1", "X", "LN"] as const
    expect(levels.map((value) => Schema.decodeUnknownSync(Orchestration.Level)(value))).toEqual([...levels])
    expect(() => Schema.decodeUnknownSync(Orchestration.Level)("L9")).toThrow()

    const templates = ["root", "lead", "worker", "verifier", "engine"] as const
    expect(templates.map((value) => Schema.decodeUnknownSync(Orchestration.Template)(value))).toEqual([...templates])
    expect(templates.length).toBe(5)
    expect(() => Schema.decodeUnknownSync(Orchestration.Template)("other")).toThrow()
  })

  test("Row and Node round-trip and omit parent and gate when absent", () => {
    const rootInput = {
      id: "ROOT",
      name: "Master Root Orchestrator",
      kind: "root",
      level: "L0",
      detail: "Plans, sets budget and depth, locks root contract.",
    } as const
    const decodedRoot = Schema.decodeUnknownSync(Orchestration.Row)(rootInput)
    expect(decodedRoot.parent).toBeUndefined()
    expect(decodedRoot.gate).toBeUndefined()
    const encodedRoot = Schema.encodeSync(Orchestration.Row)(decodedRoot)
    expect(encodedRoot).toEqual(rootInput)
    expect(encodedRoot).not.toHaveProperty("parent")
    expect(encodedRoot).not.toHaveProperty("gate")

    const nodeInput = {
      id: "H5.4.1.1",
      name: "Depth Guard",
      kind: "engine-role",
      level: "E4",
      parent: "H5.4.1",
      detail: "Refuses spawns deeper than maxDepth. Gate: Spawn at depth maxDepth+1 is refused.",
      gate: "Spawn at depth maxDepth+1 is refused.",
      template: "engine",
      path: ["ROOT", "H5", "H5.4", "H5.4.1", "H5.4.1.1"],
      children: [],
    } as const
    const decodedNode = Schema.decodeUnknownSync(Orchestration.Node)(nodeInput)
    expect(Schema.encodeSync(Orchestration.Node)(decodedNode)).toEqual(nodeInput)
  })

  test("ConfigFlag registers orchestration without making it opt-in-only", () => {
    expect(ConfigFlag.registry.orchestration).toBe(
      "Enable the registry-driven agent orchestration spine (experimental)",
    )
    expect(ConfigFlag.optInOnly.has("orchestration")).toBe(false)
  })

  test("Phase 2 contracts round-trip, reject invalid bounds, and omit absent optionals", () => {
    const routes = ["fast", "hierarchy", "residual"] as const
    expect(routes.map((value) => Schema.decodeUnknownSync(Orchestration.Route)(value))).toEqual([...routes])
    expect(() => Schema.decodeUnknownSync(Orchestration.Route)("other")).toThrow()

    const outcomes = ["passed", "failed", "escalated"] as const
    expect(outcomes.map((value) => Schema.decodeUnknownSync(Orchestration.Outcome)(value))).toEqual([...outcomes])
    expect(() => Schema.decodeUnknownSync(Orchestration.Outcome)("pending")).toThrow()

    const contractInput = {
      version: 1,
      nodeID: "47-2152.00",
      mission: "Install plumbing",
      goal: "Repair pipes",
      acceptance: ["Pipes hold pressure"],
      writeScope: ["src/plumbing/*"],
      forbidden: ["Editing outside write scope"],
      amendments: [],
    } as const
    const decodedContract = Schema.decodeUnknownSync(Orchestration.Contract)(contractInput)
    expect(Schema.encodeSync(Orchestration.Contract)(decodedContract)).toEqual(contractInput)
    expect(() => Schema.decodeUnknownSync(Orchestration.Contract)({ ...contractInput, version: 0 })).toThrow()

    const escalationInput = { blocker: "LIB-LACKS-X", proposedChange: "Use Y" } as const
    const decodedEscalation = Schema.decodeUnknownSync(Orchestration.Escalation)(escalationInput)
    expect(Schema.encodeSync(Orchestration.Escalation)(decodedEscalation)).toEqual(escalationInput)

    const verdictInput = { pass: true, findings: [] } as const
    const decodedVerdict = Schema.decodeUnknownSync(Orchestration.Verdict)(verdictInput)
    expect(Schema.encodeSync(Orchestration.Verdict)(decodedVerdict)).toEqual(verdictInput)

    const escalatedResultInput = {
      nodeID: "47-2152.00",
      sessionID: "ses_node_1",
      outcome: "escalated",
      hops: 1,
      attempts: 1,
      contractVersion: 1,
      summary: "Escalated blocker",
      escalation: escalationInput,
    } as const
    const decodedEscalated = Schema.decodeUnknownSync(Orchestration.NodeResult)(escalatedResultInput)
    expect(decodedEscalated.verdict).toBeUndefined()
    const encodedEscalated = Schema.encodeSync(Orchestration.NodeResult)(decodedEscalated)
    expect(encodedEscalated).toEqual(escalatedResultInput)
    expect(encodedEscalated).not.toHaveProperty("verdict")

    const passedResultInput = {
      nodeID: "47-2152.00",
      sessionID: "ses_node_2",
      outcome: "passed",
      hops: 1,
      attempts: 1,
      contractVersion: 2,
      summary: "Completed plumbing",
      verdict: verdictInput,
    } as const
    const decodedPassed = Schema.decodeUnknownSync(Orchestration.NodeResult)(passedResultInput)
    expect(decodedPassed.escalation).toBeUndefined()
    const encodedPassed = Schema.encodeSync(Orchestration.NodeResult)(decodedPassed)
    expect(encodedPassed).toEqual(passedResultInput)
    expect(encodedPassed).not.toHaveProperty("escalation")

    expect(() => Schema.decodeUnknownSync(Orchestration.NodeResult)({ ...passedResultInput, hops: 0 })).toThrow()
    expect(() => Schema.decodeUnknownSync(Orchestration.NodeResult)({ ...passedResultInput, attempts: 0 })).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(Orchestration.NodeResult)({ ...passedResultInput, contractVersion: 0 }),
    ).toThrow()

    const runResultInput = {
      route: "fast",
      hops: 1,
      outcome: "passed",
      summary: "Completed plumbing",
      results: [passedResultInput],
    } as const
    const decodedRun = Schema.decodeUnknownSync(Orchestration.RunResult)(runResultInput)
    expect(Schema.encodeSync(Orchestration.RunResult)(decodedRun)).toEqual(runResultInput)
    expect(() => Schema.decodeUnknownSync(Orchestration.RunResult)({ ...runResultInput, hops: 0 })).toThrow()
  })

  test("node session IDs are prefixed, descending, and distinguishable from other sessions", () => {
    const ids = Array.from({ length: 50 }, () => Orchestration.nodeSessionID())
    ids.forEach((id) => {
      expect(id.startsWith("ses_orc_")).toBe(true)
      expect(Schema.decodeUnknownSync(SessionID)(id)).toBe(id)
      expect(Orchestration.isNodeSession(id)).toBe(true)
    })
    ids.slice(1).forEach((id, index) => expect(id < ids[index]!).toBe(true))
    expect(Orchestration.isNodeSession(SessionID.create())).toBe(false)
    expect(Orchestration.isNodeSession(Automation.runSessionID(Automation.ID.make("aut_x"), 1))).toBe(false)
  })

  test("run IDs are prefixed and descending; tiers and ledger events are closed sets", () => {
    const ids = Array.from({ length: 20 }, () => Orchestration.RunID.create())
    ids.forEach((id) => expect(id.startsWith("orn_")).toBe(true))
    ids.slice(1).forEach((id, index) => expect(id < ids[index]!).toBe(true))
    expect(() => Schema.decodeUnknownSync(Orchestration.RunID)("ses_x")).toThrow()
    expect(Orchestration.Tier.literals).toEqual(["frontier", "mid", "cheap", "inherit"])
    expect(Orchestration.Event.Definitions.map((definition) => definition.type)).toEqual([
      "orchestration.run.started",
      "orchestration.node.started",
      "orchestration.node.promoted",
      "orchestration.node.recovered",
      "orchestration.node.tainted",
      "orchestration.node.ended",
      "orchestration.verifier.started",
      "orchestration.verifier.ended",
      "orchestration.run.ended",
      "orchestration.lesson.recorded",
      "orchestration.lessons.pruned",
      "orchestration.node.signed",
      "orchestration.work_order.issued",
    ])
    Orchestration.Event.Definitions.forEach((definition) =>
      expect(definition.durability).toBe(
        definition.type.startsWith("orchestration.verifier.") ? "ephemeral" : "durable",
      ),
    )
  })

  test("experimental.orchestration accepts a boolean or settings", () => {
    const decode = Schema.decodeUnknownSync(ConfigExperimental.Info)
    expect(decode({ orchestration: true }).orchestration).toBe(true)
    const settings = decode({
      orchestration: {
        directory: "/data",
        limits: { max_depth: 2, max_total_cost_usd: 0.5, node_timeout: "5 minutes" },
        tiers: { cheap: "test/cheap", frontier: { providerID: "test", model: "big" } },
        redact: false,
      },
    }).orchestration
    expect(typeof settings).toBe("object")
    if (typeof settings !== "object") return
    expect(settings.limits?.max_depth).toBe(2)
    expect(String(settings.tiers?.cheap?.providerID)).toBe("test")
    expect(String(settings.tiers?.cheap?.model)).toBe("cheap")
    expect(() => decode({ orchestration: { limits: { max_depth: 0 } } })).toThrow()
    expect(() => decode({ orchestration: { limits: { max_total_cost_usd: -1 } } })).toThrow()
  })
})

describe("Executive Kernel shared schemas (Phase 1.1)", () => {
  const shaA = "a".repeat(64)
  const shaB = "b".repeat(64)
  const runID = Orchestration.RunID.make("orn_01testrun")
  const nodeID = Orchestration.NodeID.make("15-1252.00")
  const sessionID = SessionID.make("ses_exec_1")

  const expectValid = <S extends Schema.Top & { readonly DecodingServices: never }>(
    schema: S,
    input: unknown,
  ): S["Type"] => {
    const result = Orchestration.decodeValidated(schema, input)
    expect(Result.isSuccess(result)).toBe(true)
    if (Result.isFailure(result)) throw new Error(result.failure.message)
    return result.success
  }

  const expectInvalid = <S extends Schema.Top & { readonly DecodingServices: never }>(
    schema: S,
    input: unknown,
  ): Orchestration.ValidationError => {
    const result = Orchestration.decodeValidated(schema, input)
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isSuccess(result)) throw new Error("Expected validation failure")
    return result.failure
  }

  test("ConfigFlag registers executive_kernel with a clear description and ConfigExperimental decodes it", () => {
    expect(typeof ConfigFlag.registry.executive_kernel).toBe("string")
    expect(ConfigFlag.registry.executive_kernel.length).toBeGreaterThan(40)
    expect(ConfigFlag.optInOnly.has("executive_kernel")).toBe(false)
    const decode = Schema.decodeUnknownSync(ConfigExperimental.Info)
    expect(decode({ executive_kernel: true }).executive_kernel).toBe(true)
    expect(decode({ executive_kernel: false }).executive_kernel).toBe(false)
    expect(() => decode({ executive_kernel: "yes" })).toThrow()
  })

  test("Phase 1.1 schemas carry unique Orchestration.* identifiers, stay codegen-portable, and avoid core/server imports", async () => {
    const schemas = [
      Orchestration.ExecutiveDecisionID,
      Orchestration.BlackboardEntryID,
      Orchestration.ArtifactRecordID,
      Orchestration.VerificationEvidenceID,
      Orchestration.TaskID,
      Orchestration.TaskTransitionID,
      Orchestration.OperationID,
      Orchestration.IdempotencyKey,
      Orchestration.ArtifactRef,
      Orchestration.BlackboardRef,
      Orchestration.BlobRef,
      Orchestration.ResourceRef,
      Orchestration.ExecutiveMode,
      Orchestration.ExecutiveDecision,
      Orchestration.BlackboardEntry,
      Orchestration.ArtifactDependency,
      Orchestration.ArtifactRecord,
      Orchestration.VerificationEvidence,
      Orchestration.TaskState,
      Orchestration.TaskStateTransition,
      Orchestration.OperationLedgerEntry,
      Orchestration.KernelEvent,
      Orchestration.ValidationIssue,
    ]
    const identifiers = schemas.map((schema) => SchemaAST.resolveIdentifier(schema.ast))
    expect(identifiers.every((id) => typeof id === "string" && id.startsWith("Orchestration."))).toBe(true)
    expect(new Set(identifiers).size).toBe(identifiers.length)

    // Every exported wire schema must convert cleanly for client/OpenAPI codegen (no non-portable Schema.makeFilter).
    for (const schema of schemas) {
      const representations = SchemaRepresentation.toRepresentations([Schema.toType(schema).ast])
      expect(() => SchemaRepresentation.toCodeDocument(representations)).not.toThrow()
    }

    for (const rel of ["../src/orchestration.ts", "../src/config/flag.ts"]) {
      const source = await Bun.file(new URL(rel, import.meta.url)).text()
      expect(source).not.toMatch(/@opencode\/(?:core|server)/)
      expect(source).not.toMatch(/from\s+["'][^"']*(?:\/core\/|\/server\/)/)
    }
  })

  test("Phase 1.1 branded IDs and zero-copy resource references validate prefixes, URI-safe suffixes, and checksums", () => {
    expect(Orchestration.ExecutiveDecisionID.create()).toStartWith("exd_")
    expect(Orchestration.BlackboardEntryID.create()).toStartWith("blk_")
    expect(Orchestration.ArtifactRecordID.create()).toStartWith("art_")
    expect(Orchestration.VerificationEvidenceID.create()).toStartWith("evd_")
    expect(Orchestration.TaskID.create()).toStartWith("tsk_")
    expect(Orchestration.TaskTransitionID.create()).toStartWith("ttr_")
    expect(Orchestration.OperationID.create()).toStartWith("opr_")

    // Reject wrong prefixes, bare prefixes with empty suffix, and URI-unsafe slashes/spaces.
    for (const bad of ["wrong_1", "exd_", "exd_a/b", "exd_a b"])
      expect(() => Schema.decodeUnknownSync(Orchestration.ExecutiveDecisionID)(bad)).toThrow()
    for (const bad of ["wrong_1", "blk_", "blk_a/b", "blk_a b"])
      expect(() => Schema.decodeUnknownSync(Orchestration.BlackboardEntryID)(bad)).toThrow()
    for (const bad of ["wrong_1", "art_", "art_foo/bar", "art_a b"])
      expect(() => Schema.decodeUnknownSync(Orchestration.ArtifactRecordID)(bad)).toThrow()
    for (const bad of ["wrong_1", "evd_", "evd_a/b"])
      expect(() => Schema.decodeUnknownSync(Orchestration.VerificationEvidenceID)(bad)).toThrow()
    for (const bad of ["wrong_1", "tsk_", "tsk_a/b"])
      expect(() => Schema.decodeUnknownSync(Orchestration.TaskID)(bad)).toThrow()
    for (const bad of ["wrong_1", "ttr_", "ttr_a/b"])
      expect(() => Schema.decodeUnknownSync(Orchestration.TaskTransitionID)(bad)).toThrow()
    for (const bad of ["wrong_1", "opr_", "opr_a/b"])
      expect(() => Schema.decodeUnknownSync(Orchestration.OperationID)(bad)).toThrow()

    expect(String(Schema.decodeUnknownSync(Orchestration.IdempotencyKey)("  idem-key-1  "))).toBe("idem-key-1")
    expect(() => Schema.decodeUnknownSync(Orchestration.IdempotencyKey)("   ")).toThrow()

    const decodeRef = Schema.decodeUnknownSync(Orchestration.ResourceRef)
    expect(String(decodeRef(`artifact://art_123@${shaA}`))).toBe(`artifact://art_123@${shaA}`)
    expect(String(decodeRef("blackboard://orn_123/blk_456"))).toBe("blackboard://orn_123/blk_456")
    expect(String(decodeRef(`blob://${shaB}`))).toBe(`blob://${shaB}`)
    expect(() => decodeRef("artifact://art_123@not-a-sha")).toThrow()
    expect(() => decodeRef("blackboard://bad_run/blk_456")).toThrow()
    expect(() => decodeRef("https://example.com/file")).toThrow()
  })

  test("ExecutiveDecision discriminates all 4 modes, defaults omitted/undefined schemaVersion, and enforces bounds", () => {
    const decode = Schema.decodeUnknownSync(Orchestration.ExecutiveDecision)
    const encode = Schema.encodeSync(Orchestration.ExecutiveDecision)

    const base = {
      id: "exd_01decision",
      objective: "Fix flaky unit test in packages/schema",
      complexity: "low",
      ambiguity: 0.1,
      confidence: 0.95,
      reasoningSummary: "Single file targeted fix with deterministic verification.",
      assumptions: [
        {
          id: "asm_1",
          statement: "Existing test fixture reflects current contract.",
          confidence: 0.9,
          status: "unverified",
          impact: "low",
        },
      ],
      correlation: { runID, sessionID, nodeID, traceID: "trc_1" },
      provenance: { source: "executive", actor: "cognitive-executive", model: "anthropic/claude-sonnet" },
      executionPolicy: {
        modelProfile: "balanced",
        maxBudgetUsd: 1.5,
        requireIndependentVerifier: false,
        experimental: { policyVersion: "exp-1" },
      },
      timeCreated: 1_700_000_000_000,
    } as const

    const direct = decode({
      ...base,
      mode: "direct",
      fastPathReason: "Single-file edit with clear acceptance criteria.",
      targetFiles: ["packages/schema/src/orchestration.ts"],
    })
    expect(direct.mode).toBe("direct")
    expect(direct.schemaVersion).toBe(1)
    expect(encode(direct)).not.toHaveProperty("clarifyingQuestion")
    // Explicit undefined schemaVersion also defaults to 1.
    expect(
      decode({
        ...base,
        schemaVersion: undefined,
        mode: "direct",
        fastPathReason: "Single-file edit with clear acceptance criteria.",
      }).schemaVersion,
    ).toBe(1)

    const specialized = decode({
      ...base,
      schemaVersion: 1,
      mode: "specialized",
      domain: "finance",
      skillAllocation: {
        topology: "single",
        skills: ["financial-modeling"],
        isolation: {
          topology: "single",
          contextMode: "private",
          sandbox: "worktree",
          loadedSkills: ["financial-modeling"],
        },
      },
      contractPreview: {
        goal: "Build a 12-month personal cashflow plan",
        assumptions: ["Monthly income is net of taxes"],
        checks: ["Formula recalculation matches totals"],
      },
      openQuestions: ["Include investment accounts?"],
    })
    expect(specialized.mode).toBe("specialized")
    expect(encode(specialized).schemaVersion).toBe(1)

    const orchestrated = decode({
      ...base,
      mode: "orchestrated",
      plannedNodes: ["15-1252.00", "13-2051.00"],
      parallelism: 2,
      requiresBlackboard: true,
    })
    expect(orchestrated.mode).toBe("orchestrated")

    const qualityFirst = decode({
      ...base,
      mode: "quality_first",
      plannedNodes: ["15-1252.00"],
      branches: 2,
      independentVerifierRequired: true,
      verificationMethods: ["deterministic", "rubric"],
    })
    expect(qualityFirst.mode).toBe("quality_first")

    expect(() => decode({ ...base, mode: "unknown_mode" })).toThrow()
    expect(() => decode({ ...base, mode: "direct", fastPathReason: "ok", confidence: 1.5 })).toThrow()
    expect(() => decode({ ...base, mode: "direct", fastPathReason: "ok", ambiguity: -0.1 })).toThrow()
    expect(() => decode({ ...base, mode: "direct", fastPathReason: "ok", schemaVersion: 0 })).toThrow()
    expect(() =>
      decode({
        ...base,
        mode: "quality_first",
        plannedNodes: ["15-1252.00"],
        branches: 2,
        independentVerifierRequired: false,
        verificationMethods: ["deterministic"],
      }),
    ).toThrow()
    expect(() =>
      decode({
        ...base,
        mode: "quality_first",
        plannedNodes: ["15-1252.00"],
        branches: 2,
        independentVerifierRequired: true,
        verificationMethods: [],
      }),
    ).toThrow()
  })

  test("BlackboardEntry enforces epistemic status, artifact_ref handle, monotonic revisions, and timestamps", () => {
    const encode = Schema.encodeSync(Orchestration.BlackboardEntry)

    const fact = expectValid(Orchestration.BlackboardEntry, {
      id: "blk_01fact",
      runID,
      authorNodeID: nodeID,
      kind: "fact",
      scope: "run",
      key: "revenue_2026",
      value: { amount: 120000, currency: "USD" },
      confidence: 1,
      status: "verified",
      verified: true,
      evidenceID: "evd_01check",
      revision: 2,
      previousRevision: 1,
      permissionScope: { readScopes: ["run"], writeScopes: ["node:15-1252.00"] },
      timeCreated: 1000,
      timeUpdated: 2000,
    })
    expect(fact.schemaVersion).toBe(1)
    expect(encode(fact)).not.toHaveProperty("artifactRef")

    const refEntry = expectValid(Orchestration.BlackboardEntry, {
      id: "blk_02ref",
      runID,
      authorNodeID: nodeID,
      kind: "artifact_ref",
      scope: "run",
      key: "budget_sheet",
      value: { label: "Budget Workbook" },
      confidence: 0.9,
      status: "unverified",
      verified: false,
      artifactRef: `artifact://art_01@${shaA}`,
      revision: 1,
      timeCreated: 1000,
      timeUpdated: 1000,
    })
    expect(refEntry.kind).toBe("artifact_ref")

    // Contradictory verified/status combinations are rejected.
    expect(expectInvalid(Orchestration.BlackboardEntry, { ...encode(fact), status: "unverified", verified: true }).issues[0]?.path).toEqual(["status"])
    expect(expectInvalid(Orchestration.BlackboardEntry, { ...encode(fact), status: "disputed", verified: true }).issues[0]?.path).toEqual(["status"])
    expect(expectInvalid(Orchestration.BlackboardEntry, { ...encode(fact), status: "verified", verified: false }).issues[0]?.path).toEqual(["verified"])
    // Non-monotonic revision is rejected.
    expect(expectInvalid(Orchestration.BlackboardEntry, { ...encode(fact), revision: 2, previousRevision: 2 }).issues[0]?.path).toEqual(["previousRevision"])
    // artifact_ref without handle is rejected.
    expect(expectInvalid(Orchestration.BlackboardEntry, { ...encode(refEntry), artifactRef: undefined }).issues[0]?.path).toEqual(["artifactRef"])
    // Inverted timestamps are rejected.
    expect(expectInvalid(Orchestration.BlackboardEntry, { ...encode(fact), timeCreated: 3000, timeUpdated: 2000 }).issues[0]?.path).toEqual(["timeUpdated"])
  })

  test("ArtifactRecord enforces checksums, URI consistency, dependency integrity, timestamps, and evidence-gated verification", () => {
    const encode = Schema.encodeSync(Orchestration.ArtifactRecord)

    const base = {
      id: "art_01report",
      runID,
      nodeID,
      kind: "pdf",
      path: "outputs/report.pdf",
      uri: `artifact://art_01report@${shaA}`,
      mediaType: "application/pdf",
      sizeBytes: 42_000,
      owner: { nodeID, sessionID, agentRole: "documents", worktree: "/tmp/wt-1" },
      version: 1,
      sha256: shaA,
      dependencies: [
        {
          artifactID: "art_00source",
          uri: `artifact://art_00source@${shaB}`,
          sha256: shaB,
          relation: "derived_from",
        },
      ],
      lifecycle: "verified",
      valid: true,
      evidenceIDs: ["evd_01render"],
      provenance: { source: "specialist", actor: "documents-specialist", nodeID, sessionID },
      timeCreated: 1000,
      timeUpdated: 1500,
    } as const

    const decoded = expectValid(Orchestration.ArtifactRecord, base)
    expect(decoded.schemaVersion).toBe(1)
    expect(encode(decoded).sha256).toBe(shaA)

    // Verified artifacts require evidence and valid: true.
    expect(expectInvalid(Orchestration.ArtifactRecord, { ...base, evidenceIDs: [] }).issues[0]?.path).toEqual(["evidenceIDs"])
    expect(expectInvalid(Orchestration.ArtifactRecord, { ...base, evidenceIDs: undefined }).issues[0]?.path).toEqual(["evidenceIDs"])
    expect(expectInvalid(Orchestration.ArtifactRecord, { ...base, valid: false }).issues[0]?.path).toEqual(["valid"])
    // Invalidated artifacts cannot be valid: true.
    expect(expectInvalid(Orchestration.ArtifactRecord, { ...base, lifecycle: "invalidated", valid: true }).issues[0]?.path).toEqual(["valid"])
    // URI must match artifact://<id>@<sha256>.
    expect(expectInvalid(Orchestration.ArtifactRecord, { ...base, uri: `artifact://art_01report@${shaB}` }).issues[0]?.path).toEqual(["uri"])
    // Self-dependency is forbidden.
    expect(
      expectInvalid(Orchestration.ArtifactRecord, {
        ...base,
        dependencies: [{ artifactID: "art_01report", relation: "derived_from" }],
      }).issues[0]?.path,
    ).toEqual(["dependencies", 0, "artifactID"])
    // Conflicting dependency artifactID / uri / sha256 is forbidden.
    expect(
      expectInvalid(Orchestration.ArtifactRecord, {
        ...base,
        dependencies: [
          {
            artifactID: "art_00source",
            uri: `artifact://art_999other@${shaB}`,
            sha256: shaB,
            relation: "derived_from",
          },
        ],
      }).issues[0]?.path,
    ).toEqual(["dependencies", 0, "uri"])
    expect(
      expectInvalid(Orchestration.ArtifactRecord, {
        ...base,
        dependencies: [
          {
            artifactID: "art_00source",
            uri: `artifact://art_00source@${shaA}`,
            sha256: shaB,
            relation: "derived_from",
          },
        ],
      }).issues[0]?.path,
    ).toEqual(["dependencies", 0, "uri"])
    // Inverted timeUpdated is rejected.
    expect(expectInvalid(Orchestration.ArtifactRecord, { ...base, timeCreated: 2000, timeUpdated: 1500 }).issues[0]?.path).toEqual(["timeUpdated"])
    // Malformed SHA-256 is rejected at schema decode.
    expect(() => Schema.decodeUnknownSync(Orchestration.ArtifactRecord)({ ...base, sha256: "abc123", uri: undefined })).toThrow()
  })

  test("VerificationEvidence enforces verdict/passed consistency and non-empty acceptance criteria", () => {
    const encode = Schema.encodeSync(Orchestration.VerificationEvidence)

    const passing = expectValid(Orchestration.VerificationEvidence, {
      id: "evd_01test",
      runID,
      nodeID,
      artifactID: "art_01report",
      taskID: "tsk_01",
      verifierKind: "deterministic",
      acceptanceCriteria: ["bun test passes with 0 failures"],
      method: "bun test",
      verdict: "pass",
      passed: true,
      summary: "All 125 schema tests passed.",
      findings: [{ severity: "info", message: "Zero regressions detected." }],
      supportingRefs: [`blob://${shaA}`],
      independent: true,
      confidence: 1,
      timeCreated: 2000,
    })
    expect(passing.schemaVersion).toBe(1)
    expect(encode(passing).verdict).toBe("pass")

    const failing = expectValid(Orchestration.VerificationEvidence, {
      ...encode(passing),
      verdict: "fail",
      passed: false,
      findings: [{ severity: "error", message: "Formula sum mismatch in B14", location: "Sheet1!B14" }],
    })
    expect(failing.passed).toBe(false)

    // Contradictory passed/verdict pairs are rejected.
    expect(expectInvalid(Orchestration.VerificationEvidence, { ...encode(passing), verdict: "fail", passed: true }).issues[0]?.path).toEqual(["passed"])
    expect(expectInvalid(Orchestration.VerificationEvidence, { ...encode(passing), verdict: "pass", passed: false }).issues[0]?.path).toEqual(["passed"])
    expect(expectInvalid(Orchestration.VerificationEvidence, { ...encode(passing), verdict: "inconclusive", passed: true }).issues[0]?.path).toEqual(["passed"])
    // Empty acceptance criteria is rejected.
    expect(() => Schema.decodeUnknownSync(Orchestration.VerificationEvidence)({ ...encode(passing), acceptanceCriteria: [] })).toThrow()
  })

  test("TaskStateTransition enforces the durable FSM, cancellation/recovery edges, revision guards, and evidence gate", () => {
    const encode = Schema.encodeSync(Orchestration.TaskStateTransition)
    const base = {
      id: "ttr_01",
      taskID: "tsk_01",
      runID,
      nodeID,
      attempt: 1,
      revision: 1,
      reason: "Initial enqueue",
      idempotencyKey: "tsk_01:rev:1",
      timestamp: 1000,
    } as const

    // Valid lifecycle path including round-trip encode/decode and recovery loop.
    const queued = expectValid(Orchestration.TaskStateTransition, {
      ...base,
      fromState: null,
      toState: "queued",
      expectedRevision: 0,
    })
    expect(queued.toState).toBe("queued")
    expect(Schema.decodeUnknownSync(Orchestration.TaskStateTransition)(encode(queued))).toEqual(queued)

    expect(
      expectValid(Orchestration.TaskStateTransition, {
        ...base,
        fromState: "queued",
        toState: "allocated",
        revision: 2,
        expectedRevision: 1,
        isolation: {
          topology: "isolated",
          contextMode: "private",
          sandbox: "bwrap",
          loadedSkills: ["effect"],
          excludedSkills: ["legacy-skill"],
        },
      }).toState,
    ).toBe("allocated")
    expect(expectValid(Orchestration.TaskStateTransition, { ...base, fromState: "allocated", toState: "recovery_replanning", revision: 3 }).toState).toBe("recovery_replanning")
    expect(expectValid(Orchestration.TaskStateTransition, { ...base, fromState: "recovery_replanning", toState: "allocated", revision: 4 }).toState).toBe("allocated")
    expect(expectValid(Orchestration.TaskStateTransition, { ...base, fromState: "allocated", toState: "executing", revision: 5 }).toState).toBe("executing")
    expect(expectValid(Orchestration.TaskStateTransition, { ...base, fromState: "executing", toState: "verifying", revision: 6 }).toState).toBe("verifying")
    expect(
      expectValid(Orchestration.TaskStateTransition, {
        ...base,
        fromState: "verifying",
        toState: "recovery_replanning",
        revision: 7,
        recovery: {
          action: "switch_model",
          failureKind: "verification_fail",
          retryCount: 1,
          escalatedFrom: "specialized",
          diagnosis: "Initial model missed edge case.",
        },
      }).toState,
    ).toBe("recovery_replanning")
    expect(expectValid(Orchestration.TaskStateTransition, { ...base, fromState: "recovery_replanning", toState: "executing", revision: 8 }).toState).toBe("executing")
    expect(
      expectValid(Orchestration.TaskStateTransition, {
        ...base,
        fromState: "verifying",
        toState: "verified_completion",
        revision: 9,
        evidenceIDs: ["evd_01test"],
      }).toState,
    ).toBe("verified_completion")

    // All non-terminal states can transition to cancelled.
    for (const activeState of ["queued", "allocated", "executing", "verifying", "recovery_replanning"] as const) {
      expect(
        expectValid(Orchestration.TaskStateTransition, {
          ...base,
          fromState: activeState,
          toState: "cancelled",
          revision: 2,
        }).toState,
      ).toBe("cancelled")
    }

    // Helper agrees with state machine rules.
    expect(Orchestration.isValidTaskTransition(null, "queued")).toBe(true)
    expect(Orchestration.isValidTaskTransition("verifying", "verified_completion")).toBe(true)
    expect(Orchestration.isValidTaskTransition("verified_completion", "executing")).toBe(false)

    // Invalid transitions are rejected.
    expect(expectInvalid(Orchestration.TaskStateTransition, { ...base, fromState: null, toState: "executing" }).issues[0]?.path).toEqual(["toState"])
    expect(expectInvalid(Orchestration.TaskStateTransition, { ...base, fromState: "queued", toState: "verified_completion", evidenceIDs: ["evd_1"] }).issues[0]?.path).toEqual(["toState"])
    expect(expectInvalid(Orchestration.TaskStateTransition, { ...base, fromState: "executing", toState: "verified_completion", evidenceIDs: ["evd_1"] }).issues[0]?.path).toEqual(["toState"])
    expect(expectInvalid(Orchestration.TaskStateTransition, { ...base, fromState: "verified_completion", toState: "executing" }).issues[0]?.path).toEqual(["toState"])
    expect(expectInvalid(Orchestration.TaskStateTransition, { ...base, fromState: "cancelled", toState: "queued" }).issues[0]?.path).toEqual(["toState"])
    expect(expectInvalid(Orchestration.TaskStateTransition, { ...base, fromState: "executing", toState: "executing" }).issues[0]?.path).toEqual(["toState"])
    // Evidence-based completion gate: verified_completion requires evidenceIDs.
    expect(expectInvalid(Orchestration.TaskStateTransition, { ...base, fromState: "verifying", toState: "verified_completion" }).issues[0]?.path).toEqual(["evidenceIDs"])
    expect(expectInvalid(Orchestration.TaskStateTransition, { ...base, fromState: "verifying", toState: "verified_completion", evidenceIDs: [] }).issues[0]?.path).toEqual(["evidenceIDs"])
    // Stale expectedRevision is rejected.
    expect(expectInvalid(Orchestration.TaskStateTransition, { ...base, fromState: "queued", toState: "allocated", revision: 3, expectedRevision: 1 }).issues[0]?.path).toEqual(["expectedRevision"])
  })

  test("OperationLedgerEntry enforces idempotency, attempt bounds, error presence, timestamps, and causal correlation", () => {
    const encode = Schema.encodeSync(Orchestration.OperationLedgerEntry)

    const succeeded = expectValid(Orchestration.OperationLedgerEntry, {
      operationID: "opr_01write",
      runID,
      nodeID,
      taskID: "tsk_01",
      commandType: "write_blackboard",
      idempotencyKey: "cmd:write_blackboard:1",
      actor: "kernel",
      status: "succeeded",
      attempt: 1,
      maxAttempts: 3,
      revision: 1,
      payload: { key: "revenue_2026" },
      resultRef: "blackboard://orn_01testrun/blk_01fact",
      resultSummary: "Persisted revision 1.",
      correlation: {
        runID,
        sessionID,
        operationID: "opr_01write",
        parentOperationID: "opr_00mission",
        causationID: "evt_01cause",
      },
      timeCreated: 1000,
      timeUpdated: 1050,
      timeCompleted: 1100,
    })
    expect(succeeded.schemaVersion).toBe(1)
    expect(encode(succeeded)).not.toHaveProperty("error")

    const failed = expectValid(Orchestration.OperationLedgerEntry, {
      ...encode(succeeded),
      status: "failed",
      attempt: 3,
      maxAttempts: 3,
      error: { code: "E_CONFLICT", message: "Stale revision", retryable: true },
      recovery: { action: "retry", failureKind: "tool_error", retryCount: 2 },
    })
    expect(failed.error?.code).toBe("E_CONFLICT")

    // Failed operations must record an error.
    expect(expectInvalid(Orchestration.OperationLedgerEntry, { ...encode(succeeded), status: "failed", error: undefined }).issues[0]?.path).toEqual(["error"])
    // Attempt cannot exceed maxAttempts.
    expect(expectInvalid(Orchestration.OperationLedgerEntry, { ...encode(succeeded), attempt: 4, maxAttempts: 3 }).issues[0]?.path).toEqual(["attempt"])
    // Inverted timeUpdated and timeCompleted are rejected.
    expect(expectInvalid(Orchestration.OperationLedgerEntry, { ...encode(succeeded), timeCreated: 2000, timeUpdated: 1500, timeCompleted: 2500 }).issues[0]?.path).toEqual(["timeUpdated"])
    expect(expectInvalid(Orchestration.OperationLedgerEntry, { ...encode(succeeded), timeCreated: 2000, timeUpdated: 2100, timeCompleted: 1500 }).issues[0]?.path).toEqual(["timeCompleted"])
  })

  test("KernelEvent round-trips all 6 variants and decodeValidated reports nested paths and invariant failures", () => {
    const decision = expectValid(Orchestration.ExecutiveDecision, {
      id: "exd_01k",
      mode: "direct",
      objective: "Quick check",
      complexity: "trivial",
      ambiguity: 0,
      confidence: 1,
      reasoningSummary: "Direct edit.",
      assumptions: [],
      fastPathReason: "Single-line edit.",
      timeCreated: 1000,
    })
    const blackboard = expectValid(Orchestration.BlackboardEntry, {
      id: "blk_01k",
      runID,
      authorNodeID: nodeID,
      kind: "finding",
      scope: "run",
      key: "summary",
      value: "ok",
      confidence: 0.8,
      status: "unverified",
      verified: false,
      revision: 1,
      timeCreated: 1000,
      timeUpdated: 1000,
    })
    const artifact = expectValid(Orchestration.ArtifactRecord, {
      id: "art_01k",
      runID,
      nodeID,
      kind: "code",
      path: "src/index.ts",
      owner: { nodeID },
      version: 1,
      sha256: shaA,
      dependencies: [],
      lifecycle: "generated",
      valid: true,
      provenance: { source: "specialist", actor: "engineer" },
      timeCreated: 1000,
    })
    const evidence = expectValid(Orchestration.VerificationEvidence, {
      id: "evd_01k",
      runID,
      nodeID,
      verifierKind: "deterministic",
      acceptanceCriteria: ["check passes"],
      method: "bun test",
      verdict: "pass",
      passed: true,
      summary: "passed",
      findings: [],
      supportingRefs: [],
      independent: true,
      timeCreated: 1000,
    })
    const transition = expectValid(Orchestration.TaskStateTransition, {
      id: "ttr_02",
      taskID: "tsk_01",
      runID,
      nodeID,
      fromState: null,
      toState: "queued",
      attempt: 1,
      revision: 1,
      reason: "Enqueued by kernel",
      idempotencyKey: "tsk_01:enqueue",
      timestamp: 1000,
    })
    const operation = expectValid(Orchestration.OperationLedgerEntry, {
      operationID: "opr_01k",
      runID,
      commandType: "submit_mission",
      idempotencyKey: "mission:1",
      actor: "kernel",
      status: "pending",
      attempt: 1,
      revision: 1,
      payload: { objective: "Quick check" },
      timeCreated: 1000,
    })

    const variants = [
      { type: "executive.decided", decision },
      { type: "blackboard.written", entry: blackboard },
      { type: "artifact.registered", artifact },
      { type: "verification.recorded", evidence },
      { type: "task.transitioned", transition },
      { type: "operation.recorded", entry: operation },
    ] as const

    const encodeEvent = Schema.encodeSync(Orchestration.KernelEvent)
    for (const candidate of variants) {
      const decoded = expectValid(Orchestration.KernelEvent, candidate)
      expect(decoded.type).toBe(candidate.type)
      expect(expectValid(Orchestration.KernelEvent, encodeEvent(decoded))).toEqual(decoded)
    }

    // Reject unknown event discriminator.
    const badDiscriminator = expectInvalid(Orchestration.KernelEvent, { type: "unknown.event", transition })
    expect(badDiscriminator._tag).toBe("Orchestration.ValidationError")
    expect(badDiscriminator.schema).toBe("Orchestration.KernelEvent")

    // Reject nested invariant violation inside KernelEvent with prefixed path.
    const nestedInvariant = expectInvalid(Orchestration.KernelEvent, {
      type: "task.transitioned",
      transition: {
        ...transition,
        fromState: "verifying",
        toState: "verified_completion",
        revision: 2,
      },
    })
    expect(nestedInvariant.issues[0]?.path).toEqual(["transition", "evidenceIDs"])
    expect(nestedInvariant.issues[0]?.message).toContain("evidence")

    // Verify nested array path extraction for structural schema failures.
    const badDependency = expectInvalid(Orchestration.ArtifactRecord, {
      ...artifact,
      dependencies: [{ artifactID: "bad_id", relation: "derived_from" }],
    })
    expect(badDependency._tag).toBe("Orchestration.ValidationError")
    expect(badDependency.schema).toBe("Orchestration.ArtifactRecord")
    expect(badDependency.issues[0]?.path).toEqual(["dependencies", 0, "artifactID"])

    const badAssumption = expectInvalid(Orchestration.ExecutiveDecision, {
      ...decision,
      assumptions: [{ id: "a1", statement: "ok", confidence: 2, status: "unverified", impact: "low" }],
    })
    expect(badAssumption.issues[0]?.path).toEqual(["assumptions", 0, "confidence"])
  })

  test("Phase 1.5/1.6/1.7 ContextDiagnostics, MissionCapsule, ExecutiveWhyView, SteerContract & LiveEvents round-trip cleanly", () => {
    const capsule = Schema.decodeUnknownSync(Orchestration.MissionCapsule)({
      schemaVersion: 1,
      capsuleID: "cap_test_1",
      sessionID: "ses_test_1",
      contractRevision: 2,
      mode: "orchestrated",
      objective: "Ship unified Phase 1",
      requirements: ["Adaptive context", "Verified /why"],
      assumptions: [],
      activeSkills: [{ id: "software-engineering", name: "Software Engineering", version: "1.0.0", topology: "composed" }],
      blackboardRefs: [],
      artifactRefs: [],
      evidenceRefs: [],
      pendingOperationRefs: [],
      lessonRefs: [],
      historicalRefs: [],
      createdAt: 1_700_000_000_000,
    })
    expect(Schema.encodeSync(Orchestration.MissionCapsule)(capsule).capsuleID).toBe("cap_test_1")

    const transfer = Schema.decodeUnknownSync(Orchestration.ContextTransferPacket)({
      kind: "skill_to_skill",
      fromActor: "financial-modeling",
      toActor: "presentation-craft",
      capsule,
      scopedFindings: ["Revenue verified"],
      artifactRefs: [],
      unloadedSkills: ["financial-modeling"],
      invalidatedRefs: [],
      validatedAt: 1_700_000_000_500,
    })
    expect(transfer.unloadedSkills).toEqual(["financial-modeling"])

    const steerReq = Schema.decodeUnknownSync(Orchestration.SteerContractRequest)({
      expectedRevision: 2,
      amendment: "Switch to Mode 4 Quality First",
      modeOverride: "quality_first",
    })
    expect(steerReq.modeOverride).toBe("quality_first")
    expect(() =>
      Schema.decodeUnknownSync(Orchestration.SteerContractRequest)({
        expectedRevision: 0,
        amendment: "   ",
      }),
    ).toThrow()

    const liveTypes = Orchestration.LiveEvent.Definitions.map((def) => def.type)
    expect(liveTypes).toContain("executive.decided")
    expect(liveTypes).toContain("executive.contract.revised")
    expect(liveTypes).toContain("context.assembled")
    expect(liveTypes).toContain("context.compacted")
    expect(liveTypes).toContain("context.transferred")
    expect(liveTypes).toContain("context.conflict")
  })
})
