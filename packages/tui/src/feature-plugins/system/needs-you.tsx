import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { ButtonBar, type ButtonSpec } from "../../ui/button"
import { useToast } from "../../ui/toast"
import { linear } from "../../util/view-mode"
import { outcomeColor } from "../../ui/visual-language"

/** What the server returns for one waiting question, as the client types it. */
export type Ask = Awaited<ReturnType<Plugin.Context["client"]["experimental"]["harness"]["asks"]>>["data"][number]

/**
 * The questions waiting for a person (`G2`): one session's, or all of them when no session is given. They are read from the
 * server and read again whenever any session's snapshot changes, so a question answered in another terminal leaves here
 * as soon as the server says so.
 */
export function watchAsks(context: Plugin.Context, sessionID: () => string | undefined) {
  const [asks, setAsks] = createSignal<ReadonlyArray<Ask>>([])
  let reading = false
  let again = false
  const load = () => {
    if (reading) {
      again = true
      return
    }
    reading = true
    const id = sessionID()
    const location = id ? context.data.session.get(id)?.location : undefined
    void context.client.experimental.harness
      .asks({ ...(id ? { sessionID: id } : {}), ...(location ? { location } : {}) })
      .then((response) => setAsks(response.data))
      .catch(() => {})
      .finally(() => {
        reading = false
        if (!again) return
        again = false
        load()
      })
  }
  // Any session's change can add or clear a question, so the global list reads again on every announcement.
  onCleanup(context.data.on("harness.updated", (event) => (!sessionID() || event.data.identity.sessionID === sessionID()) && load()))
  onCleanup(context.data.on("server.connected", () => load()))
  createEffect(on(sessionID, load))
  return asks
}

const label = (ask: Ask, id: string, fallback: string) => ask.choices.find((choice) => choice.id === id)?.label ?? fallback

/** Answers one question through the part of the harness that asked it. Forms are answered in their own form. */
export async function answer(context: Plugin.Context, ask: Ask, choice: string) {
  if (ask.kind === "permission")
    return void (await context.client.permission.reply({
      sessionID: ask.sessionID,
      requestID: ask.id,
      decision: choice as "once" | "always" | "reject",
    }))
  if (ask.kind === "block")
    return void (await context.client.experimental.block.answer({ blockID: ask.id, outcome: choice as "granted" | "denied" }))
}

/** One card for the oldest waiting question, with ✓ allow, = always, ✗ deny and ? to see what it would do. */
export function NeedsYouCard(props: {
  theme: Plugin.Context["theme"]
  asks: ReadonlyArray<Ask>
  onAnswer: (ask: Ask, choice: string) => void
  /** Shows what answering would do. Collapsed by default so a card is one line plus its buttons. */
  details?: boolean
  onDetails?: () => void
}) {
  const ask = () => props.asks[0]
  const buttons = (current: Ask): ButtonSpec[] => [
    ...(current.choices.some((choice) => choice.id === "once" || choice.id === "granted")
      ? [{ id: "yes", label: `✓ ${label(current, "once", label(current, "granted", "Allow"))}`, shortcut: "alt+y", variant: "primary" as const, onPress: () => props.onAnswer(current, current.kind === "block" ? "granted" : "once") }]
      : []),
    ...(current.choices.some((choice) => choice.id === "always")
      ? [{ id: "always", label: `= ${label(current, "always", "Always")}`, shortcut: "alt+=", onPress: () => props.onAnswer(current, "always") }]
      : []),
    ...(current.choices.some((choice) => choice.id === "reject" || choice.id === "denied")
      ? [{ id: "no", label: `✗ ${label(current, "reject", label(current, "denied", "Deny"))}`, shortcut: "alt+n", variant: "destructive" as const, onPress: () => props.onAnswer(current, current.kind === "block" ? "denied" : "reject") }]
      : []),
    { id: "why", label: "?", shortcut: "alt+/", onPress: () => props.onDetails?.() },
  ]
  return (
    <Show when={ask()}>
      {(current) => (
        <box flexDirection="column" flexShrink={0} paddingLeft={1} paddingRight={1}>
          <box flexDirection="row" gap={1}>
            <text fg={outcomeColor(props.theme, "warning")} attributes={TextAttributes.BOLD} wrapMode="none">
              Needs you
            </text>
            <text fg={props.theme.text.base}>{current().question}</text>
            <Show when={props.asks.length > 1}>
              <text fg={props.theme.text.muted} wrapMode="none">{`(+${props.asks.length - 1} more)`}</text>
            </Show>
          </box>
          <Show when={props.details && current().consequence}>
            <text fg={props.theme.text.muted}>{current().consequence}</text>
          </Show>
          <Show
            when={current().choices.length > 0}
            fallback={<text fg={props.theme.text.muted}>Answer it in the form on its session.</text>}
          >
            <ButtonBar buttons={buttons(current())} />
          </Show>
        </box>
      )}
    </Show>
  )
}

function Card(props: { context: Plugin.Context; sessionID: string | undefined }) {
  const toast = useToast()
  const asks = watchAsks(props.context, () => props.sessionID)
  const [details, setDetails] = createSignal(false)
  // Linear view says each new question once, as a short line, instead of relying on the card appearing.
  const announced = new Set<string>()
  createEffect(() =>
    asks().forEach((ask) => {
      if (announced.has(ask.id)) return
      announced.add(ask.id)
      if (linear()) toast.show({ variant: "warning", message: `Needs you: ${ask.question}`, duration: 8000 })
    }),
  )
  const respond = (ask: Ask, choice: string) => answer(props.context, ask, choice).catch((error) => toast.error(error instanceof Error ? error : new Error(String(error))))
  props.context.keymap.layer(() => ({
    commands: [
      { id: "needs-you.allow", title: "Allow the waiting question", group: "Needs you", run: () => { const ask = asks()[0]; if (ask) void respond(ask, ask.kind === "block" ? "granted" : "once") } },
      { id: "needs-you.always", title: "Always allow the waiting question", group: "Needs you", run: () => { const ask = asks()[0]; if (ask?.kind === "permission") void respond(ask, "always") } },
      { id: "needs-you.deny", title: "Deny the waiting question", group: "Needs you", run: () => { const ask = asks()[0]; if (ask) void respond(ask, ask.kind === "block" ? "denied" : "reject") } },
      { id: "needs-you.why", title: "Show what answering the waiting question would do", group: "Needs you", run: () => setDetails((open) => !open) },
    ],
  }))
  return <NeedsYouCard theme={props.context.theme} asks={asks()} details={details()} onDetails={() => setDetails((open) => !open)} onAnswer={(ask, choice) => void respond(ask, choice)} />
}

export default Plugin.define({
  id: "opencode.needs-you",
  setup(context) {
    context.ui.slot({ prepend: "session.composer.top", render: (input) => <Card context={context} sessionID={input.sessionID} /> })
    // Home shows every session's questions, including the global ones an MCP server asked.
    context.ui.slot({ append: "home.footer.status", render: () => <Card context={context} sessionID={undefined} /> })
  },
})
