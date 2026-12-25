import { expect, test } from "bun:test"
import path from "node:path"

const packages = path.join(import.meta.dir, "../..")
const LITERAL = /(?<![\w)\]/<*])\/((?![*/ ])(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+)\/([dgimsuvy]*)(?=[\s,;.)\]:}]|$)/g
const LONG = 24_000
const inputs = {
  image: `data:image/png;base64,${Array.from({ length: LONG }, (_, i) => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"[(i * i * 31 + i * 7) % 64]).join("")}`,
  word: "a".repeat(LONG),
  prose: "the quick brown fox and a lazy dog ".repeat(LONG / 35),
}
/** Slow on these inputs, and only ever given a short text: a file name, a spoken summary, a tool's name, the first lines of an error. */
const SHORT = ["core/src/learn.ts", "core/src/orchestration/laptop/speech.ts", "codemode/src/codemode/tool-runtime.ts", "core/src/orchestration/recovery.ts"]

test("no pattern of the server takes seconds on a long text: one that did froze every session when a screenshot was read", async () => {
  const seen = new Set<string>()
  const slow: string[] = []
  for (const dir of ["core/src", "ai/src", "server/src", "util/src", "schema/src", "codemode/src", "plugin/src"])
    for await (const file of new Bun.Glob("**/*.ts").scan({ cwd: path.join(packages, dir), absolute: true })) {
      if (SHORT.includes(path.relative(packages, file))) continue
      for (const [literal, source, flags] of (await Bun.file(file).text()).matchAll(LITERAL)) {
        if (seen.has(literal)) continue
        seen.add(literal)
        const pattern = (() => {
          try {
            return new RegExp(source!, `${flags!.replace(/[gy]/g, "")}g`)
          } catch {
            return undefined
          }
        })()
        if (!pattern) continue
        for (const [name, text] of Object.entries(inputs)) {
          const began = performance.now()
          text.replace(pattern, "")
          const took = performance.now() - began
          if (took > 150) slow.push(`${path.relative(packages, file)} ${name} ${took.toFixed(0)} ms ${literal.slice(0, 160)}`)
        }
      }
    }
  expect(seen.size).toBeGreaterThan(1_000)
  expect(slow).toEqual([])
})
