import { Plugin } from "@opencode/plugin/tui"
import { createMemo, Show } from "solid-js"
import { contextUsage } from "../../util/session"
import { spendText, watchSnapshot } from "../system/snapshot"

export function SidebarContext(props: { context: Plugin.Context; sessionID: string }) {
  const theme = props.context.theme
  const msg = createMemo(() => props.context.data.session.message.list(props.sessionID))
  const session = createMemo(() => props.context.data.session.get(props.sessionID))
  // Spend is the server's (`G1`): own steps plus every helper below, with unpriced tokens named.
  const snapshot = watchSnapshot(props.context, () => props.sessionID)
  const spend = createMemo(() => {
    const cost = snapshot()?.cost
    return cost && spendText(cost)
  })

  const state = createMemo(() =>
    contextUsage(msg(), props.context.data.location.model.list(session()?.location), session()?.revert?.messageID),
  )

  return (
    <Show when={state() || spend()}>
      <box>
        <text fg={theme.text.base}>
          <b>Context</b>
        </text>
        <Show when={state()}>
          {(value) => (
            <>
              <text fg={theme.text.muted}>{value().tokens.toLocaleString()} tokens</text>
              <Show when={value().percent !== undefined}>
                <text fg={theme.text.muted}>{value().percent}% used</text>
              </Show>
            </>
          )}
        </Show>
        <Show when={spend()}>
          {(value) => <text fg={theme.text.muted}>{value()} spent</text>}
        </Show>
        <Show when={snapshot()?.cost.unpricedTokens || snapshot()?.cost.children?.unpricedTokens}>
          <text fg={theme.text.muted}>No price known for some models · set one in /add-model</text>
        </Show>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "opencode.sidebar.context",
  setup(context) {
    context.ui.slot({
      append: "sidebar.content",
      render: (props) => <SidebarContext context={context} sessionID={props.sessionID} />,
    })
  },
})
