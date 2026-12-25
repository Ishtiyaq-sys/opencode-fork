import { expect, test } from "../../lab/playwright/test"

test("doctor lists each check with its status and details", async ({ mount }) => {
  const root = await mount("session-harness-workspace--doctor")
  const backups = root.getByRole("listitem").filter({ hasText: "backups" })
  await expect(backups.getByText("problem")).toBeVisible()
  await expect(backups.getByText("No verified backup in 8 days")).toBeVisible()
  await expect(root.getByRole("listitem")).toHaveCount(2)
})

test("nexus draws the run and lists the same agents as text", async ({ mount }) => {
  const root = await mount("session-harness-workspace--nexus")
  const graph = root.getByRole("img", { name: /Graph of the run's agents/ })
  await expect.poll(() => graph.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(240)
  await expect(root.getByText("builder-1 (worker)")).toBeVisible()
})

test("an empty list and a failed read say so in plain words", async ({ mount }) => {
  await expect((await mount("session-harness-workspace--needs-you-empty")).getByRole("status")).toHaveText(
    "Nothing is waiting for you.",
  )
  await expect((await mount("session-harness-workspace--failed")).getByRole("alert")).toContainText("Could not read this")
})
