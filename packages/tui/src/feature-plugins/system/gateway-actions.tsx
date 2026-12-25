import type { Plugin } from "@opencode/plugin/tui"
import { openUrl } from "@opencode/util/open"
import { TextAttributes } from "@opentui/core"
import { Spinner } from "../../component/spinner"
import { Keymap } from "../../context/keymap"
import type { useDialog } from "../../ui/dialog"
import type { useToast } from "../../ui/toast"
import { ask } from "./config-write"

export type GatewayAction =
  | { readonly kind: "gateway.setup" | "gateway.remote" | "gateway.refresh" }
  | { readonly kind: "gateway.service"; readonly action: "start" | "stop" | "restart" | "upgrade" }
  | { readonly kind: "gateway.signin" | "gateway.import"; readonly provider: string }
  | { readonly kind: "gateway.key"; readonly provider: string; readonly name: string; readonly method: "signin" | "key" | "session" | "server"; readonly website?: string }
  | { readonly kind: "gateway.account"; readonly id: string; readonly action: "test" | "enable" | "disable" | "remove" }

type Input = {
  readonly context: Plugin.Context
  readonly dialog: ReturnType<typeof useDialog>
  readonly toast: ReturnType<typeof useToast>
  readonly where: { readonly location?: { readonly directory: string } }
  readonly progress: (text: string) => void
}
type Outcome = { readonly ok: boolean; readonly message: string }

/** Only the person's own interface may change the gateway; this names it. */
const TRUSTED = { headers: { "x-opencode-client": "tui" } }

const api = (context: Plugin.Context) => context.client.experimental["server.gateway"]

function Waiting(props: { context: Plugin.Context; message: string; url: string; code?: string }) {
  const theme = props.context.theme
  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [{ bind: "o", title: "Open the page again", group: "Dialog", run: () => void openUrl(props.url) }],
  }))
  return (
    <box flexDirection="column" gap={1} paddingLeft={4} paddingRight={4} paddingTop={1} paddingBottom={1}>
      <text fg={theme.text.base} attributes={TextAttributes.BOLD}>{props.message}</text>
      {props.code ? <text fg={theme.text.base}>{`Enter this code there: ${props.code}`}</text> : null}
      <text fg={theme.text.muted} wrapMode="char">{props.url}</text>
      <Spinner>Waiting for you to finish in the browser</Spinner>
      <text fg={theme.text.muted}>o opens the page again · esc cancels</text>
    </box>
  )
}

async function signIn(input: Input, provider: string): Promise<Outcome | undefined> {
  const started = (await api(input.context).signin({ ...input.where, provider }, TRUSTED)).data
  if (!started.ok || !started.attempt || !started.url) return started
  const { attempt, url } = started
  void openUrl(url).catch(() => undefined)
  const finish = (code?: string) => api(input.context).finish({ ...input.where, attempt, ...(code ? { code } : {}) }, TRUSTED).then((result) => result.data)
  if (started.mode === "paste") {
    const code = await ask(input.dialog, { title: `${started.message}, then paste the code it shows`, placeholder: url })
    input.dialog.clear()
    if (!code) return undefined
    const result = await finish(code)
    return { ok: result.status === "complete", message: result.message }
  }
  const state = { open: true }
  input.dialog.replace(
    () => <Waiting context={input.context} message={started.message} url={url} code={started.code} />,
    () => (state.open = false),
    { size: "large" },
  )
  while (state.open) {
    await Bun.sleep(2500)
    if (!state.open) return undefined
    const result = await finish()
    if (result.status === "pending") continue
    input.dialog.clear()
    return { ok: result.status === "complete", message: result.message }
  }
  return undefined
}

/** Follows work the server does by itself, so the page shows each step and leaving it stops nothing. */
async function follow(input: Input, done: string): Promise<Outcome> {
  while (true) {
    await Bun.sleep(900)
    const status = (await api(input.context).status(input.where)).data
    if (status.task?.running) {
      input.progress(status.task.step)
      continue
    }
    return status.task?.error ? { ok: false, message: status.task.error } : { ok: true, message: done }
  }
}

/** Runs one gateway action; undefined when the person backed out. */
export async function runGateway(input: Input, action: GatewayAction): Promise<Outcome | undefined> {
  const gateway = api(input.context)
  switch (action.kind) {
    case "gateway.setup": {
      const started = (await gateway.setup(input.where, TRUSTED)).data
      return started.ok ? follow(input, "OmniRoute is ready. Add any account below, or pick a model with /models.") : started
    }
    case "gateway.remote": {
      const url = await ask(input.dialog, { title: "Address of the OmniRoute gateway", placeholder: "https://gateway.example.com" })
      if (!url) return void input.dialog.clear()
      const key = await ask(input.dialog, { title: "Its API key", placeholder: "made in that gateway's dashboard, under API keys" })
      input.dialog.clear()
      return (await gateway.setup({ ...input.where, url, ...(key ? { key } : {}) }, TRUSTED)).data
    }
    case "gateway.refresh":
      return (await gateway.refresh(input.where, TRUSTED)).data
    case "gateway.service": {
      const started = (await gateway.service({ ...input.where, action: action.action }, TRUSTED)).data
      return started.ok ? follow(input, action.action === "stop" ? "OmniRoute stopped" : "OmniRoute is running") : started
    }
    case "gateway.signin":
      return signIn(input, action.provider)
    case "gateway.import":
      return (await gateway.import({ ...input.where, provider: "codex" }, TRUSTED)).data
    case "gateway.key": {
      const url = action.method === "server" ? await ask(input.dialog, { title: `${action.name}: address`, placeholder: "http://127.0.0.1:11434/v1" }) : undefined
      if (action.method === "server" && !url) return void input.dialog.clear()
      const key = await ask(input.dialog, {
        title: `${action.name}: ${action.method === "key" ? "API key" : action.method === "server" ? "key, if it needs one" : "session cookie or token"}`,
        placeholder: action.method === "server" ? "leave empty if it needs none" : action.website ? `from ${action.website}` : "paste it",
      })
      input.dialog.clear()
      if (!key && !url) return undefined
      return (await gateway.key({ ...input.where, provider: action.provider, ...(key ? { key } : {}), ...(url ? { url } : {}) }, TRUSTED)).data
    }
    case "gateway.account":
      return (await gateway.account({ ...input.where, id: action.id, action: action.action }, TRUSTED)).data
  }
}
