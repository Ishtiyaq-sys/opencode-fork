import { expect, test } from "bun:test"
import { linkedFile, openTarget } from "../src/util/open-file"

test("a link names a file beside the text it stands in, and a web address is not a file", () => {
  expect(linkedFile("docs/a%20b.md#part", "/home/me/shop")).toBe("/home/me/shop/docs/a b.md")
  expect(linkedFile("src/cart.ts:12:3", "/home/me/shop")).toBe("/home/me/shop/src/cart.ts")
  expect(linkedFile("file:///tmp/x.pdf", "/home/me")).toBe("/tmp/x.pdf")
  expect([linkedFile("https://example.com/a.md", "/x"), linkedFile("mailto:a@example.com", "/x"), linkedFile("javascript:alert(1)", "/x")]).toEqual([undefined, undefined, undefined])
})

test("a click never starts a program: something that would run shows its folder", () => {
  expect(openTarget("/home/me/tool.desktop")).toBe("/home/me")
  expect(openTarget("/home/me/Setup.EXE")).toBe("/home/me")
  expect(openTarget("/home/me/report.pdf")).toBe("/home/me/report.pdf")
})
