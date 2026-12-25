import { Plugin } from "@opencode/plugin/tui"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { outcomeColor } from "../../ui/visual-language"

/** What the server returns, as the client types it. */
export type Snapshot = Awaited<ReturnType<Plugin.Context["client"]["experimental"]["harness"]["snapshot"]>>["data"]

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })

/**
 * A session's snapshot (`G1`), read from the server and read again when `harness.updated` announces a newer revision.
 * Every screen that shows session state reads this instead of folding events itself, so two screens never disagree.
 */
export function watchSnapshot(context: Plugin.Context, sessionID: () => string | undefined) {
  const [snapshot, setSnapshot] = createSignal<Snapshot>()
  // One read at a time; an announcement that arrives during a read asks for one more afterwards.
  let reading = false
  let again = false
  // Revisions count one server process's changes, so they compare only within one connection: the first answer after a
  // reconnect is taken whatever its number, and an answer asked for before it is dropped.
  let connection = 0
  let shown = 0
  const load = () => {
    const id = sessionID()
    if (!id) return setSnapshot(undefined)
    if (reading) {
      again = true
      return
    }
    reading = true
    const asked = connection
    const location = context.data.session.get(id)?.location
    void context.client.experimental.harness
      .snapshot({ sessionID: id, ...(location ? { location } : {}) })
      .then((response) => {
        // A read that finishes after a newer one never moves the screen back.
        if (sessionID() !== id || asked !== connection) return
        const first = shown !== asked
        shown = asked
        setSnapshot((current) => (!first && current && current.sessionID === id && current.revision > response.data.revision ? current : response.data))
      })
      .catch(() => {})
      .finally(() => {
        reading = false
        if (!again) return
        again = false
        load()
      })
  }
  onCleanup(
    context.data.on("harness.updated", (event) => {
      const current = snapshot()
      if (event.data.identity.sessionID === sessionID() && (shown !== connection || !current || event.data.revision > current.revision)) load()
    }),
  )
  onCleanup(
    context.data.on("server.connected", () => {
      connection += 1
      load()
    }),
  )
  createEffect(on(sessionID, load))
  return snapshot
}

/**
 * What a session cost, in words: its own spend, then what its helpers spent. Tokens on a model with no known price are
 * said to be unpriced, never shown as $0 (`1.4`).
 */
export function spendText(cost: Snapshot["cost"]) {
  const part = (usd: number, unpriced: number | undefined) =>
    usd > 0 && unpriced ? `${money.format(usd)} + unpriced` : usd > 0 ? money.format(usd) : unpriced ? "unpriced" : undefined
  const own = part(cost.usd, cost.unpricedTokens)
  const children = cost.children && part(cost.children.usd, cost.children.unpricedTokens)
  if (!children) return own
  return `${own ?? money.format(0)} + ${children} by ${cost.children!.sessions} helper${cost.children!.sessions === 1 ? "" : "s"}`
}

const statusKind = (status: Snapshot["status"]) =>
  status === "error" ? "error" : status === "retry" ? "warning" : status === "busy" ? "info" : "success"

/** The chips of one snapshot: what it is doing, what it cost, what waits for the person. Pure: it shows the snapshot it is given. */
export function snapshotChips(snapshot: Snapshot) {
  const progress = snapshot.progress
  const parts = progress.open + progress.satisfied + progress.waived
  return [
    snapshot.status,
    snapshot.activity.steps > 0 ? `${snapshot.activity.steps} step${snapshot.activity.steps === 1 ? "" : "s"} in all` : undefined,
    parts > 0 ? `${progress.satisfied + progress.waived}/${parts} done` : undefined,
    snapshot.children.some((child) => child.state === "running")
      ? `${snapshot.children.filter((child) => child.state === "running").length} helping`
      : undefined,
    spendText(snapshot.cost),
    snapshot.asks.length > 0 ? `${snapshot.asks.length} need${snapshot.asks.length === 1 ? "s" : ""} you` : undefined,
  ].filter((chip): chip is string => chip !== undefined)
}

export function SnapshotChips(props: { theme: ResolvedTheme; snapshot: Snapshot }) {
  const chips = () => snapshotChips(props.snapshot)
  return (
    <box flexShrink={0} flexDirection="row">
      <text fg={outcomeColor(props.theme, statusKind(props.snapshot.status))} wrapMode="none">
        {chips()[0]}
      </text>
      <text fg={props.theme.text.muted} wrapMode="none">
        {chips()
          .slice(1)
          .map((chip) => ` · ${chip}`)
          .join("")}
        {` · r${props.snapshot.revision}`}
      </text>
    </box>
  )
}

export default Plugin.define({
  id: "opencode.harness-snapshot",
  setup(context) {
    context.ui.slot({
      append: "prompt.footer.status",
      render: (input) => {
        const snapshot = watchSnapshot(context, () => input.sessionID)
        return (
          // Revision 0 means nothing has happened in the session yet, so there is nothing to show.
          <Show when={snapshot()?.revision}>
            <SnapshotChips theme={context.theme} snapshot={snapshot()!} />
          </Show>
        )
      },
    })
  },
})
