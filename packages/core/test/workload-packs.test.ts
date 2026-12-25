import { expect, test } from "bun:test"
import { WorkloadPacks } from "@opencode/core/workload-packs"


test("2.5D: assess matches project workloads and checks required capabilities in the registry", () => {
  const listed: WorkloadPacks.Listed[] = [
    { name: "writer", description: "", skills: [], mcp: [], ready: true, version: "1.2.0", workloads: ["research"], requires: ["pandoc", "app:github", "typst"] },
    { name: "books", description: "", skills: [], mcp: [], ready: false, workloads: ["finance"], requires: [] },
  ]
  const [writer, books] = WorkloadPacks.assess(
    listed,
    [{ id: "research", evidence: ["paper.tex", "refs.bib", "more"] }],
    [
      { id: "pandoc", usable: true },
      { id: "app:github:native:native:github", usable: true },
      { id: "typst", usable: false, reason: "not installed" },
    ],
  )
  expect(writer).toEqual({
    name: "writer",
    version: "1.2.0",
    ready: true,
    detected: { workload: "research", reason: "paper.tex; refs.bib" },
    requires: [{ id: "pandoc", usable: true }, { id: "app:github", usable: true }, { id: "typst", usable: false, reason: "not installed" }],
  })
  expect(books!.detected).toBeUndefined()
})
