import type { OrchestrationArtifactItemView } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import path from "path"
import { createMemo, For, Show } from "solid-js"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { folderOf, meaning } from "./artifacts-view"
import { outcomeColor } from "../../ui/visual-language"

type Item = OrchestrationArtifactItemView

/**
 * Which file was made from which. Every file is in the list on the left; the right side answers three questions about the
 * selected one: what it was made from, what it is, and what goes out of date when it changes.
 */
export function DependencyView(props: {
  context: Plugin.Context
  tiers: ReadonlyArray<ReadonlyArray<Item>>
  selected: Item | undefined
  upstream: ReadonlySet<string>
  downstream: ReadonlySet<string>
  onSelect: (id: string) => void
}) {
  const theme = props.context.theme
  const dimensions = useTerminalDimensions()
  const wide = () => dimensions().width >= 100
  const room = () => Math.max(5, dimensions().height - 12)
  const stale = (item: Item) => !item.valid || item.statusDetail === "outdated"
  const color = (item: Item) => (stale(item) ? outcomeColor(theme, "warning") : item.statusDetail === "verified" ? outcomeColor(theme, "success") : theme.text.muted)
  const all = () => props.tiers.flat()
  const listed = createMemo(() => {
    const rows = props.tiers.flatMap((tier, index) =>
      tier.length === 0 ? [] : [{ heading: index === 0 ? "Starting points" : index === 1 ? "Made from those" : `Step ${index + 1}`, item: undefined }, ...tier.map((item) => ({ heading: "", item }))],
    )
    const count = wide() ? room() : Math.max(4, Math.floor(room() / 2))
    const at = Math.max(0, rows.findIndex((row) => row.item?.id !== undefined && row.item.id === props.selected?.id))
    const start = Math.max(0, Math.min(at - Math.floor(count / 2), rows.length - count))
    return rows.slice(start, start + count)
  })
  const related = (ids: ReadonlySet<string>) => all().filter((item) => ids.has(item.id))
  const Related = (group: { title: string; none: string; items: ReadonlyArray<Item> }) => {
    const shown = () => Math.max(2, Math.floor((room() - 9) / 2))
    return (
      <box flexDirection="column" flexShrink={0}>
        <text wrapMode="none">
          <span style={{ fg: theme.text.base, bold: true }}>{group.title}</span>
          <span style={{ fg: theme.text.muted }}>{group.items.length > 0 ? `  ${group.items.length}` : ""}</span>
        </text>
        <For each={group.items.slice(0, shown())} fallback={<text fg={theme.text.muted}>{`  ${group.none}`}</text>}>
          {(item, index) => (
            <text wrapMode="none" truncate onMouseUp={() => props.onSelect(item.id)}>
              <span style={{ fg: theme.text.muted }}>{index() === Math.min(group.items.length, shown()) - 1 ? "  └─ " : "  ├─ "}</span>
              <span style={{ fg: theme.text.base }}>{path.basename(item.path)}</span>
              <span style={{ fg: color(item) }}>{`  ${meaning(item.statusDetail)}`}</span>
            </text>
          )}
        </For>
        <Show when={group.items.length > shown()}>
          <text fg={theme.text.muted}>{`     and ${group.items.length - shown()} more`}</text>
        </Show>
      </box>
    )
  }
  return (
    <box flexDirection={wide() ? "row" : "column"} gap={wide() ? 3 : 1} flexGrow={1}>
      <box
        flexDirection="column"
        width={wide() ? "42%" : "100%"}
        flexShrink={0}
        onMouseScroll={(event) => {
          const next = all()[all().findIndex((item) => item.id === props.selected?.id) + (event.scroll?.direction === "up" ? -1 : 1)]
          if (next) props.onSelect(next.id)
        }}
      >
        <For each={listed()}>
          {(row) => (
            <Show when={row.item} fallback={<text fg={theme.text.muted} flexShrink={0}>{row.heading}</text>}>
              {(item) => {
                const active = () => item().id === props.selected?.id
                const mark = () => (active() ? "▸" : props.upstream.has(item().id) ? "↑" : props.downstream.has(item().id) ? "↓" : "·")
                return (
                  <box flexDirection="row" gap={1} flexShrink={0} paddingLeft={1} paddingRight={1} backgroundColor={active() ? theme.background.raised.base : theme.background.base} onMouseDown={() => props.onSelect(item().id)}>
                    <text fg={mark() === "·" ? theme.text.muted : outcomeColor(theme, "info")} width={1} flexShrink={0}>{mark()}</text>
                    <text fg={theme.text.base} attributes={active() ? TextAttributes.BOLD : undefined} wrapMode="none" truncate flexGrow={1} flexShrink={1}>{path.basename(item().path)}</text>
                    <Show when={stale(item())}>
                      <text fg={color(item())} flexShrink={0}>{meaning(item().statusDetail)}</text>
                    </Show>
                  </box>
                )
              }}
            </Show>
          )}
        </For>
      </box>
      <Show when={props.selected}>
        {(item) => (
          <box flexDirection="column" gap={1} flexGrow={1} flexShrink={1}>
            <Related title="↑ Made from" none="Nothing else here; it is a starting point" items={related(props.upstream)} />
            <box flexDirection="column" border={["left"]} borderColor={theme.text.formfield.selected} paddingLeft={1} flexShrink={0}>
              <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none" truncate>{path.basename(item().path)}</text>
              <text fg={theme.text.muted} wrapMode="none" truncate>{folderOf(item().path)}</text>
              <text wrapMode="none" truncate>
                <span style={{ fg: color(item()) }}>{meaning(item().statusDetail)}</span>
                <span style={{ fg: theme.text.muted }}>{` · version ${item().version} · by ${item().nodeID}`}</span>
              </text>
              <Show when={item().invalidationReason}>{(reason) => <text fg={outcomeColor(theme, "warning")} wrapMode="word">{`Why: ${reason()}`}</text>}</Show>
            </box>
            <Related title="↓ Used for" none="No other file was made from it" items={related(props.downstream)} />
            <text fg={theme.text.muted} wrapMode="word">
              {props.downstream.size > 0 ? "When this file changes, the files it is used for are marked out of date." : ""}
            </text>
          </box>
        )}
      </Show>
    </box>
  )
}
