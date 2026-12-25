export * as LaptopSettings from "./settings.js"

import { Duration } from "effect"
import type { Document, Entry } from "@opencode/schema/config"
import { Model } from "@opencode/schema/model"
import { LaptopVision } from "./vision.js"

export interface Channel {
  readonly token_env: string
  readonly allowed: ReadonlyArray<string>
  readonly target: string
  readonly apiBase?: string
}

export interface Settings {
  readonly heartbeatModel?: Model.Ref
  /** Per-role model selection for model-agnostic planning, observation triage, and visual grounding (`D6`, `J3`). */
  readonly models: {
    readonly planner?: Model.Ref
    readonly observer?: Model.Ref
    readonly grounder?: Model.Ref
    readonly grounderCommand?: string
    readonly heartbeat?: Model.Ref
  }
  readonly maxWakesPerNight: number
  readonly gateway: {
    readonly pollInterval: Duration.Duration
    readonly telegram?: Channel
    readonly discord?: Channel
    readonly slack?: Channel
    readonly signal?: Omit<Channel, "token_env" | "apiBase"> & { readonly account: string; readonly apiBase: string }
    readonly whatsapp?: Channel & {
      readonly phoneNumberID: string
      readonly verifyTokenEnv: string
      readonly appSecretEnv: string
      readonly webhookPort?: number
    }
  }
  readonly screenMemory: {
    readonly enabled: boolean
    readonly interval: Duration.Duration
    readonly retentionDays: number
    readonly audio: boolean
    readonly audioSeconds: number
  }
  readonly voice: { readonly whisperModel?: string; readonly piperVoice?: string; readonly wakeWord: string; readonly source?: string }
  readonly handoff?: { readonly host: string; readonly directory: string }
  readonly budgets: {
    readonly maxDuration: Duration.Duration
    readonly maxSteps: number
    readonly maxTokens: number
    readonly maxCostUsd: number
    readonly maxConsecutiveFailures: number
    readonly warnRatio: number
  }
  readonly quietHours?: { readonly start: string; readonly end: string }
  /** Owner-chosen access profile (`G2`); the agent may only widen it through a permission prompt. */
  readonly profile: "workspace" | "home-ro" | "full"
  /** Owner opt-in: with no nested workspace the agent's shell and launches run unsandboxed on the real desktop. */
  readonly systemControl: boolean
  /** Owner opt-in: click and type in one named window of the real desktop, each action checked against that window. */
  readonly desktopInput: boolean
  /** Owner opt-in: pushing the pointer into the top-left corner stops the agent (X11). */
  readonly cornerStop: boolean
  readonly allowlists: {
    readonly apps?: ReadonlyArray<string>
    readonly domains?: ReadonlyArray<string>
    readonly folders?: ReadonlyArray<string>
    readonly grantTtl: Duration.Duration
  }
}

export const DEFAULTS = {
  maxWakesPerNight: 6,
  pollInterval: Duration.seconds(5),
  screenInterval: Duration.minutes(1),
  retentionDays: 7,
  maxDuration: Duration.hours(2),
  maxSteps: 100,
  maxTokens: 2_000_000,
  maxCostUsd: 5,
  maxConsecutiveFailures: 5,
  warnRatio: 0.8,
  grantTtl: Duration.minutes(15),
} as const

const toModelRef = (sel?: { readonly providerID: string; readonly model: string; readonly variant?: string }) =>
  sel ? Model.Ref.parse(`${sel.providerID}/${sel.model}${sel.variant ? `#${sel.variant}` : ""}`) : undefined

/** Reads the last config document that sets `experimental.laptop`; a boolean carries no settings. */
export const read = (entries: readonly Entry[]): Settings => {
  const value = entries.findLast(
    (entry): entry is Document => entry.type === "document" && entry.info.experimental?.laptop !== undefined,
  )?.info.experimental?.laptop
  const settings = typeof value === "object" ? value : undefined
  const gateway = settings?.gateway
  const heartbeatRef = toModelRef(settings?.models?.heartbeat ?? settings?.heartbeat_model)
  const plannerRef = toModelRef(settings?.models?.planner)
  const observerRef = toModelRef(settings?.models?.observer)
  const grounderRef = toModelRef(settings?.models?.grounder)
  const endpoint = settings?.models?.grounder_endpoint
  const grounderCommand =
    settings?.models?.grounder_command ??
    (endpoint ? LaptopVision.buildUiTarsCommand({ endpoint, ...(settings?.models?.grounder ? { model: settings.models.grounder.model } : {}) }) : process.env.OPENCODE_LAPTOP_GROUNDER)
  return {
    ...(heartbeatRef ? { heartbeatModel: heartbeatRef } : {}),
    models: {
      ...(plannerRef ? { planner: plannerRef } : {}),
      ...(observerRef ? { observer: observerRef } : {}),
      ...(grounderRef ? { grounder: grounderRef } : {}),
      ...(grounderCommand ? { grounderCommand } : {}),
      ...(heartbeatRef ? { heartbeat: heartbeatRef } : {}),
    },
    maxWakesPerNight: settings?.max_wakes_per_night ?? DEFAULTS.maxWakesPerNight,
    gateway: {
      pollInterval: gateway?.poll_interval ?? DEFAULTS.pollInterval,
      ...(gateway?.telegram
        ? {
            telegram: {
              token_env: gateway.telegram.token_env,
              allowed: gateway.telegram.allowed_chat_ids,
              target: gateway.telegram.allowed_chat_ids[0] ?? "",
              ...(gateway.telegram.api_base ? { apiBase: gateway.telegram.api_base } : {}),
            },
          }
        : {}),
      ...(gateway?.discord
        ? {
            discord: {
              token_env: gateway.discord.token_env,
              allowed: gateway.discord.allowed_user_ids,
              target: gateway.discord.channel_id,
              ...(gateway.discord.api_base ? { apiBase: gateway.discord.api_base } : {}),
            },
          }
        : {}),
      ...(gateway?.slack
        ? {
            slack: {
              token_env: gateway.slack.token_env,
              allowed: gateway.slack.allowed_user_ids,
              target: gateway.slack.channel,
              ...(gateway.slack.api_base ? { apiBase: gateway.slack.api_base } : {}),
            },
          }
        : {}),
      ...(gateway?.signal
        ? {
            signal: {
              account: gateway.signal.account,
              allowed: gateway.signal.allowed_numbers,
              target: gateway.signal.allowed_numbers[0] ?? "",
              apiBase: gateway.signal.api_base,
            },
          }
        : {}),
      ...(gateway?.whatsapp
        ? {
            whatsapp: {
              token_env: gateway.whatsapp.token_env,
              allowed: gateway.whatsapp.allowed_numbers,
              target: gateway.whatsapp.allowed_numbers[0] ?? "",
              phoneNumberID: gateway.whatsapp.phone_number_id,
              verifyTokenEnv: gateway.whatsapp.verify_token_env,
              appSecretEnv: gateway.whatsapp.app_secret_env,
              ...(gateway.whatsapp.api_base ? { apiBase: gateway.whatsapp.api_base } : {}),
              ...(gateway.whatsapp.webhook_port ? { webhookPort: gateway.whatsapp.webhook_port } : {}),
            },
          }
        : {}),
    },
    screenMemory: {
      enabled: settings?.screen_memory?.enabled ?? false,
      interval: settings?.screen_memory?.interval ?? DEFAULTS.screenInterval,
      retentionDays: settings?.screen_memory?.retention_days ?? DEFAULTS.retentionDays,
      audio: settings?.screen_memory?.audio ?? false,
      audioSeconds: settings?.screen_memory?.audio_seconds ?? 30,
    },
    voice: {
      ...(settings?.voice?.whisper_model ? { whisperModel: settings.voice.whisper_model } : {}),
      ...(settings?.voice?.piper_voice ? { piperVoice: settings.voice.piper_voice } : {}),
      wakeWord: settings?.voice?.wake_word ?? "hey laptop",
      ...(settings?.voice?.source ? { source: settings.voice.source } : {}),
    },
    ...(settings?.handoff
      ? { handoff: { host: settings.handoff.host, directory: settings.handoff.directory ?? "~/opencode-handoff" } }
      : {}),
    budgets: {
      maxDuration: settings?.budgets?.max_duration ?? DEFAULTS.maxDuration,
      maxSteps: settings?.budgets?.max_steps ?? DEFAULTS.maxSteps,
      maxTokens: settings?.budgets?.max_tokens ?? DEFAULTS.maxTokens,
      maxCostUsd: settings?.budgets?.max_cost_usd ?? DEFAULTS.maxCostUsd,
      maxConsecutiveFailures: settings?.budgets?.max_consecutive_failures ?? DEFAULTS.maxConsecutiveFailures,
      warnRatio: settings?.budgets?.warn_ratio ?? DEFAULTS.warnRatio,
    },
    ...(settings?.quiet_hours
      ? { quietHours: { start: settings.quiet_hours.start, end: settings.quiet_hours.end } }
      : {}),
    profile: settings?.profile ?? "workspace",
    systemControl: settings?.system_control ?? false,
    desktopInput: settings?.desktop_input ?? false,
    cornerStop: settings?.corner_stop ?? false,
    allowlists: {
      ...(settings?.allowlists?.apps ? { apps: settings.allowlists.apps } : {}),
      ...(settings?.allowlists?.domains ? { domains: settings.allowlists.domains } : {}),
      ...(settings?.allowlists?.folders ? { folders: settings.allowlists.folders } : {}),
      grantTtl: settings?.allowlists?.grant_ttl ?? DEFAULTS.grantTtl,
    },
  }
}
