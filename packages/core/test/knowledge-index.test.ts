import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Fiber } from "effect"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { ArtifactFormat } from "@opencode/core/artifact/format"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { KnowledgeIndex } from "@opencode/core/knowledge/index"
import { KnowledgeDocumentTable } from "@opencode/core/knowledge/sql"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { workbook } from "./lib/ooxml"

const layerAt = (file: string) =>
  AppNodeBuilder.build(LayerNode.group([Database.node, KnowledgeIndex.node]), [
    Database.node.replace(Database.configured({ path: file })),
    Global.node.replace(tempGlobalLayer),
  ])
const it = testEffect(layerAt(":memory:"))

const write = (root: string, rel: string, content: string | Uint8Array) =>
  Effect.promise(async () => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true })
    await fs.writeFile(path.join(root, rel), content)
  })
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const enc = (text: string) => new TextEncoder().encode(text)
const documents = Effect.gen(function* () {
  const db = (yield* Database.Service).db
  return yield* db.select().from(KnowledgeDocumentTable).all()
})

const MARKDOWN = "# Guide\nIntro text.\n\n## Revenue\nRevenue grew OLDWORD this quarter.\n\n## Costs\nCosts fell.\n"
const CODE = "import x from 'y'\nexport function alpha() {\n  return 1\n}\n\nexport class Beta {\n  m() {}\n}\n"
const JSON_DOC = JSON.stringify({ service: { timeout: 30, retries: 2 }, owner: "platform team" })

describe("ArtifactFormat.chunks — structural pieces that reopen through load (3.3)", () => {
  it.live("markdown by heading path, code by symbol, JSON by pointer, sheets by range, csv by row run", () =>
    Effect.gen(function* () {
      const md = yield* ArtifactFormat.chunks(enc(MARKDOWN), "markdown")
      expect(md.map((c) => c.label)).toEqual(["Guide", "Guide > Revenue", "Guide > Costs"])
      const revenue = md[1]!
      const reopened = yield* ArtifactFormat.load(enc(MARKDOWN), "markdown", revenue.selector, { maxTokens: 4000 })
      expect(reopened.content).toBe("## Revenue\nRevenue grew OLDWORD this quarter.")

      const code = yield* ArtifactFormat.chunks(enc(CODE), "code")
      expect(code.map((c) => [c.label, c.symbols])).toEqual([
        ["(start)", []],
        ["alpha", ["alpha"]],
        ["Beta", ["Beta"]],
      ])

      const json = yield* ArtifactFormat.chunks(enc(JSON_DOC), "json")
      expect(json.map((c) => c.label)).toEqual(["/service", "/owner"])
      const field = yield* ArtifactFormat.load(enc(JSON_DOC), "json", json[0]!.selector, { maxTokens: 4000 })
      expect(JSON.parse(field.content)).toEqual({ "/service": { timeout: 30, retries: 2 } })

      const sheets = yield* ArtifactFormat.chunks(workbook(), "xlsx")
      expect(sheets.map((c) => c.selector)).toEqual([
        { sheet: "Assumptions", range: "A1:B2" },
        { sheet: "Projection", range: "A1:C3" },
      ])
      const range = yield* ArtifactFormat.load(workbook(), "xlsx", sheets[1]!.selector, { maxTokens: 4000 })
      expect(range.content).toContain("C3 = 212 (=SUM(B1:C1))")

      const csv = yield* ArtifactFormat.chunks(enc("region,revenue\nnorth,10\nsouth,20\n"), "csv")
      expect(csv).toEqual([{ label: "rows 1-2", selector: { rows: "1-2" }, text: "region,revenue\nnorth,10\nsouth,20", symbols: [] }])

      const image = yield* ArtifactFormat.chunks(new Uint8Array([0x89, 0x50]), "image").pipe(Effect.flip)
      expect(image._tag).toBe("ArtifactFormat.UnsupportedSliceError")
    }),
  )
})

describe("KnowledgeIndex — incremental FTS5 knowledge (3.3)", () => {
  it.live("incremental reindex: unchanged files are skipped; edits, renames and deletes invalidate retrieval", () =>
    Effect.gen(function* () {
      const knowledge = yield* KnowledgeIndex.Service
      const dir = (yield* tmpdirScoped()).path
      yield* write(dir, "docs/guide.md", MARKDOWN)
      yield* write(dir, "src/x.ts", CODE)
      yield* write(dir, "config.json", JSON_DOC)
      yield* write(dir, "model.xlsx", workbook())
      yield* write(dir, "notes.txt", "Meeting notes: the launch is gated on QUOKKA approval.\n")
      const source = yield* knowledge.authorize({ projectID: "p1", root: dir })

      const first = yield* knowledge.scan(source.id)
      expect(first).toMatchObject({ resumed: false, indexed: 5, unchanged: 0, renamed: 0, failed: 0, deleted: 0 })

      const revenue = yield* knowledge.search({ projectID: "p1", query: "revenue grew" })
      expect(revenue.hits[0]).toMatchObject({ path: "docs/guide.md", label: "Guide > Revenue", locator: { lines: "4-5" }, verified: false, stale: false })
      expect(revenue.notice).toContain("not a verified fact")
      const section = yield* knowledge.read({ projectID: "p1", handle: revenue.hits[0]!.handle, maxTokens: 4000 })
      expect(section.content).toBe("## Revenue\nRevenue grew OLDWORD this quarter.")

      const symbol = yield* knowledge.search({ projectID: "p1", symbol: "alpha" })
      expect(symbol.hits.map((h) => [h.path, h.label])).toEqual([["src/x.ts", "alpha"]])
      const phrase = yield* knowledge.search({ projectID: "p1", phrase: "platform team" })
      expect(phrase.hits.map((h) => h.locator)).toEqual([{ fields: ["/owner"] }])
      const field = yield* knowledge.read({ projectID: "p1", handle: phrase.hits[0]!.handle, maxTokens: 4000 })
      expect(JSON.parse(field.content)).toEqual({ "/owner": "platform team" })
      const sheet = yield* knowledge.search({ projectID: "p1", query: "Revenue", formats: ["xlsx"] })
      expect(sheet.hits[0]?.locator).toMatchObject({ sheet: "Projection" })
      // Another region of the same document on request: a different worksheet.
      const other = yield* knowledge.read({ projectID: "p1", handle: sheet.hits[0]!.handle, selector: { sheet: "Assumptions" }, maxTokens: 4000 })
      expect(other.content).toContain("[Assumptions]")

      // Nothing changed: nothing is reindexed.
      expect(yield* knowledge.scan(source.id)).toMatchObject({ indexed: 0, unchanged: 5, renamed: 0, deleted: 0 })

      // Edit: the old text stops matching and the revision moves.
      yield* write(dir, "docs/guide.md", MARKDOWN.replace("OLDWORD", "NEWWORD"))
      expect(yield* knowledge.scan(source.id)).toMatchObject({ indexed: 1, unchanged: 4 })
      expect((yield* knowledge.search({ projectID: "p1", query: "OLDWORD" })).hits).toEqual([])
      expect((yield* knowledge.search({ projectID: "p1", query: "NEWWORD" })).hits[0]).toMatchObject({ path: "docs/guide.md", revision: 2 })

      // Rename: same bytes at a new path keep the document identity.
      const before = (yield* documents).find((d) => d.path === "notes.txt")!
      yield* Effect.promise(() => fs.rename(path.join(dir, "notes.txt"), path.join(dir, "moved.txt")))
      expect(yield* knowledge.scan(source.id)).toMatchObject({ indexed: 0, renamed: 1, deleted: 0 })
      const after = (yield* documents).find((d) => d.id === before.id)!
      expect(after).toMatchObject({ path: "moved.txt", previous_path: "notes.txt", revision: 1, status: "indexed" })
      expect((yield* knowledge.search({ projectID: "p1", query: "QUOKKA" })).hits.map((h) => h.path)).toEqual(["moved.txt"])

      // Delete: gone from retrieval once the scan that missed it completes.
      yield* Effect.promise(() => fs.rm(path.join(dir, "config.json")))
      expect(yield* knowledge.scan(source.id)).toMatchObject({ deleted: 1 })
      expect((yield* knowledge.search({ projectID: "p1", phrase: "platform team" })).hits).toEqual([])

      // An edit no scan has seen yet is caught at retrieval: the stale document is reindexed before it is returned.
      yield* write(dir, "src/x.ts", CODE.replace("alpha", "gamma"))
      expect((yield* knowledge.search({ projectID: "p1", symbol: "alpha" })).hits).toEqual([])
      expect((yield* knowledge.search({ projectID: "p1", symbol: "gamma" })).hits.map((h) => h.path)).toEqual(["src/x.ts"])
      // A file removed without a scan never comes back from search or read.
      yield* Effect.promise(() => fs.rm(path.join(dir, "moved.txt")))
      expect((yield* knowledge.search({ projectID: "p1", query: "QUOKKA" })).hits).toEqual([])
      const status = yield* knowledge.status("p1")
      expect(status.documents).toMatchObject({ indexed: 3, deleted: 2 })
    }),
  )

  it.live("a new file at a renamed document's old path gets its own document; the renamed one stays searchable", () =>
    Effect.gen(function* () {
      const knowledge = yield* KnowledgeIndex.Service
      const dir = (yield* tmpdirScoped()).path
      yield* write(dir, "b.md", "# B\nbananaword\n")
      const source = yield* knowledge.authorize({ projectID: "p1", root: dir })
      yield* knowledge.scan(source.id)
      yield* Effect.promise(() => fs.rename(path.join(dir, "b.md"), path.join(dir, "a.md")))
      expect(yield* knowledge.scan(source.id)).toMatchObject({ renamed: 1 })
      yield* write(dir, "b.md", "# B again\ncherryword\n")
      expect(yield* knowledge.scan(source.id)).toMatchObject({ indexed: 1, unchanged: 1 })
      const docs = yield* documents
      expect(docs.map((d) => [d.path, d.status]).toSorted()).toEqual([["a.md", "indexed"], ["b.md", "indexed"]])
      expect(new Set(docs.map((d) => d.id)).size).toBe(2)
      expect((yield* knowledge.search({ projectID: "p1", query: "bananaword" })).hits.map((h) => h.path)).toEqual(["a.md"])
      expect((yield* knowledge.search({ projectID: "p1", query: "cherryword" })).hits.map((h) => h.path)).toEqual(["b.md"])
    }),
  )

  it.live("query syntax FTS5 rejects falls back to the quoted terms instead of failing", () =>
    Effect.gen(function* () {
      const knowledge = yield* KnowledgeIndex.Service
      const dir = (yield* tmpdirScoped()).path
      yield* write(dir, "near.md", "# Near\nthe foo stands NEAR the bar\n")
      const source = yield* knowledge.authorize({ projectID: "p1", root: dir })
      yield* knowledge.scan(source.id)
      const quoted = yield* knowledge.search({ projectID: "p1", query: 'foo"' })
      expect(quoted.hits.map((h) => h.path)).toEqual(["near.md"])
      expect(quoted.refinements.length).toBeGreaterThan(1)
      expect((yield* knowledge.search({ projectID: "p1", query: "NEAR(" })).hits.map((h) => h.path)).toEqual(["near.md"])
    }),
  )

  it.live("a paused source is skipped by the background runner and a running scan stops at its checkpoint", () =>
    Effect.gen(function* () {
      const knowledge = yield* KnowledgeIndex.Service
      const paused = (yield* tmpdirScoped()).path
      const other = (yield* tmpdirScoped()).path
      yield* Effect.forEach(Array.from({ length: 200 }, (_, i) => i), (i) => write(paused, `p${String(i).padStart(3, "0")}.md`, `# P${i}\npaused ${i}\n`))
      yield* write(other, "o.md", "# O\nother\n")
      const a = yield* knowledge.authorize({ projectID: "p1", root: paused })
      const b = yield* knowledge.authorize({ projectID: "p1", root: other })
      // Queued first, then paused (the flag went off): the runner takes B and never scans A.
      yield* knowledge.schedule(a.id)
      yield* knowledge.pause(a.id)
      yield* knowledge.schedule(b.id)
      const runner = yield* knowledge.run.pipe(Effect.forkChild({ startImmediately: true }))
      const state = (id: string) => knowledge.sources("p1").pipe(Effect.map((all) => all.find((s) => s.id === id)!))
      const deadline = Date.now() + 20_000
      while (((yield* state(b.id)).generation === 0 || (yield* state(b.id)).scanning) && Date.now() < deadline) yield* Effect.sleep("2 millis")
      yield* Fiber.interrupt(runner)
      expect(yield* state(b.id)).toMatchObject({ generation: 1, scanning: false })
      expect((yield* state(a.id)).generation).toBe(0)

      // Paused while running: the scan returns after its current file and keeps its checkpoint; scheduling resumes it.
      // (The runner is stopped, so scheduling here only lifts the pause.)
      yield* knowledge.schedule(a.id)
      const fiber = yield* knowledge.scan(a.id).pipe(Effect.forkChild({ startImmediately: true }))
      const until = Date.now() + 20_000
      while (!(yield* state(a.id)).cursor && Date.now() < until) yield* Effect.sleep("1 millis")
      yield* knowledge.pause(a.id)
      const report = yield* Fiber.join(fiber)
      expect(report.paused).toBe(true)
      expect(yield* state(a.id)).toMatchObject({ scanning: true, generation: 1 })
      yield* knowledge.schedule(a.id)
      expect(yield* knowledge.scan(a.id)).toMatchObject({ resumed: true })
      expect(yield* state(a.id)).toMatchObject({ scanning: false })
      expect((yield* knowledge.search({ projectID: "p1", query: "paused" })).hits.length).toBe(200)
    }),
  )

  it.live("adaptive refinement and progressive pages without a fixed result count", () =>
    Effect.gen(function* () {
      const knowledge = yield* KnowledgeIndex.Service
      const dir = (yield* tmpdirScoped()).path
      yield* Effect.forEach(Array.from({ length: 30 }, (_, i) => i), (i) => write(dir, `n${String(i).padStart(2, "0")}.md`, `# Note ${i}\nwidget calibration step ${i}\n`))
      const source = yield* knowledge.authorize({ projectID: "p1", root: dir })
      yield* knowledge.scan(source.id)

      // No chunk has both words, so the search widens to either word and says so.
      const widened = yield* knowledge.search({ projectID: "p1", query: "widget zeppelin" })
      expect(widened.refinements).toEqual(['"widget" "zeppelin"', '("widget" OR "zeppelin")'])
      expect(widened.hits.length).toBe(30)
      const prefix = yield* knowledge.search({ projectID: "p1", query: "widg" })
      expect(prefix.refinements.at(-1)).toBe('("widg"*)')
      expect(prefix.hits.length).toBe(30)

      // A small budget pages; following the cursor yields every hit exactly once.
      const seen: string[] = []
      let cursor: string | undefined
      do {
        const page: KnowledgeIndex.SearchInput = { projectID: "p1", query: "widget", maxTokens: 120, ...(cursor ? { cursor } : {}) }
        const result = yield* knowledge.search(page)
        seen.push(...result.hits.map((h) => h.handle))
        cursor = result.nextCursor
      } while (cursor)
      expect(seen.length).toBe(30)
      expect(new Set(seen).size).toBe(30)
    }),
  )

  it.live("scope: another project, a revoked source and a workspace filter never leak content", () =>
    Effect.gen(function* () {
      const knowledge = yield* KnowledgeIndex.Service
      const a = (yield* tmpdirScoped()).path
      const b = (yield* tmpdirScoped()).path
      yield* write(a, "secret.md", "# Plan\nAlpha project codename HERON.\n")
      yield* write(b, "other.md", "# Plan\nBeta project codename IBIS.\n")
      const sa = yield* knowledge.authorize({ projectID: "pa", root: a })
      const sb = yield* knowledge.authorize({ projectID: "pb", root: b })
      yield* knowledge.scan(sa.id)
      yield* knowledge.scan(sb.id)

      expect((yield* knowledge.search({ projectID: "pb", query: "HERON" })).hits).toEqual([])
      const own = yield* knowledge.search({ projectID: "pa", query: "HERON" })
      expect(own.hits).toHaveLength(1)
      // A handle from project A cannot be read from project B.
      const denied = yield* knowledge.read({ projectID: "pb", handle: own.hits[0]!.handle, maxTokens: 4000 }).pipe(Effect.flip)
      expect(denied._tag).toBe("KnowledgeIndex.NotFoundError")
      // Workspace scope keeps only the named roots.
      expect((yield* knowledge.search({ projectID: "pa", query: "HERON", roots: [b] })).hits).toEqual([])

      yield* knowledge.revoke(sa.id)
      expect((yield* knowledge.search({ projectID: "pa", query: "HERON" })).hits).toEqual([])
      expect((yield* knowledge.read({ projectID: "pa", handle: own.hits[0]!.handle, maxTokens: 4000 }).pipe(Effect.flip))._tag).toBe("KnowledgeIndex.NotFoundError")
      expect(yield* knowledge.scan(sa.id).pipe(Effect.flip)).toBeInstanceOf(KnowledgeIndex.NotFoundError)
    }),
  )

  it.live("forgotten content is excluded everywhere and never reindexed", () =>
    Effect.gen(function* () {
      const knowledge = yield* KnowledgeIndex.Service
      const dir = (yield* tmpdirScoped()).path
      yield* write(dir, "private.md", "# Diary\nThe PELICAN account number.\n")
      yield* write(dir, "copy.md", "# Diary\nThe PELICAN account number.\n")
      yield* write(dir, "keep.md", "# Public\nPELICAN sightings are common.\n")
      const source = yield* knowledge.authorize({ projectID: "p1", root: dir })
      yield* knowledge.scan(source.id)
      const both = yield* knowledge.search({ projectID: "p1", query: "account number" })
      // Identical pieces collapse into one hit naming the other file.
      expect(both.hits).toHaveLength(1)
      expect([both.hits[0]!.path, ...both.hits[0]!.alsoIn].toSorted()).toEqual(["copy.md", "private.md"])

      expect(yield* knowledge.forget({ projectID: "p1", path: "private.md", reason: "person asked" })).toBe(2)
      expect((yield* knowledge.search({ projectID: "p1", query: "account" })).hits).toEqual([])
      expect((yield* knowledge.search({ projectID: "p1", query: "PELICAN" })).hits.map((h) => h.path)).toEqual(["keep.md"])
      // A rescan, an edit-free touch and a fresh copy of the same bytes stay forgotten.
      yield* write(dir, "third.md", "# Diary\nThe PELICAN account number.\n")
      yield* knowledge.scan(source.id)
      expect((yield* knowledge.search({ projectID: "p1", query: "account" })).hits).toEqual([])
      expect((yield* documents).filter((d) => d.status === "forgotten").map((d) => d.path).toSorted()).toEqual(["copy.md", "private.md", "third.md"])
    }),
  )

  it.live("partial failures are reported with their reason and nothing is extracted in their place", () =>
    Effect.gen(function* () {
      const knowledge = yield* KnowledgeIndex.Service
      const dir = (yield* tmpdirScoped()).path
      yield* write(dir, "good.md", "# Good\nReadable OSPREY content.\n")
      yield* write(dir, "bad.json", "{ not json")
      yield* write(dir, "photo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))
      yield* write(dir, "blob.txt", new Uint8Array([0x41, 0, 0x42]))
      yield* write(dir, "huge.md", `# Huge\n${"x".repeat(4096)}\n`)
      yield* Effect.promise(() => fs.symlink(os.tmpdir(), path.join(dir, "link.md")))
      const locked = process.getuid?.() !== 0 && process.platform !== "win32"
      if (locked) {
        yield* write(dir, "locked.md", "# Locked\nhidden\n")
        yield* Effect.promise(() => fs.chmod(path.join(dir, "locked.md"), 0o000))
      }
      const source = yield* knowledge.authorize({ projectID: "p1", root: dir })
      const report = yield* knowledge.scan(source.id, { largeBytes: 2048 })
      expect(report.indexed).toBe(1)

      const status = yield* knowledge.status("p1")
      const kinds = Object.fromEntries(status.failures.map((f) => [f.path, f.kind]))
      expect(kinds).toMatchObject({ "bad.json": "malformed", "photo.png": "unsupported", "blob.txt": "unsupported", "huge.md": "too_large", "link.md": "symlink" })
      if (locked) expect(kinds["locked.md"]).toBe("permission")
      expect(status.failures.find((f) => f.path === "link.md")?.status).toBe("skipped")
      expect(status.chunks).toBe(1)
      expect((yield* knowledge.search({ projectID: "p1", query: "OSPREY" })).hits.map((h) => h.path)).toEqual(["good.md"])
      if (locked) yield* Effect.promise(() => fs.chmod(path.join(dir, "locked.md"), 0o600))
    }),
  )

  it.live("harness records: lessons, failures and decisions are indexed, removed, labelled and flagged; verified artifacts marked", () =>
    Effect.gen(function* () {
      const knowledge = yield* KnowledgeIndex.Service
      const dir = (yield* tmpdirScoped()).path
      yield* write(dir, "a/settings.json", JSON.stringify({ timeout: 30 }))
      yield* write(dir, "b/settings.json", JSON.stringify({ timeout: 90 }))
      const source = yield* knowledge.authorize({ projectID: "p1", root: dir })
      yield* knowledge.scan(source.id)
      yield* knowledge.syncRecords("p1", [
        { key: "lesson/l1", provenance: "lesson", title: "Lesson", text: "Run the migration before the FALCON tests.", at: 1 },
        { key: "decision/d1", provenance: "decision", title: "Storage", text: "Use SQLite for FALCON storage.", at: 2 },
      ])
      const records = yield* knowledge.search({ projectID: "p1", query: "FALCON", provenance: ["decision"] })
      expect(records.hits.map((h) => [h.path, h.provenance])).toEqual([["records/decision/d1", "decision"]])
      const lesson = yield* knowledge.search({ projectID: "p1", query: "migration" })
      expect((yield* knowledge.read({ projectID: "p1", handle: lesson.hits[0]!.handle, maxTokens: 4000 })).content).toBe(
        "Run the migration before the FALCON tests.",
      )
      yield* knowledge.syncRecords("p1", [{ key: "decision/d1", provenance: "decision", title: "Storage", text: "Use SQLite for FALCON storage.", at: 2 }])
      expect((yield* knowledge.search({ projectID: "p1", query: "migration" })).hits).toEqual([])

      const timeout = yield* knowledge.search({ projectID: "p1", query: "timeout" })
      expect(timeout.contradictions).toEqual([{ label: "/timeout", handles: timeout.hits.map((h) => h.handle) }])

      const bytes = yield* Effect.promise(() => fs.readFile(path.join(dir, "a/settings.json")))
      const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex")
      yield* knowledge.markArtifacts("p1", [{ id: "art_1", absolute: path.join(dir, "a/settings.json"), sha256 }])
      const marked = yield* knowledge.search({ projectID: "p1", query: "timeout", provenance: ["artifact"] })
      expect(marked.hits.map((h) => [h.path, h.verified, h.artifactID])).toEqual([["a/settings.json", true, "art_1"]])
      yield* knowledge.markArtifacts("p1", [])
      expect((yield* knowledge.search({ projectID: "p1", query: "timeout", provenance: ["artifact"] })).hits).toEqual([])
    }),
  )
})

describe("KnowledgeIndex — crash-safe checkpoints (3.3)", () => {
  const FILES = 200
  const name = (i: number) => `f${String(i).padStart(3, "0")}.md`

  // Each "process" builds its own database connection over one file, so this test provides its layers itself.
  test(
    "an interrupted scan resumes from its checkpoint after a restart and sweeps deletions only once it completes",
    () =>
      run(Effect.scoped(Effect.gen(function* () {
        const dir = (yield* tmpdirScoped()).path
        const db = path.join((yield* tmpdirScoped()).path, "knowledge.db")
        yield* Effect.forEach(Array.from({ length: FILES }, (_, i) => i), (i) => write(dir, name(i), `# F${i}\nfirst version ${i}\n`))
        yield* write(dir, "old.md", "# Old\nobsolete CORMORANT note\n")

        // Process one: a full scan, then edits and a delete, then a scan killed part way.
        const interrupted = yield* Effect.gen(function* () {
          const knowledge = yield* KnowledgeIndex.Service
          const source = yield* knowledge.authorize({ projectID: "p1", root: dir })
          yield* knowledge.scan(source.id)
          yield* Effect.forEach(Array.from({ length: FILES }, (_, i) => i), (i) => write(dir, name(i), `# F${i}\nsecond version ${i}\n`))
          yield* Effect.promise(() => fs.rm(path.join(dir, "old.md")))
          const fiber = yield* knowledge.scan(source.id).pipe(Effect.forkChild({ startImmediately: true }))
          while (!(yield* knowledge.sources("p1"))[0]!.cursor) yield* Effect.sleep("1 millis")
          yield* Fiber.interrupt(fiber)
          const state = (yield* knowledge.sources("p1"))[0]!
          const docs = yield* documents
          return { source, state, docs }
        }).pipe(Effect.provide(layerAt(db)))

        expect(interrupted.state).toMatchObject({ scanning: true, generation: 2 })
        const done = interrupted.docs.filter((d) => d.revision === 2)
        expect(done.length).toBeGreaterThan(0)
        expect(done.length).toBeLessThan(FILES)
        // Not swept yet: an interrupted scan has not seen everything, so it deletes nothing.
        expect(interrupted.docs.find((d) => d.path === "old.md")?.status).toBe("indexed")
        expect(done.every((d) => d.path <= interrupted.state.cursor!)).toBe(true)
        yield* Effect.sleep("5 millis")

        // Process two: the location (flag still on) schedules its source again; the scan resumes the same generation from the cursor.
        yield* Effect.gen(function* () {
          const knowledge = yield* KnowledgeIndex.Service
          yield* knowledge.schedule(interrupted.source.id)
          const runner = yield* knowledge.run.pipe(Effect.forkChild({ startImmediately: true }))
          while ((yield* knowledge.sources("p1"))[0]!.scanning) yield* Effect.sleep("5 millis")
          yield* Fiber.interrupt(runner)
          const state = (yield* knowledge.sources("p1"))[0]!
          expect(state).toMatchObject({ scanning: false, generation: 2 })
          expect(state.cursor).toBeUndefined()
          const docs = yield* documents
          expect(docs.filter((d) => d.path !== "old.md").every((d) => d.revision === 2 && d.status === "indexed")).toBe(true)
          // Documents committed before the crash were not indexed again.
          for (const before of done) expect(docs.find((d) => d.id === before.id)?.time_indexed).toBe(before.time_indexed)
          expect(docs.find((d) => d.path === "old.md")?.status).toBe("deleted")
          expect((yield* knowledge.search({ projectID: "p1", query: "CORMORANT" })).hits).toEqual([])
          expect((yield* knowledge.search({ projectID: "p1", query: "first" })).hits).toEqual([])
          expect((yield* knowledge.search({ projectID: "p1", query: "second" })).hits.length).toBe(FILES)
        }).pipe(Effect.provide(layerAt(db)))
      }))),
    60_000,
  )

  test(
    "a scan the server's stop cut off continues at the next start without its folder being opened; a paused one waits",
    () =>
      run(Effect.scoped(Effect.gen(function* () {
        const cut = (yield* tmpdirScoped()).path
        const held = (yield* tmpdirScoped()).path
        const db = path.join((yield* tmpdirScoped()).path, "knowledge.db")
        yield* Effect.forEach([cut, held], (dir) =>
          Effect.forEach(Array.from({ length: FILES }, (_, i) => i), (i) => write(dir, name(i), `# F${i}\nversion ${i}\n`)),
        )
        const begin = (id: string) =>
          Effect.gen(function* () {
            const knowledge = yield* KnowledgeIndex.Service
            yield* knowledge.schedule(id)
            while (!(yield* knowledge.sources("p1")).find((s) => s.id === id)!.cursor) yield* Effect.sleep("1 millis")
          })

        const ids = yield* Effect.gen(function* () {
          const knowledge = yield* KnowledgeIndex.Service
          const a = yield* knowledge.authorize({ projectID: "p1", root: cut })
          const b = yield* knowledge.authorize({ projectID: "p1", root: held })
          const runner = yield* knowledge.run.pipe(Effect.forkChild({ startImmediately: true }))
          yield* begin(b.id)
          yield* knowledge.pause(b.id)
          yield* begin(a.id)
          yield* Fiber.interrupt(runner)
          expect((yield* knowledge.sources("p1")).map((s) => s.scanning)).toEqual([true, true])
          return { cut: a.id, held: b.id }
        }).pipe(Effect.provide(layerAt(db)))

        yield* Effect.gen(function* () {
          const knowledge = yield* KnowledgeIndex.Service
          const state = (id: string) => knowledge.sources("p1").pipe(Effect.map((all) => all.find((s) => s.id === id)!))
          const runner = yield* knowledge.run.pipe(Effect.forkChild({ startImmediately: true }))
          const deadline = Date.now() + 10_000
          while ((yield* state(ids.cut)).scanning && Date.now() < deadline) yield* Effect.sleep("5 millis")
          yield* Fiber.interrupt(runner)
          expect(yield* state(ids.cut)).toMatchObject({ scanning: false, generation: 1 })
          expect(yield* state(ids.held)).toMatchObject({ scanning: true, generation: 1 })
        }).pipe(Effect.provide(layerAt(db)))
      }))),
    60_000,
  )
})
