import { expect, test } from "../../lab/playwright/test"

test("renders plain-language empty states when no runs, decisions, or spend exist", async ({ mount }) => {
  const root = await mount("session-harness-panel--empty")
  await expect(root.getByText("No orchestration runs yet.")).toBeVisible()
  await expect(root.getByText("No policy decisions recorded yet.")).toBeVisible()
  await expect(root.getByText("No spend thresholds reported yet.")).toBeVisible()
})

test("renders a running orchestration run with two nodes and policy decisions", async ({ mount }) => {
  const root = await mount("session-harness-panel--running-with-two-nodes")
  await expect(root.getByText("Refactor config loader and add validation tests")).toBeVisible()
  await expect(root.getByText("builder-1 (worker)")).toBeVisible()
  await expect(root.getByText("verifier-1 (verifier)")).toBeVisible()
  await expect(root.getByText("lock.unlock · front_door")).toBeVisible()
  await expect(root.getByText("device rule: physical, unlocks something real")).toBeVisible()
})

test("renders budget progress bars at 90 percent", async ({ mount }) => {
  const root = await mount("session-harness-panel--budget-at-ninety-percent")
  const sessionBar = root.getByRole("progressbar", { name: "session spend" })
  await expect(sessionBar).toHaveAttribute("aria-valuenow", "90")
  await expect(root.getByText("4.50 / 5.00 (90%)")).toBeVisible()
})
