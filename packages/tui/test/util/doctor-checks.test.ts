import { describe, expect, test } from "bun:test"
import { Doctor } from "../../src/util/doctor-checks"

describe("Doctor diagnostics (E2)", () => {
  test("reports all ok when server, providers, MCP, plugins, skills, db and flags are healthy", () => {
    const checks = Doctor.evaluateDoctorChecks({
      serverReachable: true,
      providersConnected: 2,
      mcpServers: [{ name: "github", status: "connected" }],
      pluginErrors: [],
      skillNames: ["unit-tests", "apprise-notify"],
      databaseBytes: 12 * 1024 * 1024,
      safetyFlagsOn: ["mcp_pin", "device_rules"],
      keelAvailable: true,
    })
    expect(checks.every((check) => check.status === "ok")).toBe(true)
    expect(Doctor.formatDoctorReport(checks)).toContain("✓ Background server: Server reachable")
  })

  test("flags broken MCP servers, plugin errors, duplicate skills, oversized db, and names every fix", () => {
    const checks = Doctor.evaluateDoctorChecks({
      serverReachable: true,
      providersConnected: 0,
      mcpServers: [{ name: "homeassistant", status: "needs_auth" }],
      pluginErrors: [{ name: "broken-plugin", error: "import failed" }],
      skillNames: ["pdf", "pdf", "git-commit"],
      databaseBytes: 620 * 1024 * 1024,
      safetyFlagsOn: [],
      keelAvailable: false,
    })
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]))
    expect(byId.providers!.status).toBe("fail")
    expect(byId.providers!.fixCommand).toBe("/setup")
    expect(byId.mcp!.status).toBe("fail")
    expect(byId.mcp!.fixCommand).toBe("/mcps")
    expect(byId.mcp!.detail).toContain("homeassistant (needs_auth)")
    expect(byId.plugins!.status).toBe("fail")
    expect(byId.skills!.status).toBe("warn")
    expect(byId.skills!.detail).toContain("pdf")
    expect(byId.database!.status).toBe("warn")
    expect(byId.flags!.status).toBe("warn")
    expect(byId.keel!.status).toBe("warn")
  })

  test("reports blackboard contradictions, checksum failures, broken references, and stale artifacts", () => {
    const checks = Doctor.evaluateDoctorChecks({
      serverReachable: true,
      providersConnected: 1,
      mcpServers: [],
      pluginErrors: [],
      skillNames: [],
      safetyFlagsOn: ["mcp_pin"],
      registryDiagnostics: {
        healthy: true,
        blackboardEntries: 4,
        artifacts: 5,
        checksumFailures: 1,
        brokenReferences: 2,
        staleArtifacts: 2,
        contradictions: 1,
      },
    })
    const byId = Object.fromEntries(checks.map((c) => [c.id, c]))
    expect(byId["blackboard-registry"]?.status).toBe("warn")
    expect(byId["blackboard-registry"]?.fixCommand).toBe("/blackboard")
    expect(byId["artifact-integrity"]?.status).toBe("warn")
    expect(byId["artifact-integrity"]?.detail).toContain("1 edited since")
    expect(byId["artifact-integrity"]?.detail).toContain("2 broken reference")
    expect(byId["artifact-integrity"]?.detail).toContain("2 stale")
    expect(byId["artifact-integrity"]?.fixCommand).toBe("/artifacts")
  })
})
