import { expect, test } from "bun:test"
import { permissionPresentation } from "../../src/util/permission"

test("preserves permission roots and self-contained metadata", () => {
  expect(permissionPresentation({ action: "external_directory", resources: ["/*"] }).title).toBe(
    "Access external directory /",
  )
  expect(permissionPresentation({ action: "external_directory", resources: ["C:/*"] }).title).toBe(
    "Access external directory C:/",
  )
  expect(
    permissionPresentation({ action: "webfetch", resources: [], metadata: { url: "https://example.com" } }),
  ).toMatchObject({
    title: "WebFetch https://example.com",
    lines: ["URL: https://example.com"],
  })
  expect(permissionPresentation({ action: "websearch", resources: [], metadata: { query: "releases" } })).toMatchObject(
    {
      title: 'Web Search "releases"',
      lines: ["Query: releases"],
    },
  )
  expect(
    permissionPresentation({
      action: "artifact_publish",
      resources: ["console:opencode.ai:org_1:private"],
      metadata: {
        title: "Report",
        provider: "console",
        destination: "console:opencode.ai:org_1",
        visibility: "private",
      },
    }),
  ).toMatchObject({ title: 'Publish "Report" to console:opencode.ai:org_1 (private)', lines: [] })
})

test("an edit approval that covers two files names both", () => {
  const card = permissionPresentation({ action: "edit", resources: ["a.txt", "b.txt"] })
  expect(card.title).toBe("Edit 2 files")
  expect(card.lines).toEqual(["- a.txt", "- b.txt"])
  expect(permissionPresentation({ action: "edit", resources: ["a.txt"] }).title).toBe("Edit a.txt")
})

test("a grouped preview lists every section and the payload hash, and offers no saved rule", () => {
  const hash = "abcdef0123456789abcdef"
  const card = permissionPresentation({
    action: "preview",
    resources: [hash],
    metadata: {
      preview: {
        title: "Ship the fix",
        hash,
        sections: [
          { heading: "Files", lines: ["a.ts", "b.ts"] },
          { heading: "Commit message", lines: ["fix(core): handle the empty case"] },
        ],
      },
    },
  })
  expect(card.title).toBe("Ship the fix")
  expect(card.lines).toEqual([
    "Files:",
    "  a.ts",
    "  b.ts",
    "Commit message:",
    "  fix(core): handle the empty case",
    "Payload hash: abcdef012345",
  ])
  expect(permissionPresentation({ action: "preview", resources: [], metadata: {} }).title).toBe("Preview")
})

test("a review card names what is reviewed, shows the text, and says when it was shortened", () => {
  const card = permissionPresentation({
    action: "review",
    resources: ["abc"],
    metadata: { review: { kind: "email", title: "Q3 update", content: "Hi team", truncated: true, hash: "0123456789abcdef" } },
  })
  expect(card.title).toBe("Review email: Q3 update")
  expect(card.lines).toEqual(["Hi team", "(shortened: the whole text is covered by the hash below)", "Hash: 0123456789ab"])
  // A request with no card still shows something instead of failing.
  expect(permissionPresentation({ action: "review", resources: [] }).title).toBe("Review work: untitled")
})
