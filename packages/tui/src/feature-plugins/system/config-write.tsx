import type { Plugin } from "@opencode/plugin/tui"
import type { useDialog } from "../../ui/dialog"
import { DialogConfirm } from "../../ui/dialog-confirm"
import { DialogPrompt } from "../../ui/dialog-prompt"
import type { useToast } from "../../ui/toast"

export type ConfigPatch = Parameters<Plugin.Context["client"]["experimental"]["config"]["update"]>[0]
type Dialog = ReturnType<typeof useDialog>
type Toast = ReturnType<typeof useToast>

/** A name the config may key a provider or MCP server by. */
export const CONFIG_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/

/** Turns a display name such as "My Router" into a config key such as "my-router". */
export function configName(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
}

/** Asks for one line of text; resolves undefined when the person cancels or leaves it empty. */
export function ask(dialog: Dialog, input: { title: string; placeholder?: string; value?: string }) {
  return new Promise<string | undefined>((resolve) => {
    dialog.replace(
      () => (
        <DialogPrompt
          title={input.title}
          placeholder={input.placeholder ?? ""}
          value={input.value}
          onConfirm={(value) => resolve(value.trim() || undefined)}
          onCancel={() => resolve(undefined)}
        />
      ),
      () => resolve(undefined),
    )
  })
}

export function confirm(dialog: Dialog, input: { title: string; message: string; label: string }) {
  return new Promise<boolean>((resolve) => {
    dialog.replace(
      () => (
        <DialogConfirm
          title={input.title}
          message={input.message}
          label={{ confirm: input.label, cancel: "Cancel" }}
          onConfirm={() => resolve(true)}
          onCancel={() => resolve(false)}
        />
      ),
      () => resolve(false),
    )
  })
}

/** Shows the exact change to the global config, and saves it only after the person agrees. */
export async function saveConfig(
  context: Plugin.Context,
  dialog: Dialog,
  toast: Toast,
  input: { title: string; patch: ConfigPatch; done: string },
) {
  const agreed = await confirm(dialog, {
    title: input.title,
    message: `This change is written to your global opencode config:\n\n${JSON.stringify(input.patch, null, 2)}`,
    label: "Save",
  })
  if (!agreed) {
    dialog.clear()
    return false
  }
  return context.client.experimental.config.update(input.patch).then(
    () => {
      dialog.clear()
      toast.show({ variant: "success", message: input.done })
      return true
    },
    (cause: unknown) => {
      dialog.clear()
      toast.show({ variant: "error", message: `Not saved: ${cause instanceof Error ? cause.message : String(cause)}` })
      return false
    },
  )
}
