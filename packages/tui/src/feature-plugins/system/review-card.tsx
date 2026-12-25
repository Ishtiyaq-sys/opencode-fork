import type { ResolvedTheme } from "@opencode/theme/tui"
import { Show } from "solid-js"
import { useAccessibleTextMode } from "../../ui/accessible-text"
import { ButtonBar, type ButtonSpec } from "../../ui/button"
import { outcomeColor } from "../../ui/visual-language"

export interface PendingReview {
  readonly id: string
  readonly title: string
  readonly filesChanged: number
  readonly insertions: number
  readonly deletions: number
  readonly testsSummary: string
  readonly testsPassed: boolean
  readonly spendUsd: number
  readonly status: "pending" | "kept" | "discarded"
}

export function formatReviewCardSummary(review: PendingReview, plainText = false): string {
  const diff = `${review.filesChanged} file${review.filesChanged === 1 ? "" : "s"} (+${review.insertions}/-${review.deletions})`
  if (plainText) {
    return `Review ${review.title} (${review.status}): ${diff}, tests ${review.testsSummary}, spend $${review.spendUsd.toFixed(4)}.`
  }
  return `${diff} · ${review.testsSummary} · $${review.spendUsd.toFixed(4)}`
}

export function ReviewCard(props: {
  theme: ResolvedTheme
  review: PendingReview
  plainText?: boolean
  onKeep?: () => void
  onDiscard?: () => void
  onOpenDiff?: () => void
}) {
  const plain = () => props.plainText ?? useAccessibleTextMode()()
  const settled = () => props.review.status !== "pending"

  const statusColor = () => {
    if (props.review.status === "kept") return outcomeColor(props.theme, "success")
    if (props.review.status === "discarded") return outcomeColor(props.theme, "error")
    return outcomeColor(props.theme, "warning")
  }

  const buttons = (): ButtonSpec[] => [
    { id: "keep", label: "Keep", shortcut: "k", variant: "primary", disabled: settled() || !props.onKeep, onPress: () => props.onKeep?.() },
    { id: "discard", label: "Discard", shortcut: "x", variant: "destructive", disabled: settled() || !props.onDiscard, onPress: () => props.onDiscard?.() },
    { id: "diff", label: "Open diff", shortcut: "d", disabled: !props.onOpenDiff, onPress: () => props.onOpenDiff?.() },
  ]

  return (
    <box
      flexDirection="column"
      gap={1}
      border
      borderColor={props.theme.border.base}
      paddingLeft={1}
      paddingRight={1}
      paddingTop={1}
      paddingBottom={1}
    >
      <box flexDirection="row" justifyContent="space-between">
        <text fg={props.theme.text.base}>
          <b>{`Pending review: ${props.review.title}`}</b>
        </text>
        <text fg={statusColor()}>{props.review.status}</text>
      </box>
      <Show
        when={!plain()}
        fallback={
          <text fg={props.theme.text.base} wrapMode="word">
            {formatReviewCardSummary(props.review, true)}
          </text>
        }
      >
        <text fg={props.theme.text.base} wrapMode="word">
          {`Diff: ${props.review.filesChanged} files (+${props.review.insertions}/-${props.review.deletions})`}
        </text>
        <text fg={outcomeColor(props.theme, props.review.testsPassed ? "success" : "error")} wrapMode="word">
          {`Tests: ${props.review.testsSummary}`}
        </text>
        <text fg={props.theme.text.muted}>{`Spend: $${props.review.spendUsd.toFixed(4)}`}</text>
      </Show>
      <ButtonBar buttons={buttons()} />
    </box>
  )
}
