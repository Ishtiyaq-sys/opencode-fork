import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Flag } from "@opencode/core/flag"
import { Location } from "@opencode/core/location"
import { LaptopPlugin } from "@opencode/core/orchestration/laptop/plugin"
import { LaptopRisk } from "@opencode/core/orchestration/laptop/risk"
import { Permission } from "@opencode/core/permission"
import { PermissionSaved } from "@opencode/core/permission/saved"
import { DeviceRulesPlugin } from "@opencode/core/plugin/device-rules"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PolicyLog } from "@opencode/core/policy/log"
import { DeviceRules } from "@opencode/core/policy/device-rules"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionTable } from "@opencode/core/session/sql"
import { SessionStore } from "@opencode/core/session/store"
import { Document, Info } from "@opencode/schema/config"
import { ConfigExperimental } from "@opencode/schema/config/experimental"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"
import { orchestrationLayer, ROUTING_FIXTURE_DIR } from "./lib/orchestration"

const current = Layer.succeed(
  Location.Service,
  Location.Service.of(location({ directory: AbsolutePath.make("/project") })),
)

const harness = (deviceRules: boolean) =>
  testEffect(
    AppNodeBuilder.build(
      LayerNode.group([
        Database.node,
        Bus.node,
        Flag.node,
        SessionStore.node,
        PermissionSaved.node,
        Agent.node,
        Permission.node,
        PolicyLog.node,
        PluginHooks.node,
      ]),
      [
        Location.node.replace(current),
        Global.node.replace(tempGlobalLayer),
        Flag.node.replace(
          Flag.testLayer([
            new Document({
              type: "document",
              info: new Info({
                experimental: new ConfigExperimental.Info({
                  policy_point: true,
                  device_rules: deviceRules,
                }),
              }),
            }),
          ]),
        ),
      ],
    ),
  )

const sessionID = Session.ID.make("ses_device_rules")

const setup = (rules: Permission.Ruleset) =>
  Effect.gen(function* () {
    const database = yield* Database.Service
    yield* database.db
      .insert(ProjectTable)
      .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
    yield* database.db
      .insert(SessionTable)
      .values({
        id: sessionID,
        project_id: Project.ID.global,
        slug: "device-rules",
        directory: "/project",
        title: "device-rules",
        version: "t",
        agent: Agent.ID.make("test"),
      })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
    const agents = yield* Agent.Service
    yield* agents.transform((editor) =>
      editor.update(Agent.ID.make("test"), (agent) => {
        agent.permissions = [...rules]
      }),
    )
    const hooks = yield* PluginHooks.Service
    const ctx = {
      permission: {
        hook: (name: "evaluate", callback: Parameters<typeof hooks.register<"permission", "evaluate">>[2]) =>
          hooks.register("permission", name, callback),
      },
    } as unknown as Context
    yield* DeviceRulesPlugin.Plugin.effect(ctx)
  })

const requestInput = (action: string, resources: ReadonlyArray<string> = ["*"]): Permission.AssertInput => ({
  id: Permission.ID.create(),
  sessionID,
  action,
  resources,
})

describe("DeviceRules.evaluate classifier (Y11 / I5)", () => {
  test.each([
    // Physical: unlock
    ["home-assistant_lock_unlock", ["*"], "physical"],
    ["lock.unlock", ["front_door"], "physical"],
    ["LOCK.UNLOCK", ["*"], "physical"],
    ["smart_lock_unlockDoor", ["*"], "physical"],
    // Physical: open door, garage, gate, cover
    ["home-assistant_cover_open_cover", ["def:0123456789abcdef"], "physical"],
    ["cover.open_cover", ["garage_door"], "physical"],
    ["smart-home_openGarageDoor", ["*"], "physical"],
    ["gate.open", ["main_gate"], "physical"],
    ["door.open", ["front"], "physical"],
    // Physical: disarm alarm
    ["home-assistant_alarm_control_panel_alarm_disarm", ["*"], "physical"],
    ["alarm_control_panel.alarm_disarm", ["home"], "physical"],
    ["security_disarm_alarm", ["*"], "physical"],
    // Physical: camera or microphone on
    ["home_assistant_camera_turn_on", ["*"], "physical"],
    ["camera.turn_on", ["porch"], "physical"],
    ["microphone_on", ["*"], "physical"],
    ["mic.enable", ["desk"], "physical"],
    ["switch.turn_on", ["living_room_camera"], "physical"],
    // Physical: relay or heater power on
    ["relay.turn_on", ["*"], "physical"],
    ["relay_power_on", ["boiler"], "physical"],
    ["heater.turn_on", ["bedroom"], "physical"],
    ["heater_power_on", ["*"], "physical"],
    ["switch.turn_on", ["space_heater"], "physical"],
    // Irreversible
    ["router_factory_reset", ["*"], "irreversible"],
    ["device.factoryReset", ["*"], "irreversible"],
    ["phone_wipe", ["*"], "irreversible"],
    ["laptop", ["permanently wipe all screen and audio memory"], "irreversible"],
    ["storage_format", ["/dev/sdb1"], "irreversible"],
    ["SD_FORMAT", ["*"], "irreversible"],
    ["flash_erase", ["*"], "irreversible"],
    ["device.erase", ["nvram"], "irreversible"],
    ["mail_delete_all", ["inbox"], "irreversible"],
    ["notes.deleteAll", ["*"], "irreversible"],
    ["store_purchase", ["*"], "irreversible"],
    ["amazon.purchase", ["sku_123"], "irreversible"],
    ["wallet_send_payment", ["*"], "irreversible"],
    ["stripe.sendPayment", ["usd:50"], "irreversible"],
    // Laptop (reusing LaptopRisk.classify and laptop_risk)
    [LaptopPlugin.RISK_ACTION, ["desktop act Send [uuid]"], "laptop"],
    ["laptop_desktop", ["act Send"], "laptop"],
    ["laptop_browser", ["click Delete account"], "laptop"],
    ["laptop_input", ["hotkey ctrl+Enter"], "laptop"],
    ["laptop_system", ["wifi off"], "laptop"],
    ["laptop_handoff", ["push deploy.sh"], "laptop"],
    ["laptop_shell", ["rm -rf ~/Downloads"], "laptop"],
    ["laptop", ["desktop act Mail Send"], "laptop"],
  ] as const)("flags %s (%j) as %s", (action, resources, expectedClass) => {
    const decision = DeviceRules.evaluate({ action, resources })
    expect(decision).toBeDefined()
    expect(decision?.effect).toBe("ask")
    expect(decision?.reason).toContain(`device rule: ${expectedClass}`)
  })

  test.each([
    ["read", ["src/index.ts"]],
    ["read", ["src/format.ts"]],
    ["read", ["src/unlock.ts"]],
    ["edit", ["src/format.ts"]],
    ["shell", ["git status"]],
    ["shell", ["git format-patch HEAD~1"]],
    ["light.turn_on", ["desk_lamp"]],
    ["home-assistant_light_turn_on", ["*"]],
    ["prettier_format", ["src/format.ts"]],
    ["lock.lock", ["front_door"]],
    ["cover.close_cover", ["garage_door"]],
    ["alarm_control_panel.alarm_arm_home", ["*"]],
    ["camera.turn_off", ["porch"]],
    ["microphone.turn_off", ["desk"]],
    ["heater.turn_off", ["bedroom"]],
    ["relay.turn_off", ["boiler"]],
    ["laptop_browser", ["snapshot"]],
    ["laptop_desktop", ["act Save draft"]],
    ["laptop_input", ["hotkey ctrl+s"]],
    ["laptop", ["desktop act Mail Save draft"]],
  ] as const)("leaves %s (%j) untouched", (action, resources) => {
    expect(DeviceRules.evaluate({ action, resources })).toBeUndefined()
  })
})

describe("DeviceRulesPlugin policy-point integration (Y11 / I5)", () => {
  const on = harness(true)
  const off = harness(false)

  on.effect("turns an allowed unlock tool into ask and records stage=hook with class reason", () =>
    Effect.gen(function* () {
      yield* setup([{ action: "*", resource: "*", effect: "allow" }])
      const permission = yield* Permission.Service
      const policy = yield* PolicyLog.Service

      const result = yield* permission.ask(requestInput("home-assistant_lock_unlock", ["*"]))
      expect(result.effect).toBe("ask")

      const rows = yield* policy.forSession(sessionID, 1)
      expect(rows).toHaveLength(1)
      expect(rows[0]?.decision).toBe("ask")
      expect(rows[0]?.stage).toBe("hook")
      expect(rows[0]?.reason).toBe("device rule: physical, unlocks something real")
    }),
  )

  on.effect("overrides a saved always-allow rule back to ask and records stage=hook", () =>
    Effect.gen(function* () {
      yield* setup([{ action: "*", resource: "*", effect: "ask" }])
      const saved = yield* PermissionSaved.Service
      yield* saved.add({
        projectID: Project.ID.global,
        action: "home-assistant_lock_unlock",
        resources: ["*"],
      })
      const permission = yield* Permission.Service
      const policy = yield* PolicyLog.Service

      const result = yield* permission.ask(requestInput("home-assistant_lock_unlock", ["*"]))
      expect(result.effect).toBe("ask")

      const rows = yield* policy.forSession(sessionID, 1)
      expect(rows).toHaveLength(1)
      expect(rows[0]?.decision).toBe("ask")
      expect(rows[0]?.stage).toBe("hook")
      expect(rows[0]?.reason).toContain("physical")
    }),
  )

  on.effect("never weakens deny to ask and leaves safe tools allowed", () =>
    Effect.gen(function* () {
      yield* setup([
        { action: "*", resource: "*", effect: "allow" },
        { action: "router_factory_reset", resource: "*", effect: "deny" },
      ])
      const permission = yield* Permission.Service
      const policy = yield* PolicyLog.Service

      const denied = yield* permission.ask(requestInput("router_factory_reset", ["*"]))
      expect(denied.effect).toBe("deny")

      const allowed = yield* permission.ask(requestInput("home-assistant_light_turn_on", ["*"]))
      expect(allowed.effect).toBe("allow")

      const rows = (yield* policy.forSession(sessionID, 10)).toReversed()
      expect(rows.map((row) => `${row.decision}:${row.stage}`)).toEqual(["deny:rule", "allow:rule"])
    }),
  )

  on.effect("lets unattended handling turn a device-rule ask into deny without a second path", () =>
    Effect.gen(function* () {
      yield* setup([{ action: "*", resource: "*", effect: "allow" }])
      const permission = yield* Permission.Service
      const policy = yield* PolicyLog.Service

      const error = yield* permission
        .assert(requestInput("router_factory_reset", ["*"]))
        .pipe(Effect.flip, Effect.provideService(Permission.Unattended, []))
      expect(error._tag).toBe("Permission.BlockedError")

      const rows = yield* policy.forSession(sessionID, 1)
      expect(rows[0]?.decision).toBe("deny")
      expect(rows[0]?.stage).toBe("unattended")
    }),
  )

  off.effect("leaves allowed device tools untouched when device_rules flag is off", () =>
    Effect.gen(function* () {
      yield* setup([{ action: "*", resource: "*", effect: "allow" }])
      const permission = yield* Permission.Service
      const policy = yield* PolicyLog.Service

      const result = yield* permission.ask(requestInput("home-assistant_lock_unlock", ["*"]))
      expect(result.effect).toBe("allow")

      const rows = yield* policy.forSession(sessionID, 1)
      expect(rows[0]?.decision).toBe("allow")
      expect(rows[0]?.stage).toBe("rule")
    }),
  )
})

describe("openLaptop behavior unchanged (Y11)", () => {
  const it = testEffect(Layer.empty)

  it.live("keeps LaptopPlugin.RISK_ACTION asking even under a broad allow rule via the shared classifier", () =>
    Effect.gen(function* () {
      const h = yield* orchestrationLayer(ROUTING_FIXTURE_DIR, {
        laptop: true,
        flags: { policy_point: true },
      })
      // Caller already has `{ action: "*", resource: "*", effect: "allow" }` in orchestrationLayer.
      const asked = yield* h.permissions.ask({
        id: Permission.ID.create(),
        sessionID: h.caller.id,
        action: LaptopPlugin.RISK_ACTION,
        resources: ["desktop act Send [nonce]"],
      })
      expect(asked.effect).toBe("ask")
      const pending = yield* h.permissions.get(asked.id)
      expect(pending?.message).toBe("device rule: laptop, risky laptop action")

      // LaptopRisk.classify remains the source of truth for laptop step classification.
      expect(LaptopRisk.classify({ tool: "laptop_desktop", input: { action: "act", name: "Send" } })?.category).toBe(
        "commit_action",
      )
      expect(LaptopRisk.classify({ tool: "laptop_desktop", input: { action: "act", name: "Save draft" } })).toBeUndefined()
    }),
  )
})
