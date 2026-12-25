import type { OrchestrationArtifactItemView } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes, type RGBA } from "@opentui/core"
import { mkdir, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { pathToFileURL } from "url"
import { createMemo, For, Show } from "solid-js"
import { openFile } from "../../util/open-file"
import { useTerminalDimensions } from "../../util/terminal-dimensions"
import { byFolder, meaning, page, size } from "./artifacts-view"

type Item = OrchestrationArtifactItemView

/** Writes the project's list as a page in the person's own temp folder, opens it, and returns its address. */
export const openPage = async (context: Plugin.Context, directory: string) => {
  const listed = await context.client.experimental.orchestration.artifacts({ location: { directory }, limit: 500 })
  const folder = path.join(os.tmpdir(), `opencode-pages-${os.userInfo().uid}`)
  const name = path.basename(directory) || "project"
  const file = path.join(folder, `${name}-artifacts.html`)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await writeFile(file, page({ title: name, directory, items: listed.data?.items ?? [], now: Date.now() }), { mode: 0o600 })
  await openFile(file)
  return pathToFileURL(file).href
}

export function ArtifactList(props: {
  context: Plugin.Context
  items: ReadonlyArray<Item>
  current: Item | undefined
  link?: string
  icon: (item: Item) => string
  color: (item: Item) => RGBA
  onSelect: (item: Item) => void
  onOpen: () => void
  onMove: (by: number) => void
}) {
  const theme = props.context.theme
  const dimensions = useTerminalDimensions()
  const wide = () => dimensions().width >= 100
  const visible = createMemo(() => {
    const sections = byFolder(props.items)
    const rows = sections.flatMap((group) => [{ group, item: undefined }, ...group.files.map((item) => ({ group, item }))])
    const count = Math.max(4, dimensions().height - 13 - Math.min(sections.length, 8))
    const at = Math.max(0, rows.findIndex((row) => row.item !== undefined && row.item === props.current))
    const start = Math.max(0, Math.min(at - Math.floor(count / 2), rows.length - count))
    return rows.slice(start, start + count)
  })
  return (
    <box flexDirection="column" flexGrow={1} onMouseScroll={(event) => props.onMove(event.scroll?.direction === "up" ? -1 : 1)}>
      <text fg={theme.text.muted} wrapMode="none" truncate flexShrink={0} onMouseUp={() => props.link && void openFile(new URL(props.link).pathname).catch(() => undefined)}>
        {props.link ? `In the browser: ${props.link}` : "Every file the agents made, by folder. Press b to see them in the browser."}
      </text>
      <box height={1} flexShrink={0} />
      <For each={visible()}>
        {(row, index) => (
          <Show
            when={row.item}
            fallback={
              <box flexShrink={0} paddingTop={index() === 0 ? 0 : 1}>
                <text wrapMode="none" truncate>
                  <span style={{ fg: theme.text.base, bold: true }}>{row.group.folder}</span>
                  <span style={{ fg: theme.text.muted }}>{`  ${row.group.files.length}`}</span>
                </text>
              </box>
            }
          >
            {(item) => {
              const active = () => item() === props.current
              return (
                <box
                  flexDirection="row"
                  flexShrink={0}
                  gap={2}
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={active() ? theme.background.raised.base : theme.background.base}
                  onMouseUp={() => {
                    props.onSelect(item())
                    props.onOpen()
                  }}
                >
                  <text fg={props.color(item())} width={1} flexShrink={0}>{props.icon(item())}</text>
                  <text fg={theme.text.base} attributes={active() ? TextAttributes.BOLD : undefined} wrapMode="none" truncate flexGrow={1} flexShrink={1}>
                    {path.basename(item().path)}
                  </text>
                  <Show when={wide()}>
                    <text fg={theme.text.muted} width={14} flexShrink={0} wrapMode="none" truncate>{`by ${item().nodeID}`}</text>
                    <text fg={theme.text.muted} width={9} flexShrink={0} wrapMode="none">{size(item().sizeBytes).padStart(9)}</text>
                  </Show>
                  <text fg={theme.text.muted} width={4} flexShrink={0} wrapMode="none">{`v${item().version}`}</text>
                  <text fg={props.color(item())} width={17} flexShrink={0} wrapMode="none">{meaning(item().statusDetail)}</text>
                </box>
              )
            }}
          </Show>
        )}
      </For>
    </box>
  )
}
