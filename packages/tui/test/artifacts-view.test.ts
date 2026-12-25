import { expect, test } from "bun:test"
import { byFolder, page, size } from "../src/feature-plugins/system/artifacts-view"

const file = (path: string, over: object = {}) => ({ path, kind: "document", version: 1, nodeID: "build", sizeBytes: 2048, statusDetail: "generated", canonical: true, timeUpdated: 1, ...over }) as never

test("files are listed by folder", () => {
  expect(byFolder([{ path: "reports/a.md" }, { path: "b.md" }, { path: "reports/c.md" }]).map((group) => [group.folder, group.files.length])).toEqual([["reports", 2], ["Project folder", 1]])
  expect([size(10), size(2048), size(5 * 1024 ** 2)]).toEqual(["10 B", "2 KB", "5.0 MB"])
})

test("the browser page links each file, loads nothing from elsewhere and cannot be broken by a file name", () => {
  const html = page({ title: "shop", directory: "/home/me/shop", items: [file('out/<script>alert(1)</script>".md'), file("out/a b.png", { statusDetail: "outdated", invalidationReason: "prices.csv <changed>" })], now: 1 })
  expect(html).toContain('href="file:///home/me/shop/out/a%20b.png"')
  expect(html).not.toContain("<script>alert")
  expect(html).toContain("prices.csv &lt;changed&gt;")
  expect(html).not.toMatch(/https?:/)
})
