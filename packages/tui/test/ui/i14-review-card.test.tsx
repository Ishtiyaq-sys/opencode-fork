/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { ConfigProvider } from "../../src/config"
import { ThemeProvider, useThemes } from "../../src/context/theme"
import { ReviewCard, formatReviewCardSummary, type PendingReview } from "../../src/feature-plugins/system/review-card"
import { emptyThemeSource, tmpdir } from "../fixture/fixture"
import { TestTuiContexts } from "../fixture/tui-environment"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

test("I14 formatReviewCardSummary formats compact and text-mode summaries", () => {
  const review: PendingReview = {
    id: "rev_1",
    title: "Fix auth",
    filesChanged: 2,
    insertions: 10,
    deletions: 4,
    testsSummary: "5 pass",
    testsPassed: true,
    spendUsd: 0.0125,
    status: "pending",
  }
  expect(formatReviewCardSummary(review)).toBe("2 files (+10/-4) · 5 pass · $0.0125")
  expect(formatReviewCardSummary(review, true)).toBe(
    "Review Fix auth (pending): 2 files (+10/-4), tests 5 pass, spend $0.0125.",
  )
})

test("ReviewCard renders diff, tests, spend and Keep/Discard/Open diff buttons", async () => {
  await using tmp = await tmpdir()
  const review: PendingReview = {
    id: "rev_1",
    title: "Fix auth",
    filesChanged: 2,
    insertions: 10,
    deletions: 4,
    testsSummary: "5 pass",
    testsPassed: true,
    spendUsd: 0.0125,
    status: "pending",
  }
  const app = await testRender(
    () => (
      <TestTuiContexts directory={tmp.path} paths={{ state: tmp.path, home: tmp.path, worktree: tmp.path }}>
        <ConfigProvider config={createTuiResolvedConfig({ animations: true })}>
          <ThemeProvider mode="dark" source={emptyThemeSource}>
            {(() => {
              const theme = useThemes().currentTokens()
              return <ReviewCard theme={theme} review={review} onKeep={() => {}} onDiscard={() => {}} onOpenDiff={() => {}} />
            })()}
          </ThemeProvider>
        </ConfigProvider>
      </TestTuiContexts>
    ),
    { width: 88, height: 14 },
  )
  try {
    await app.renderOnce()
    const frame = app.captureCharFrame()
    expect(frame).toContain("Pending review: Fix auth")
    expect(frame).toContain("Keep [k]")
    expect(frame).toContain("Discard [x]")
    expect(frame).toContain("Open diff [d]")
  } finally {
    app.renderer.destroy()
  }
})
