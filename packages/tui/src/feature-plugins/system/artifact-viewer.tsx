import type { OrchestrationArtifactPreviewResponse } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { openUrl } from "@opencode/util/open"
import { TextAttributes, type MouseEvent, type ScrollBoxRenderable } from "@opentui/core"
import { useRenderer } from "@opentui/solid"
import path from "path"
import { createMemo, Match, Show, Switch } from "solid-js"
import { Keymap } from "../../context/keymap"
import { useConfig } from "../../config"
import { useThemes } from "../../context/theme"
import { clickedLink } from "../../ui/link"
import { outcomeColor } from "../../ui/visual-language"
import { linkedFile, openFile } from "../../util/open-file"
import { getScrollAcceleration } from "../../util/scroll"
import { useToast } from "../../ui/toast"
import { read } from "./artifact-document"
import { folderOf, meaning, size } from "./artifacts-view"

/** One file, read like a document: type-aware, scrollable with wheel or keys, its links and the file itself one click away. */
export function ArtifactViewer(props: { context: Plugin.Context; preview: OrchestrationArtifactPreviewResponse; directory: string; onRelative: (file: string) => boolean }) {
  const theme = props.context.theme
  const syntax = useThemes().currentSyntax
  const config = useConfig().data
  const renderer = useRenderer()
  const toast = useToast()
  const item = () => props.preview.artifact
  const file = () => path.resolve(props.directory, item().path)
  const reading = createMemo(() => read({ path: item().path, content: props.preview.content, binary: props.preview.binary, truncated: props.preview.truncated }))
  let scroll: ScrollBoxRenderable | undefined
  const open = (target: string) => void openUrl(target).catch((error: unknown) => toast.error(error))
  const show = (target: string) => void openFile(target).catch((error: unknown) => toast.error(error))
  /** A web address opens in the browser; a path is looked up beside this file, in the list first. */
  const follow = (event: MouseEvent) => {
    const link = clickedLink(renderer, event)
    if (!link) return
    // The app's own handler for links in a chat must not answer the same click.
    event.stopPropagation()
    const target = linkedFile(link, path.dirname(file()))
    if (!target) return link.startsWith("#") ? undefined : open(link)
    if (!props.onRelative(path.relative(props.directory, target))) show(target)
  }
  const page = () => Math.max(3, (scroll?.viewport.height ?? 10) - 2)
  Keymap.createLayer(() => ({
    commands: [
      { bind: "o", title: "Open the file in its program", group: "Artifacts", run: () => show(file()) },
      { bind: "up,k", title: "Scroll up", group: "Artifacts", run: () => scroll?.scrollBy(-1) },
      { bind: "down,j", title: "Scroll down", group: "Artifacts", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: "Page up", group: "Artifacts", run: () => scroll?.scrollBy(-page()) },
      { bind: "pagedown,space", title: "Page down", group: "Artifacts", run: () => scroll?.scrollBy(page()) },
      { bind: "home,g", title: "To the start", group: "Artifacts", run: () => scroll?.scrollTo(0) },
      { bind: "end,shift+g", title: "To the end", group: "Artifacts", run: () => scroll?.scrollTo(scroll.scrollHeight) },
    ],
  }))
  return (
    <box flexDirection="column" flexGrow={1} flexShrink={1} minHeight={0}>
      <box flexDirection="row" justifyContent="space-between" gap={2} flexShrink={0}>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="none" truncate flexShrink={1}>{path.basename(item().path)}</text>
        <text fg={theme.text.action.primary.base} flexShrink={0} onMouseUp={() => show(file())}>Open in its program [o]</text>
      </box>
      <text wrapMode="none" truncate flexShrink={0}>
        <span style={{ fg: theme.text.muted }}>{`${folderOf(item().path)} · version ${item().version} · ${size(props.preview.totalBytes)} · by ${item().nodeID} · `}</span>
        <span style={{ fg: item().statusDetail === "verified" ? outcomeColor(theme, "success") : props.preview.checksumValid ? theme.text.muted : outcomeColor(theme, "warning") }}>
          {props.preview.checksumValid ? meaning(item().statusDetail) : "Changed on disk since it was listed"}
        </span>
      </text>
      <box height={1} flexShrink={0} />
      <Switch>
        <Match when={reading().kind === "external" ? reading() : undefined}>
          {(shown) => (
            <box flexDirection="column" gap={1} paddingTop={1}>
              <text fg={theme.text.base} wrapMode="word">{(shown() as { why: string }).why}</text>
              <box flexDirection="row">
                <box backgroundColor={theme.background.raised.base} paddingLeft={2} paddingRight={2} onMouseUp={() => show(file())}>
                  <text fg={theme.text.action.primary.base}>{`Open ${path.basename(item().path)}`}</text>
                </box>
              </box>
              <text fg={theme.text.muted} wrapMode="none" truncate onMouseUp={() => show(path.dirname(file()))}>{`Or click here for its folder: ${path.dirname(file())}`}</text>
            </box>
          )}
        </Match>
        <Match when={true}>
          <scrollbox ref={(element: ScrollBoxRenderable) => (scroll = element)} flexGrow={1} flexShrink={1} minHeight={0} scrollAcceleration={getScrollAcceleration(config)}>
            <box width="100%" maxWidth={reading().kind === "document" ? 110 : undefined} paddingRight={2} onMouseUp={follow}>
              <Show
                when={reading().kind === "document"}
                fallback={
                  <code fg={theme.text.base} syntaxStyle={syntax()} conceal={false} filetype={(reading() as { filetype?: string }).filetype} content={(reading() as { text: string }).text} />
                }
              >
                <markdown syntaxStyle={syntax()} content={(reading() as { text: string }).text || "This file is empty."} conceal tableOptions={{ style: "grid", cellPaddingX: 1, borderColor: theme.border.base }} fg={theme.text.base} />
              </Show>
              <Show when={props.preview.truncated}>
                <text fg={theme.text.muted}>{`Only the start is shown here. Press o for the whole file (${size(props.preview.totalBytes)}).`}</text>
              </Show>
            </box>
          </scrollbox>
        </Match>
      </Switch>
    </box>
  )
}
