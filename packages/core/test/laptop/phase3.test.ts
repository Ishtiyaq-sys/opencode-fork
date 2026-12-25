import { describe, expect } from "bun:test"
import { existsSync, readFileSync, writeFileSync } from "fs"
import fs from "node:fs/promises"
import { createServer, request as httpRequest } from "http"
import path from "path"
import { LaptopAudit } from "@opencode/core/orchestration/laptop/audit"
import { LaptopCards } from "@opencode/core/orchestration/laptop/cards"
import { LaptopDbus } from "@opencode/core/orchestration/laptop/dbus"
import { LaptopGateway } from "@opencode/core/orchestration/laptop/gateway"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopRecall } from "@opencode/core/orchestration/laptop/recall"
import { LaptopRisk } from "@opencode/core/orchestration/laptop/risk"
import { LaptopSandbox } from "@opencode/core/orchestration/laptop/sandbox"
import { LaptopSecrets } from "@opencode/core/orchestration/laptop/secrets"
import { LaptopSnapshot } from "@opencode/core/orchestration/laptop/snapshot"
import { Permission } from "@opencode/core/permission"
import { SessionMessage } from "@opencode/core/session/message"
import { Duration, Effect, Layer, Ref } from "effect"
import { withEnv } from "../fixture/env"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "../lib/orchestration"
import { executeTool } from "../lib/tool"

// These tests act on a fake real desktop; item 0.6 refuses that while the sandbox is enforced.
const it = testEffect(Layer.succeed(LaptopSandbox.Enforce, false))

describe("Phase 3 — G8: Secret hygiene & credential broker", () => {
  it.live("identifies credential paths & shell commands referencing secrets, and enforces scoped broker rules", () =>
    Effect.sync(() => {
      const home = "/home/tester"
      expect(LaptopSecrets.isCredentialPath("~/.ssh/id_ed25519", home)).toBe(true)
      expect(LaptopSecrets.isCredentialPath("/home/tester/.aws/credentials", home)).toBe(true)
      expect(LaptopSecrets.isCredentialPath("/home/tester/.gnupg/secring.gpg", home)).toBe(true)
      expect(LaptopSecrets.isCredentialPath("/home/tester/.config/gh/hosts.yml", home)).toBe(true)
      expect(LaptopSecrets.isCredentialPath("/home/tester/.kube/config", home)).toBe(true)
      expect(LaptopSecrets.isCredentialPath("/project/.env", home)).toBe(true)
      expect(LaptopSecrets.isCredentialPath("/project/.env.production", home)).toBe(true)
      expect(LaptopSecrets.isCredentialPath("/project/.env.example", home)).toBe(false)
      expect(LaptopSecrets.isCredentialPath("/home/tester/Documents/report.pdf", home)).toBe(false)

      expect(LaptopSecrets.credentialPathInShell("cat ~/.ssh/id_rsa", home)).toBe("~/.ssh/id_rsa")
      expect(LaptopSecrets.credentialPathInShell("ls -la /tmp", home)).toBeUndefined()

      // Scoped broker: task binding, host binding, TTL, maxUses, revokeTask & redaction.
      const broker = LaptopSecrets.createBroker()
      const handle = broker.issue({
        name: "vendor_portal_token",
        value: "tok_broker_ultra_secret_9911",
        taskID: "task_1",
        allowedHosts: ["*.vendor.example"],
        ttlMs: 60_000,
        maxUses: 1,
        now: 1000,
      })
      // Metadata never includes the raw value.
      expect(JSON.stringify(handle)).not.toContain("tok_broker_ultra_secret_9911")
      // Wrong task rejected.
      expect(broker.consume(handle.id, { taskID: "task_2", host: "api.vendor.example", now: 2000 }).ok).toBe(false)
      // Wrong host rejected.
      expect(broker.consume(handle.id, { taskID: "task_1", host: "evil.example", now: 2000 }).ok).toBe(false)
      // Matching task + host succeeds once, then exhausts maxUses.
      const ok = broker.consume(handle.id, { taskID: "task_1", host: "api.vendor.example", now: 2000 })
      expect(ok).toEqual({ ok: true, value: "tok_broker_ultra_secret_9911" })
      expect(broker.consume(handle.id, { taskID: "task_1", host: "api.vendor.example", now: 2001 }).ok).toBe(false)
      // Broker redacts every value it ever issued from logs/frames/chat.
      expect(broker.redact("Sent header tok_broker_ultra_secret_9911 to portal")).toBe("Sent header {{SECRET_REDACTED}} to portal")

      // Revoking a task invalidates active credentials immediately.
      const h2 = broker.issue({ name: "second", value: "sec_val_2222", taskID: "task_rev", now: 1000 })
      expect(broker.revokeTask("task_rev")).toBe(1)
      expect(broker.consume(h2.id, { taskID: "task_rev", now: 1001 }).ok).toBe(false)
    }),
  )

  it.live("refuses typing into a password field in laptop_desktop and refuses credential paths in shell/handoff", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const home = yield* tmpdirScoped()
      const pwTree = JSON.stringify([
        {
          path: [1],
          role: "application",
          name: "LoginApp",
          children: [{ path: [1, 0], role: "password text", name: "Password", secret: true }],
        },
      ])
      const bin = path.join(dir.path, "bin")
      yield* Effect.promise(async () => {
        await fs.mkdir(bin, { recursive: true })
        await fs.writeFile(path.join(bin, "python3"), `#!/bin/sh\necho '${pwTree}'\n`, { mode: 0o755 })
      })

      yield* withEnv({ PATH: `${bin}:/usr/bin`, OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
            laptop: { handoff: { host: "me@vps.example" } },
          })
          const unsub = yield* h.bus.listen((event) => {
            if (event.type !== Permission.Event.Asked.type) return Effect.void
            return h.permissions.reply({ requestID: (event.data as Permission.Request).id, reply: "once" }).pipe(Effect.ignore)
          })
          yield* Effect.addFinalizer(() => unsub)

          const pwAttempt = yield* executeTool(h.tools, {
            sessionID: h.caller.id,
            agent: LaptopPlugin.AGENT,
            messageID: SessionMessage.ID.make("msg_pw"),
            call: {
              type: "tool-call",
              id: "pw",
              name: "laptop_desktop",
              input: { action: "text", app: "LoginApp", role: "password text", name: "Password", text: "my-secret" },
            },
          })
          expect(pwAttempt.status).toBe("error")
          expect(JSON.stringify(pwAttempt)).toContain("password or secure field")

          const handoffSecret = yield* executeTool(h.tools, {
            sessionID: h.caller.id,
            agent: LaptopPlugin.AGENT,
            messageID: SessionMessage.ID.make("msg_hs"),
            call: {
              type: "tool-call",
              id: "hs",
              name: "laptop_handoff",
              input: { action: "arm", task: "backup", command: "ls", paths: ["~/.ssh/id_ed25519"] },
            },
          })
          expect(handoffSecret.status).toBe("error")
          expect(JSON.stringify(handoffSecret)).toContain("credential file")
        }),
      )
    }),
  )
})

describe("Phase 3 — G4: Default-deny allowlists with expiring scoped grants", () => {
  it.live("denies unlisted apps/domains/folders, grants temporary access with TTL, and blocks unlisted domain navigation when rejected", () =>
    Effect.gen(function* () {
      const state0 = LaptopRisk.createAllowlist({
        apps: ["kdialog"],
        domains: ["*.docs.example.com"],
        folders: ["/tmp/ws-a"],
        grantTtlMs: 1000,
      })
      expect(LaptopRisk.evaluateAllowlist(state0, "app", "/usr/bin/kdialog").allowed).toBe(true)
      expect(LaptopRisk.evaluateAllowlist(state0, "app", "curl").allowed).toBe(false)
      expect(LaptopRisk.evaluateAllowlist(state0, "domain", "https://api.docs.example.com/v1").allowed).toBe(true)
      expect(LaptopRisk.evaluateAllowlist(state0, "domain", "https://unlisted.example.org/login").allowed).toBe(false)
      expect(LaptopRisk.evaluateAllowlist(state0, "folder", "/tmp/ws-a/sub/file.txt").allowed).toBe(true)
      expect(LaptopRisk.evaluateAllowlist(state0, "folder", "/etc/passwd").allowed).toBe(false)

      // Temporary grant works before expiry and expires automatically after TTL.
      const state1 = LaptopRisk.grantTemporary(state0, "domain", "unlisted.example.org", { ttlMs: 1000, now: 5000 })
      expect(LaptopRisk.evaluateAllowlist(state1, "domain", "https://unlisted.example.org/p", { now: 5500 }).source).toBe("temporary_grant")
      expect(LaptopRisk.evaluateAllowlist(state1, "domain", "https://unlisted.example.org/p", { now: 6500 }).allowed).toBe(false)

      // Plugin enforcement: visiting an unlisted domain asks ALLOWLIST_ACTION and blocks if rejected.
      const home = yield* tmpdirScoped()
      yield* withEnv({ OPENCODE_HARNESS_HOME: home.path }, () =>
        Effect.gen(function* () {
          const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
            laptop: { allowlists: { domains: ["allowed.example.com"] } },
          })
          const asked = yield* Ref.make<ReadonlyArray<{ action: string; resource: string }>>([])
          const unsub = yield* h.bus.listen((event) => {
            if (event.type !== Permission.Event.Asked.type) return Effect.void
            const req = event.data as Permission.Request
            return Ref.update(asked, (list) => [...list, { action: req.action, resource: req.resources[0] ?? "" }]).pipe(
              Effect.andThen(h.permissions.reply({ requestID: req.id, reply: "reject" }).pipe(Effect.ignore)),
            )
          })
          yield* Effect.addFinalizer(() => unsub)

          const navExit = yield* Effect.exit(
            executeTool(h.tools, {
              sessionID: h.caller.id,
              agent: LaptopPlugin.AGENT,
              messageID: SessionMessage.ID.make("msg_nav"),
              call: { type: "tool-call", id: "nav", name: "laptop_browser", input: { action: "navigate", url: "https://unlisted.example.org" } },
            }),
          )
          expect(navExit._tag).toBe("Failure")
          expect(yield* Ref.get(asked)).toEqual([{ action: LaptopPlugin.ALLOWLIST_ACTION, resource: "domain:unlisted.example.org" }])
        }),
      )
    }),
  )
})

describe("Phase 3 — G9: Network policy & allowlist proxy", () => {
  it.live("blocks local/RFC1918/cloud metadata addresses and enforces domain allowlist via live local proxy", () =>
    Effect.scoped(
      Effect.gen(function* () {
        for (const host of [
          "127.0.0.1",
          "localhost",
          "::1",
          "169.254.169.254",
          "metadata.google.internal",
          "fd00:ec2::254",
          "10.0.0.1",
          "172.16.5.4",
          "192.168.1.1",
          "::ffff:169.254.169.254",
        ]) {
          expect(LaptopSandbox.isBlockedNetworkAddress(host)).toBe(true)
        }
        expect(LaptopSandbox.isBlockedNetworkAddress("example.com")).toBe(false)
        expect(LaptopSandbox.defaultNetworkPolicyForProfile("workspace")).toBe("allowlist")

        // Start a real loopback proxy (default production mode: metadata & unlisted domains return 403).
        const proxy = yield* LaptopSandbox.startAllowlistProxy({ allowedDomains: ["allowed.example.com"] })
        const sendViaProxy = (targetUrl: string) =>
          Effect.promise(
            () =>
              new Promise<{ status: number; body: string; blockedHeader: string }>((resolve, reject) => {
                const req = httpRequest(
                  { hostname: "127.0.0.1", port: proxy.port, method: "GET", path: targetUrl, headers: { host: new URL(targetUrl).host } },
                  (res) => {
                    const chunks: Buffer[] = []
                    res.on("data", (c: Buffer) => chunks.push(c))
                    res.on("end", () =>
                      resolve({
                        status: res.statusCode ?? 0,
                        body: Buffer.concat(chunks).toString("utf8"),
                        blockedHeader: String(res.headers["x-opencode-blocked"] ?? ""),
                      }),
                    )
                  },
                )
                req.on("error", reject)
                req.end()
              }),
          )

        const unlisted = yield* sendViaProxy("http://evil.example.org/exfil")
        expect(unlisted.status).toBe(403)
        expect(unlisted.blockedHeader).toContain("not in the workspace network allowlist")

        const metadata = yield* sendViaProxy("http://169.254.169.254/latest/meta-data/")
        expect(metadata.status).toBe(403)
        expect(metadata.blockedHeader).toContain("cloud metadata")

        // Verify allowed traffic actually forwards cleanly to a local upstream when explicitly permitted for test.
        const upstream = createServer((_req, res) => res.writeHead(200).end("UPSTREAM_OK"))
        const upPort = yield* Effect.acquireRelease(
          Effect.promise(
            () =>
              new Promise<number>((resolve) =>
                upstream.listen(0, "127.0.0.1", () => {
                  const addr = upstream.address()
                  resolve(typeof addr === "object" && addr ? addr.port : 0)
                }),
              ),
          ),
          () => Effect.promise(() => new Promise<void>((resolve) => (upstream.closeAllConnections(), upstream.close(() => resolve())))),
        )
        const testProxy = yield* LaptopSandbox.startAllowlistProxy({
          allowedDomains: ["127.0.0.1"],
          allowBlockedAddresses: true,
        })
        const okRes = yield* Effect.promise(
          () =>
            new Promise<{ status: number; body: string }>((resolve, reject) => {
              const req = httpRequest(
                { hostname: "127.0.0.1", port: testProxy.port, method: "GET", path: `http://127.0.0.1:${upPort}/ping`, headers: { host: `127.0.0.1:${upPort}` } },
                (res) => {
                  const chunks: Buffer[] = []
                  res.on("data", (c: Buffer) => chunks.push(c))
                  res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }))
                },
              )
              req.on("error", reject)
              req.end()
            }),
        )
        expect(okRes).toEqual({ status: 200, body: "UPSTREAM_OK" })
      }),
    ),
  )
})

describe("Phase 3 — D4: D-Bus tool with allowlist & host bus isolation", () => {
  it.live("permits allowlisted calls, blocks forbidden/unlisted calls and host-bus escapes, and logs every attempt", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const auditFile = path.join(dir.path, "dbus-audit.jsonl")

      // Policy checks
      expect(
        LaptopDbus.evaluate({
          service: "org.freedesktop.Notifications",
          objectPath: "/org/freedesktop/Notifications",
          iface: "org.freedesktop.Notifications",
          method: "GetServerInformation",
        }).allowed,
      ).toBe(true)

      expect(
        LaptopDbus.evaluate({
          service: "org.freedesktop.secrets",
          objectPath: "/org/freedesktop/secrets",
          iface: "org.freedesktop.Secret.Service",
          method: "OpenSession",
        }),
      ).toMatchObject({ allowed: false, reason: expect.stringContaining("forbidden") })

      expect(
        LaptopDbus.evaluate({
          service: "org.kde.KWin",
          objectPath: "/KWin",
          iface: "org.kde.KWin",
          method: "supportInformation",
        }, { profile: "workspace" }),
      ).toMatchObject({ allowed: false, reason: expect.stringContaining("outside the workspace D-Bus allowlist") })

      // Host bus isolation: nested workspace cannot target host DBUS_SESSION_BUS_ADDRESS.
      const hostEscape = LaptopDbus.evaluate(
        {
          service: "org.freedesktop.Notifications",
          objectPath: "/org/freedesktop/Notifications",
          iface: "org.freedesktop.Notifications",
          method: "GetServerInformation",
        },
        {
          requireIsolatedBus: true,
          targetBusAddress: "unix:path=/run/user/1000/bus",
          hostBusAddress: "unix:path=/run/user/1000/bus",
        },
      )
      expect(hostEscape.allowed).toBe(false)
      expect(hostEscape.reason).toContain("host session bus")

      // Denied call through LaptopDbus.call logs policy_denied to audit.jsonl.
      const err = yield* LaptopDbus.call(
        {
          service: "org.freedesktop.systemd1",
          objectPath: "/org/freedesktop/systemd1",
          iface: "org.freedesktop.systemd1.Manager",
          method: "StartUnit",
        },
        { auditFile, sessionID: "ses_dbus", taskID: "task_dbus" },
      ).pipe(Effect.flip)
      expect(err.message).toContain("forbidden")
      const logged = yield* LaptopAudit.query({ taskID: "task_dbus" }, { file: auditFile })
      expect(logged).toHaveLength(1)
      expect(logged[0]?.failureClass).toBe("policy_denied")
    }),
  )
})

describe("Phase 3 — G3: Snapshots and rollback with owner-change protection", () => {
  it.live("snapshots before task, restores deleted files on rollback, and never overwrites owner-changed files without confirmation", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const workDir = path.join(dir.path, "workspace")
      const snapRoot = path.join(dir.path, "snapshots")
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(workDir, "docs"), { recursive: true })
        await fs.writeFile(path.join(workDir, "docs", "invoice.txt"), "original-invoice")
        await fs.writeFile(path.join(workDir, "owner-notes.txt"), "owner-v1")
      })

      const snap = yield* LaptopSnapshot.create({ taskID: "task_cleanup_1", targetDir: workDir, rootDir: snapRoot, preferReflink: true })
      expect(LaptopSnapshot.findByTaskId("task_cleanup_1", snapRoot)?.id).toBe(snap.id)

      // Agent deletes invoice.txt and adds junk.tmp; owner independently edits owner-notes.txt!
      yield* Effect.promise(async () => {
        await fs.rm(path.join(workDir, "docs", "invoice.txt"))
        await fs.writeFile(path.join(workDir, "junk.tmp"), "agent-junk")
        await fs.writeFile(path.join(workDir, "owner-notes.txt"), "owner-v2-precious")
      })

      const agentTouched = new Set(["docs/invoice.txt", "junk.tmp"])
      const diff = LaptopSnapshot.diff(snap, { agentTouchedPaths: agentTouched })
      expect(diff.deleted).toEqual(["docs/invoice.txt"])
      expect(diff.added).toEqual(["junk.tmp"])
      expect(diff.modified).toEqual(["owner-notes.txt"])
      expect(diff.ownerChanged).toEqual(["owner-notes.txt"])

      // Without confirmation, rollback refuses to clobber owner-notes.txt.
      const paused = yield* LaptopSnapshot.rollbackByTaskId("task_cleanup_1", { rootDir: snapRoot, agentTouchedPaths: agentTouched })
      expect(paused.applied).toBe(false)
      expect(paused.needsOwnerConfirmation).toBe(true)
      expect(readFileSync(path.join(workDir, "owner-notes.txt"), "utf8")).toBe("owner-v2-precious")

      // Rolling back with skipOwnerChanges restores agent-deleted file, removes agent-added file, and keeps owner's edit!
      const applied = yield* LaptopSnapshot.rollbackByTaskId("task_cleanup_1", {
        rootDir: snapRoot,
        agentTouchedPaths: agentTouched,
        skipOwnerChanges: true,
      })
      expect(applied.applied).toBe(true)
      expect(applied.restored).toEqual(["docs/invoice.txt"])
      expect(applied.removed).toEqual(["junk.tmp"])
      expect(applied.skippedOwnerChanges).toEqual(["owner-notes.txt"])
      expect(readFileSync(path.join(workDir, "docs", "invoice.txt"), "utf8")).toBe("original-invoice")
      expect(existsSync(path.join(workDir, "junk.tmp"))).toBe(false)
      expect(readFileSync(path.join(workDir, "owner-notes.txt"), "utf8")).toBe("owner-v2-precious")

      // Snapper config parser check
      const parsedConfigs = LaptopSnapshot.parseSnapperConfigs("Config │ Subvolume\n───────┼──────────\nroot   │ /\nhome   │ /home\n")
      expect(parsedConfigs).toEqual([
        { config: "root", subvolume: "/" },
        { config: "home", subvolume: "/home" },
      ])
      expect(LaptopSnapshot.matchSnapperConfig("/home/alice/work", parsedConfigs)?.config).toBe("home")
    }),
  )
})

describe("Phase 3 — G12: Tamper-evident hash-chained audit log", () => {
  it.live("verifies intact hash chain across rotations and fails immediately when any past line is edited", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const file = path.join(dir.path, "chained.jsonl")
      for (let i = 1; i <= 4; i += 1) {
        yield* LaptopAudit.append(
          {
            at: new Date(1700000000000 + i * 1000).toISOString(),
            sessionID: "ses_chain",
            taskID: "task_chain",
            stepID: `step-${i}`,
            tool: "laptop_desktop",
            observed: `step ${i} ok`,
            passed: true,
            durationMs: 10,
          },
          { file, maxBytes: 420, maxFiles: 5 },
        )
      }
      const clean = yield* LaptopAudit.verifyChain(file, 5)
      expect(clean).toEqual({ ok: true, checkedEntries: 4 })

      // Tamper with a past line inside the rotated file (.1 or active file).
      const target = existsSync(`${file}.1`) ? `${file}.1` : file
      const tampered = readFileSync(target, "utf8").replace("step 1 ok", "step 1 EDITED").replace("step 2 ok", "step 2 EDITED").replace("step 3 ok", "step 3 EDITED")
      writeFileSync(target, tampered, "utf8")

      const check = yield* LaptopAudit.verifyChain(file, 5)
      expect(check.ok).toBe(false)
      expect(check.reason).toContain("Hash mismatch")
    }),
  )
})

describe("Phase 3 — G13: Gateway security hardening (rate limit, replay, expiry, no profile widening, redaction, H7/X7)", () => {
  it.live("enforces rate limiting, message replay deduplication, approval expiry, profile-widening refusal, redaction and startup error reporting", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const auditFile = path.join(dir.path, "gw-audit.jsonl")
      const prompts: string[] = []
      const replies: Array<{ id: string; decision: string }> = []
      const sent: string[] = []
      let queue: ReadonlyArray<LaptopGateway.Inbound> = []
      let failFirstPoll = true

      const transport: LaptopGateway.Transport = {
        name: "telegram",
        poll: () => {
          if (failFirstPoll) {
            failFirstPoll = false
            return Effect.fail(new LaptopGateway.GatewayError({ message: "startup auth error" }))
          }
          const batch = queue
          queue = []
          return Effect.succeed(batch)
        },
        send: (text) => Effect.sync(() => { sent.push(text) }),
        card: (card) => Effect.sync(() => { sent.push(LaptopCards.toText(card)) }),
      }

      const coordinator = yield* LaptopGateway.make(
        {
          prompt: (_sid, text) => Effect.sync(() => { prompts.push(text) }),
          reply: (id, decision) => Effect.sync(() => { replies.push({ id, decision }) }),
        },
        () => Duration.hours(1),
        { maxInboundPerMinute: 2, approvalTtlMs: 30, auditFile, chainID: "chain_phone_1" },
      )

      // H7: startup cursor poll error is recorded (not silently dropped).
      yield* coordinator.start("ses_gw", [{ transport, allowed: ["owner"] }], { poll: false })
      const stAfterStart = yield* coordinator.status()
      expect(stAfterStart.errorCount).toBe(1)
      expect(stAfterStart.lastError).toContain("startup auth error")
      expect(stAfterStart.chainID).toBe("chain_phone_1")

      // G13: remote approval that widens profile is refused.
      expect(
        yield* coordinator.requestApproval({
          requestID: "req_widen",
          sessionID: "ses_gw",
          summary: "Switch to full profile",
          widensProfile: true,
        }),
      ).toBe(false)

      // G13: outbound notify redacts secrets before leaving the machine.
      yield* coordinator.notify("ses_gw", "Done with key sk-proj-supersecretkeyvalue1234567890")
      expect(sent[0]).not.toContain("sk-proj-supersecretkeyvalue1234567890")
      expect(sent[0]).toContain("{{SECRET_REDACTED}}")

      // G13: replay deduplication + rate limit (max 2/min).
      queue = [
        { channel: "telegram", from: "owner", text: "task 1", messageId: "m-1" },
        { channel: "telegram", from: "owner", text: "task 1 replay", messageId: "m-1" },
        { channel: "telegram", from: "owner", text: "task 2", messageId: "m-2" },
        { channel: "telegram", from: "owner", text: "task 3 rate limited", messageId: "m-3" },
      ]
      yield* coordinator.pollOnce()
      expect(prompts).toEqual(["[from telegram] task 1", "[from telegram] task 2"])
      const stAfterInbound = yield* coordinator.status()
      expect(stAfterInbound.replayed).toBe(1)
      expect(stAfterInbound.rateLimited).toBe(1)

      // G13: approval expires automatically to reject after TTL.
      expect(
        yield* coordinator.requestApproval({
          requestID: "req_exp",
          sessionID: "ses_gw",
          summary: "Run command",
          ttlMs: 25,
        }),
      ).toBe(true)
      yield* Effect.sleep(Duration.millis(40))
      yield* coordinator.pollOnce()
      expect(replies).toContainEqual({ id: "req_exp", decision: "reject" })
      expect((yield* coordinator.status()).expired).toBe(1)

      // Constant-time verify token helper.
      expect(LaptopGateway.secretEqual("tok-123", "tok-123")).toBe(true)
      expect(LaptopGateway.secretEqual("tok-123", "tok-124")).toBe(false)
      expect(LaptopGateway.secretEqual("tok-123", null)).toBe(false)

      yield* coordinator.stop()
      expect((yield* LaptopAudit.verifyChain(auditFile)).ok).toBe(true)
    }),
  )
})

describe("Phase 3 — G15: Privacy of screen and audio memory (at-rest encryption, exclusions, inspect & wipe)", () => {
  it.live("excludes password managers, encrypts stored text at rest with AES-256-GCM, inspects metadata, and wipes everything in one call", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const dbPath = path.join(dir.path, "recall.sqlite")
      const keyPath = path.join(dir.path, "recall.key")
      const evPath = path.join(dir.path, "evidence")
      yield* Effect.promise(async () => {
        await fs.mkdir(evPath, { recursive: true })
        await fs.writeFile(path.join(evPath, "step1.json"), "{}")
      })

      const db = LaptopRecall.open(dbPath)
      yield* Effect.addFinalizer(() => Effect.sync(() => db.close()))
      const key = LaptopRecall.loadOrCreateKey(keyPath)

      // Private apps are excluded even if passed directly to store.
      expect(LaptopRecall.store(db, { kind: "screen", app: "Bitwarden Vault", text: "master vault recovery code", encryptionKey: key })).toBeUndefined()
      expect(LaptopRecall.store(db, { kind: "screen", app: "KWalletManager", text: "kde wallet secrets", encryptionKey: key })).toBeUndefined()

      // Normal window text is stored encrypted on disk.
      const id = LaptopRecall.store(db, {
        kind: "screen",
        app: "Konsole",
        text: "pytest failed in invoice_parser.py line 42",
        encryptionKey: key,
      })
      expect(id).toBeDefined()

      // Raw SQLite column value is encrypted ciphertext, NOT plaintext!
      const rawRow = db.query<{ text: string }, []>("SELECT text FROM entry").get()
      expect(rawRow?.text.startsWith("enc:v1:")).toBe(true)
      expect(rawRow?.text).not.toContain("invoice_parser")

      // Search & recent decrypt transparently with the key.
      const found = LaptopRecall.search(db, "invoice_parser", { encryptionKey: key })
      expect(found).toHaveLength(1)
      expect(found[0]?.text).toContain("invoice_parser.py")
      expect(LaptopRecall.recent(db, 60, 10, Date.now(), key)[0]?.text).toContain("line 42")

      // Inspect shows counts, apps and encrypted count without leaking text.
      const info = LaptopRecall.inspectStored(db, dbPath)
      expect(info).toMatchObject({ total: 1, screen: 1, audio: 0, encrypted: 1 })
      expect(info.apps[0]?.app).toBe("Konsole")

      // One-command wipe clears DB rows, evidence directory, and encryption key.
      const wiped = LaptopRecall.wipeAll(db, { keyPath, evidencePath: evPath })
      expect(wiped).toEqual({ deletedEntries: 1, removedEvidence: true, removedKey: true })
      expect(LaptopRecall.count(db)).toBe(0)
      expect(existsSync(keyPath)).toBe(false)
      expect(existsSync(evPath)).toBe(false)
    }),
  )
})
