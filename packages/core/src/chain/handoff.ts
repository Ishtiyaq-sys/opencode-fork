export * as ChainHandoff from "./handoff.js"

import fs from "fs/promises"
import path from "path"
import { and, asc, eq, inArray } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"
import type { HarnessIdentity } from "@opencode/schema/harness-identity"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Global } from "@opencode/util/global"
import { BudgetLedger } from "../budget/ledger.js"
import { ChangeRecord } from "../change/record.js"
import { Database } from "../database/database.js"
import { DerivedChecks } from "../derived-checks.js"
import { IdentityStamp } from "../identity-stamp.js"
import { KV } from "../kv.js"
import { OrchestrationNodeTable, OrchestrationRunTable } from "../orchestration/sql.js"
import { SessionBlock } from "../session/block.js"
import { SessionClause } from "../session/clause.js"
import type { SessionSchema } from "../session/schema.js"
import { SessionTable } from "../session/sql.js"
import { SkillLoadTable } from "../skill-pool/sql.js"
import { ChainFolder } from "./folder.js"
import { MAX_PARTS_BEFORE_ASKING } from "./next.js"

export { MAX_PARTS_BEFORE_ASKING } from "./next.js"

/**
 * What the next part needs, taken from stored records and never from a model's summary (`L3`). Every list is capped, so a
 * handoff stays small however long the chain ran.
 */
export interface Facts {
  readonly chain: HarnessIdentity.ChainID
  readonly part: number
  readonly sessionID: SessionSchema.ID
  readonly title: string | null
  readonly clauses: ReadonlyArray<{ readonly id: string; readonly text: string; readonly status: string }>
  readonly plan: ReadonlyArray<{ readonly status: string; readonly content: string }>
  /** Questions and approvals still waiting for the person. */
  readonly waiting: ReadonlyArray<string>
  readonly changed: ReadonlyArray<string>
  /** The skill versions this session loaded, by hash, so the next part loads the same ones (`X11`). */
  readonly skills: ReadonlyArray<{ readonly name: string; readonly hash: string }>
  /** Orchestration runs this session called; one still open must be handled before the part ends (`X13`). */
  readonly runs: ReadonlyArray<{ readonly id: string; readonly mission: string; readonly outcome: string | null }>
  /** Whether a node of those runs read untrusted content (`X10`); the next part starts as tainted as this one ended. */
  readonly tainted: boolean
  readonly spent: BudgetLedger.Totals | undefined
  readonly needsApproval: boolean
  /** The project's own check commands the next part runs before anything else (`L6`), so it starts from what is true. */
  readonly verify: ReadonlyArray<string>
}

export interface Interface {
  readonly facts: (sessionID: SessionSchema.ID) => Effect.Effect<Facts | undefined>
  /** Writes `part-N.json` and `handoff.md` into the chain folder, and returns where. */
  readonly write: (facts: Facts) => Effect.Effect<{ readonly json: string; readonly markdown: string }>
  readonly read: (chain: HarnessIdentity.ChainID, part: number) => Effect.Effect<Facts | undefined>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ChainHandoff") {}

const LIMIT = { clauses: 40, plan: 40, changed: 100, skills: 40, runs: 10, verify: 5 } as const

export const render = (facts: Facts) =>
  [
    `# Handoff: part ${facts.part} of chain ${facts.chain}`,
    "",
    facts.title ? `Session: ${facts.title}` : undefined,
    facts.needsApproval ? `This chain has reached ${MAX_PARTS_BEFORE_ASKING} parts: ask the person before going on.` : undefined,
    facts.tainted ? "Untrusted content was read: keep the injection firewall on." : undefined,
    facts.verify.length === 0 ? undefined : ["", "## Verify first", "Run these before changing anything and say what they show:", ...facts.verify.map((command) => `- \`${command}\``)].join("\n"),
    facts.clauses.length === 0 ? undefined : ["", "## Request", ...facts.clauses.map((clause) => `- [${clause.status}] ${clause.id}: ${clause.text}`)].join("\n"),
    facts.plan.length === 0 ? undefined : ["", "## Plan", ...facts.plan.map((step) => `- [${step.status}] ${step.content}`)].join("\n"),
    facts.waiting.length === 0 ? undefined : ["", "## Waiting for the person", ...facts.waiting.map((item) => `- ${item}`)].join("\n"),
    facts.runs.length === 0 ? undefined : ["", "## Runs", ...facts.runs.map((run) => `- ${run.id} (${run.outcome ?? "still open"}): ${run.mission}`)].join("\n"),
    facts.changed.length === 0 ? undefined : ["", "## Files changed", ...facts.changed.map((file) => `- ${file}`)].join("\n"),
    facts.skills.length === 0 ? undefined : ["", "## Skills loaded (reload these versions)", ...facts.skills.map((skill) => `- ${skill.name}@${skill.hash.slice(0, 12)}`)].join("\n"),
    "",
  ]
    .filter((line) => line !== undefined)
    .join("\n")

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    const data = (yield* Global.Service).data
    const stamp = yield* IdentityStamp.Service
    const ledger = yield* BudgetLedger.Service
    const clauses = yield* SessionClause.Service
    const blocks = yield* SessionBlock.Service
    const kv = yield* KV.Service
    const changes = yield* ChangeRecord.Service

    const facts: Interface["facts"] = (sessionID) =>
      Effect.gen(function* () {
        const row = (yield* db.select().from(SessionTable).where(eq(SessionTable.id, sessionID)).pipe(Effect.orDie))[0]
        if (!row) return undefined
        const chain = (yield* stamp.of(sessionID)).chain
        const plan = ((yield* kv.get(`plan:${sessionID}`)) as ReadonlyArray<{ status: string; content: string }> | undefined) ?? []
        const runs = yield* db
          .select({ id: OrchestrationRunTable.id, mission: OrchestrationRunTable.mission, outcome: OrchestrationRunTable.outcome })
          .from(OrchestrationRunTable)
          .where(eq(OrchestrationRunTable.caller_session_id, sessionID))
          .orderBy(asc(OrchestrationRunTable.time_created))
          .pipe(Effect.orDie)
        const tainted =
          runs.length === 0
            ? false
            : (yield* db
                .select({ session: OrchestrationNodeTable.session_id })
                .from(OrchestrationNodeTable)
                .where(and(inArray(OrchestrationNodeTable.run_id, runs.map((run) => run.id)), eq(OrchestrationNodeTable.tainted, true)))
                .limit(1)
                .pipe(Effect.orDie)).length > 0
        const skills = yield* db
          .selectDistinct({ name: SkillLoadTable.name, hash: SkillLoadTable.hash })
          .from(SkillLoadTable)
          .where(eq(SkillLoadTable.session_id, sessionID))
          .orderBy(SkillLoadTable.name, SkillLoadTable.hash)
          .pipe(Effect.orDie)
        const changed = (yield* changes.forSession(sessionID, 200)).flatMap((change) => change.paths)
        const open = yield* blocks.list({ sessionID, open: true })
        const spent = yield* ledger.totals("chain", chain)
        // Only plain check verbs run: a command a shell would reinterpret never reaches the next part's prompt.
        const verify = (yield* Effect.promise(() => DerivedChecks.derive(row.directory)))
          .map((check) => check.command)
          .filter(DerivedChecks.isCheck)
          .slice(0, LIMIT.verify)
        return {
          chain,
          part: row.chain_part,
          sessionID,
          title: row.title,
          clauses: (yield* clauses.list(sessionID)).slice(0, LIMIT.clauses),
          plan: plan.slice(0, LIMIT.plan),
          waiting: open.map((block) => block.summary),
          changed: [...new Set(changed)].toSorted().slice(0, LIMIT.changed),
          skills: skills.slice(0, LIMIT.skills),
          runs: runs.slice(-LIMIT.runs).map((run) => ({ id: run.id, mission: run.mission.slice(0, 200), outcome: run.outcome })),
          tainted,
          spent,
          needsApproval: row.chain_part >= MAX_PARTS_BEFORE_ASKING,
          verify,
        } satisfies Facts
      })

    return Service.of({
      facts,
      write: (value) =>
        Effect.promise(async () => {
          const folder = ChainFolder.dir(data, value.chain)
          await fs.mkdir(folder, { recursive: true })
          const json = path.join(folder, `part-${value.part}.json`)
          const markdown = path.join(folder, "handoff.md")
          // Write-then-rename: a kill mid-write leaves the previous complete file.
          for (const [file, text] of [[json, JSON.stringify(value, null, 2)], [markdown, render(value)]] as const) {
            await Bun.write(`${file}.tmp`, text)
            await fs.rename(`${file}.tmp`, file)
          }
          return { json, markdown }
        }),
      read: (chain, part) =>
        Effect.promise(async () => {
          const file = Bun.file(path.join(ChainFolder.dir(data, chain), `part-${part}.json`))
          return (await file.exists()) ? ((await file.json()) as Facts) : undefined
        }),
    })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [Database.node, Global.node, IdentityStamp.node, BudgetLedger.node, KV.node, SessionClause.node, SessionBlock.node, ChangeRecord.node],
})
