export * as OrchestrationCitation from "./citation.js"

import fs from "fs/promises"
import path from "path"
import { Effect } from "effect"
import type { Orchestration } from "@opencode/schema/orchestration"

const CITE = /(?<![\w/.-])((?:[\w@.-]+\/)*[\w@.-]+\.[A-Za-z][A-Za-z0-9]*):(\d+)(?:-(\d+))?/g

/** The `path:line` citations in a finding (`CH-21`). */
export const cites = (finding: string) =>
  [...finding.matchAll(CITE)].map((match) => ({ file: match[1]!, line: Number(match[3] ?? match[2]) }))

/**
 * A finding whose cited file or line does not exist is not evidence, so it stops failing the node: it stays in the list,
 * marked, for the worker and the record. A finding with no citation cannot be checked and still fails it.
 */
export const apply = (verdict: Orchestration.Verdict, directory: string) =>
  verdict.pass || verdict.findings.length === 0
    ? Effect.succeed(verdict)
    : Effect.gen(function* () {
        const checked = yield* Effect.forEach(verdict.findings, (finding) =>
          Effect.promise(async () => {
            const found = cites(finding)
            const lengths = await Promise.all(
              found.map(async (cite) => {
                const resolved = path.resolve(directory, cite.file)
                // A citation outside the repository is not one this node can have produced.
                if (path.relative(directory, resolved).startsWith("..")) return undefined
                const text = await fs.readFile(resolved, "utf8").catch(() => undefined)
                return text === undefined ? undefined : text.split("\n").length
              }),
            )
            const broken = found.find((cite, index) => lengths[index] === undefined || cite.line > lengths[index]!)
            return { finding, broken }
          }),
        )
        const blocking = checked.filter((item) => !item.broken).map((item) => item.finding)
        const advisory = checked.flatMap((item) =>
          item.broken ? [`(advisory: ${item.broken.file}:${item.broken.line} does not exist) ${item.finding}`] : [],
        )
        return { ...verdict, pass: blocking.length === 0, findings: [...blocking, ...advisory] }
      })
