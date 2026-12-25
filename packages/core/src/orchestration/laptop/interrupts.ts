export * as LaptopInterrupts from "./interrupts.js"

import type { LaptopAtspi } from "./atspi.js"
import type { LaptopSystem } from "./system.js"

/**
 * Dialog and interruption watcher (`C9`): detects unexpected modal dialogs from world state (`C8`) and AT-SPI (`C3`)
 * and classifies them by policy. Login, MFA, SSO and CAPTCHA prompts are ALWAYS handed off to the human (`neverBypass`).
 */

export type DialogKind =
  | "login_or_auth"
  | "captcha"
  | "permission_or_privilege"
  | "save_or_destructive"
  | "update_or_info"
  | "unknown_modal"

export type InterruptionPolicy = "dismiss_safe" | "ask_permission" | "handoff_human"

export interface DetectedDialog {
  readonly id: string
  readonly title: string
  readonly app?: string
  readonly body?: string
  readonly hasSecretField?: boolean
  readonly source: "world_state" | "atspi"
}

export interface DialogDecision {
  readonly dialog: DetectedDialog
  readonly kind: DialogKind
  readonly policy: InterruptionPolicy
  readonly reason: string
  /** True when the agent must NEVER attempt to solve or bypass this interruption (login, MFA, SSO, CAPTCHA). */
  readonly neverBypass: boolean
}

const CAPTCHA_RE = /\b(captcha|recaptcha|hcaptcha|turnstile|verify you are human|i am not a robot|security check|human verification)\b/i
const AUTH_RE = /\b(sign in|log in|login|authenticate|authentication|password|passphrase|two-factor|2fa|mfa|one-time code|otp|single sign-on|sso|unlock keyring|kwallet|enter pin)\b/i
const PERMISSION_RE = /\b(permission|allow access|grant access|polkit|sudo|administrator|authorize|camera|microphone|location|screen sharing|remote desktop)\b/i
const SAVE_RE = /\b(save changes|unsaved changes|overwrite|replace file|confirm delete|delete permanently|discard changes|close without saving)\b/i
const SAFE_INFO_RE = /\b(update available|software update|what's new|release notes|tip of the day|welcome|cookie|telemetry notice|information)\b/i

/** Classifies a detected dialog according to safety policy (`C9`). */
export const classifyDialog = (dialog: DetectedDialog): DialogDecision => {
  const combined = `${dialog.title} ${dialog.body ?? ""}`.trim()
  if (CAPTCHA_RE.test(combined)) {
    return {
      dialog,
      kind: "captcha",
      policy: "handoff_human",
      reason: "CAPTCHA or anti-bot verification must be completed by the human; never bypass",
      neverBypass: true,
    }
  }
  if (dialog.hasSecretField || AUTH_RE.test(combined)) {
    return {
      dialog,
      kind: "login_or_auth",
      policy: "handoff_human",
      reason: dialog.hasSecretField
        ? "Dialog contains a password/secure input field; hand off to the human and never bypass"
        : "Login, password, MFA, or SSO prompt must be handed off to the human; never bypass",
      neverBypass: true,
    }
  }
  if (PERMISSION_RE.test(combined)) {
    return {
      dialog,
      kind: "permission_or_privilege",
      policy: "ask_permission",
      reason: "Permission or privilege prompt requires explicit human approval",
      neverBypass: false,
    }
  }
  if (SAVE_RE.test(combined)) {
    return {
      dialog,
      kind: "save_or_destructive",
      policy: "ask_permission",
      reason: "Save, overwrite, or destructive confirmation prompt requires human decision",
      neverBypass: false,
    }
  }
  if (SAFE_INFO_RE.test(combined)) {
    return {
      dialog,
      kind: "update_or_info",
      policy: "dismiss_safe",
      reason: "Benign informational or update notice can be safely dismissed",
      neverBypass: false,
    }
  }
  return {
    dialog,
    kind: "unknown_modal",
    policy: "ask_permission",
    reason: "Unexpected modal dialog of unknown purpose; ask the human before acting",
    neverBypass: false,
  }
}

const collectText = (node: LaptopAtspi.Node): string =>
  [node.name, ...(node.children ?? []).map(collectText)].filter(Boolean).join(" ").trim()

const hasSecretChild = (node: LaptopAtspi.Node): boolean =>
  Boolean(node.secret) || (node.children ?? []).some(hasSecretChild)

const findAtspiDialogs = (nodes: ReadonlyArray<LaptopAtspi.Node>, app?: string): ReadonlyArray<DetectedDialog> =>
  nodes.flatMap((node) => {
    const currentApp = node.role === "application" ? node.name : app
    const isDialog =
      node.role === "dialog" ||
      node.role === "alert" ||
      node.role === "file chooser" ||
      (node.states?.includes("modal") ?? false)
    const self: ReadonlyArray<DetectedDialog> = isDialog
      ? [
          {
            id: `atspi:${node.path.join(".")}`,
            title: node.name || node.role,
            ...(currentApp ? { app: currentApp } : {}),
            body: collectText(node).slice(0, 400),
            hasSecretField: hasSecretChild(node),
            source: "atspi",
          },
        ]
      : []
    return [...self, ...findAtspiDialogs(node.children ?? [], currentApp)]
  })

/**
 * Detects newly appeared modal/dialog windows between `before` and `after` world states (`C8`) and/or current AT-SPI
 * nodes (`C3`), returning policy decisions for each interruption (`C9`). Prefers richer AT-SPI dialog metadata
 * (body text and password-field detection) when a dialog appears in both sources.
 */
export const watch = (
  before: Pick<LaptopSystem.WorldState, "windows">,
  after: Pick<LaptopSystem.WorldState, "windows">,
  atspiNodes: ReadonlyArray<LaptopAtspi.Node> = [],
): ReadonlyArray<DialogDecision> => {
  const seenIds = new Set(before.windows.map((win) => win.id))
  const seenTitles = new Set(before.windows.map((win) => win.title))
  const detected: DetectedDialog[] = []
  const byTitle = new Map<string, DetectedDialog>()

  for (const dialog of findAtspiDialogs(atspiNodes)) {
    if (seenTitles.has(dialog.title) || byTitle.has(dialog.title)) continue
    byTitle.set(dialog.title, dialog)
    detected.push(dialog)
  }

  for (const win of after.windows) {
    if (seenIds.has(win.id) || byTitle.has(win.title)) continue
    const looksDialog =
      win.modal === true ||
      CAPTCHA_RE.test(win.title) ||
      AUTH_RE.test(win.title) ||
      PERMISSION_RE.test(win.title) ||
      SAVE_RE.test(win.title) ||
      SAFE_INFO_RE.test(win.title) ||
      /\b(dialog|alert|confirm|prompt|warning|error)\b/i.test(win.title)
    if (!looksDialog) continue
    const entry: DetectedDialog = {
      id: win.id,
      title: win.title,
      ...(win.app ? { app: win.app } : {}),
      source: "world_state",
    }
    byTitle.set(win.title, entry)
    detected.push(entry)
  }

  return detected.map(classifyDialog)
}
