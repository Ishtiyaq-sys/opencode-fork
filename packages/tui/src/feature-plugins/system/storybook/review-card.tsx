import type { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { ReviewCard, type PendingReview } from "../review-card"
import { StoryFooter } from "./footer"
import type { Story } from "./index"

const initialReview = (): PendingReview => ({
  id: "rev_1",
  title: "Add webhook trigger signature guard (I1)",
  filesChanged: 3,
  insertions: 84,
  deletions: 12,
  testsSummary: "14 pass, 0 fail",
  testsPassed: true,
  spendUsd: 0.0342,
  status: "pending",
})

function ReviewCardStory(props: { context: Plugin.Context }) {
  const [review, setReview] = createSignal<PendingReview>(initialReview())
  const [status, setStatus] = createSignal("pending")

  const keep = () => {
    setReview((cur) => ({ ...cur, status: "kept" }))
    setStatus("kept (local)")
  }
  const discard = () => {
    setReview((cur) => ({ ...cur, status: "discarded" }))
    setStatus("discarded (local)")
  }
  const openDiff = () => setStatus("opened diff preview (local)")

  props.context.keymap.layer(() => ({
    commands: [
      { bind: "k", title: "Keep", group: "Story", run: keep },
      { bind: "x", title: "Discard", group: "Story", run: discard },
      { bind: "d", title: "Open diff", group: "Story", run: openDiff },
      {
        bind: "r",
        title: "Reset",
        group: "Story",
        run: () => {
          setReview(initialReview())
          setStatus("pending")
        },
      },
      {
        bind: "escape",
        title: "Back",
        group: "Story",
        run: () => props.context.ui.router.navigate({ type: "plugin", name: "storybook" }),
      },
    ],
  }))

  return (
    <box flexDirection="column" width="100%" height="100%" justifyContent="space-between" padding={1}>
      <ReviewCard
        theme={props.context.theme}
        review={review()}
        onKeep={keep}
        onDiscard={discard}
        onOpenDiff={openDiff}
      />
      <StoryFooter
        context={props.context}
        title="I14 Review Card"
        status={status()}
        controls={[
          { shortcut: "k", label: "keep" },
          { shortcut: "x", label: "discard" },
          { shortcut: "d", label: "open diff" },
          { shortcut: "r", label: "reset" },
          { shortcut: "esc", label: "back" },
        ]}
      />
    </box>
  )
}

export const reviewCardStory: Story = {
  id: "review-card",
  title: "I14 Review Card (Keep / Discard / Open diff)",
  render: (context) => <ReviewCardStory context={context} />,
}
