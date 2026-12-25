export * as KeelService from "./keel-service.js"

import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Clock, Context, Effect, Layer, Option } from "effect"
import type { Orchestration } from "@opencode/schema/orchestration"
import path from "path"
import { and, asc, count, eq, gte, or, sql } from "drizzle-orm"
import { Database } from "../database/database.js"
import { Permission } from "../permission.js"
import { Skill } from "../skill.js"
import { SkillManifest } from "../skill-pool/manifest.js"
import { SkillPool } from "../skill-pool/pool.js"
import { SessionSchema } from "../session/schema.js"
import { SessionTable } from "../session/sql.js"
import { SkillLoadTable, SkillPerformanceTable } from "../skill-pool/sql.js"
import { OrchestrationExecutive } from "./executive.js"
import type { OrchestrationRouter } from "./router.js"
import { SkillIsolation } from "./skill-isolation.js"
import { OrchestrationSkills } from "./skills.js"
import { VerificationEvidenceTable } from "./sql.js"

/**
 * Keel everywhere (`2.0A`). One service decides, for every way work starts (a direct request, a subagent, an orchestration node,
 * a manual /evolve candidate), which installed skills the work needs and which contexts hold them: skills that go together share
 * one, skills that conflict or make separate deliverables each get their own, enforced by that context's `skill` permission
 * rules, never by prompt text alone.
 *
 * It only narrows authority. Its rules name the `skill` action and nothing else, a skill the parent denies is never allocated, and
 * write authority stays with the harness firewall (`harness/firewall.ts`), which no allocation, skill or mode can mint.
 */

export type Entry = "direct" | "subagent" | "orchestration" | "evolve"
/**
 * `none`: no skill fits, the work runs plain. `single`: one specialist, one skill. `composed`: one specialist whose skills go
 * together. `sequential`: specialists of which one builds on another's result. `isolated`: independent specialists.
 */
export type Topology = "none" | "single" | "composed" | "sequential" | "isolated"

export interface SkillRef {
  readonly id: string
  readonly name: string
  readonly description?: string
}

/** A discovered skill and the ones that go with it in the same context. */
export interface Choice extends SkillRef {
  readonly also?: ReadonlyArray<SkillRef>
}

export interface Specialist {
  readonly id: string
  readonly skill: SkillRef
  /** Compatible skills for ways of working inside the same part (testing, debugging), loaded when that work comes up. */
  readonly also: ReadonlyArray<SkillRef>
  /** Appended after the context's inherited rules: what every parent allows loads here, now or later in the work, and nothing they deny. */
  readonly permissions: Permission.Ruleset
  /** Skills of this allocation that must finish first; this context starts fresh and receives their results, never their text. */
  readonly after: ReadonlyArray<string>
}

export interface Allocation {
  readonly id: string
  readonly owner: string
  readonly entry: Entry
  readonly topology: Topology
  readonly specialists: ReadonlyArray<Specialist>
  /** Skills that fit but had no specialist context left (the caller's capacity); they need their own. */
  readonly deferred: ReadonlyArray<SkillRef>
  /** Named skills that are not installed, that the parent's rules deny, or whose own required skills are missing or circular. */
  readonly unavailable: ReadonlyArray<string>
  /** Deferred skills that build on a skill allocated here: they run next, once this part is finished. */
  readonly next: ReadonlyArray<string>
  readonly time: number
}

export interface AllocateInput {
  /** The session the work belongs to; a node or subagent names its caller. */
  readonly owner: string
  readonly entry: Entry
  readonly task: string
  /** Skills named on purpose (a pack, a lead), in precedence order. When given, nothing is discovered. */
  readonly skills?: ReadonlyArray<string>
  /** Those of `skills` one context may hold together; the ones that conflict with its main skill are deferred. */
  readonly compose?: ReadonlyArray<string>
  /** How many specialist contexts the caller will open. A direct request may open one per skill; a node or subagent is one. */
  readonly capacity?: number
  /** Skills whose part other contexts of the same work have already finished, so one that builds on them may start. */
  readonly finished?: ReadonlyArray<string>
  /** The rules the work is under (the delegating context's, the child agent's); a skill any of them denies is never allocated. */
  readonly parents?: ReadonlyArray<Permission.Ruleset>
  readonly nodeID?: string
  readonly router?: OrchestrationRouter.Router
}

export interface OutcomeInput {
  readonly skill: string
  /** Only for a skill the pool keeps no hash of (an MCP skill); otherwise the version is what the session loaded. */
  readonly version?: string
  readonly mode: "single" | "composed" | "isolated"
  readonly entry: Entry
  readonly domain?: string
  readonly workload?: string
  readonly model?: string
  /** Stored evidence behind the verdict. Without it, or when it does not match, the outcome is only a claim. */
  readonly evidenceID?: string
  readonly failureClass?: string
  readonly runID?: string
  readonly sessionID?: string
  readonly passed: boolean
  readonly retries: number
  readonly costUSD?: number
  readonly latencyMs: number
}

/** Which verified outcomes to count. `versions` keeps, for a skill it names, only that version's. */
export interface HistoryFilter {
  readonly model?: string
  readonly workload?: string
  readonly versions?: ReadonlyMap<string, string>
}

export interface Performance extends OrchestrationExecutive.SkillPerformanceHint {
  /** Retries summed over the judged outcomes. A retried pass is one pass. */
  readonly retries: number
}

export type Outcome = typeof SkillPerformanceTable.$inferSelect

export interface Interface {
  /** Installed skills this task needs, best first: fit to the task, then verified pass rate. */
  readonly discover: (input: { readonly entry?: Entry; readonly task: string; readonly nodeID?: string; readonly router?: OrchestrationRouter.Router; readonly pinned?: ReadonlyArray<string>; readonly model?: string }) => Effect.Effect<ReadonlyArray<Choice>>
  readonly allocate: (input: AllocateInput) => Effect.Effect<Allocation>
  readonly release: (id: string) => Effect.Effect<Allocation | undefined>
  /** Live allocations owned by a session. */
  readonly active: (owner: string) => Effect.Effect<ReadonlyArray<Allocation>>
  /** What this session and its children loaded since its current request began; the caller keeps those whose work succeeded. */
  readonly used: (sessionID: string) => Effect.Effect<ReadonlyArray<{ readonly sessionID: string; readonly skill: string }>>
  /** The skills a context already holds, first loaded first. */
  readonly holding: (sessionID: string) => Effect.Effect<ReadonlyArray<string>>
  /** Why these two installed skills are planned for separate agents; undefined when one agent can work with both. */
  readonly conflict: (first: string, second: string) => Effect.Effect<string | undefined>
  /**
   * Records that a context loads this skill. It never refuses: work turns up needs nobody planned, so any agent may load another
   * skill at any point. Returns how to keep two apart when they conflict.
   */
  readonly hold: (input: { readonly sessionID: string; readonly skill: string }) => Effect.Effect<string | undefined>
  /** The `skill` rules a child of these parents works under: any parent's deny holds, then any parent's ask. */
  readonly inherited: (parents: ReadonlyArray<Permission.Ruleset>) => Effect.Effect<Permission.Ruleset>
  /** Store how work done with an allocated skill ended. It counts as verified only when stored evidence of the same run says the same. */
  readonly recordOutcome: (input: OutcomeInput) => Effect.Effect<void>
  /** Verified outcomes per skill; claims are never counted. */
  readonly history: (filter?: HistoryFilter) => Effect.Effect<ReadonlyMap<string, Performance>>
  /** Every stored outcome of a skill, claims included, oldest first: the audit trail behind `history`. */
  readonly outcomes: (skill: string) => Effect.Effect<ReadonlyArray<Outcome>>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/KeelService") {}

/** Verdicts needed before a pass rate outranks an unproven skill. */
export const MIN_JUDGED = 3
const LIVE_LIMIT = 500

/** Without what discovery said goes with it: an allocation states that itself. */
const bare = ({ also: _, ...item }: Choice): SkillRef => item

const ref = (skill: Skill.Info): SkillRef => ({ id: skill.id, name: skill.name, ...(skill.description ? { description: skill.description } : {}) })

const remember = <V>(map: Map<string, V>, key: string, value: V) => {
  map.delete(key)
  while (map.size >= LIVE_LIMIT) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
  map.set(key, value)
}

/** What the context that received the allocation is told; undefined when nothing was allocated. */
export const note = (allocation: Allocation): string | undefined => {
  if (allocation.topology === "none") return undefined
  if (allocation.specialists.length === 1) {
    // Skills left over are not named: listing them invited a live agent to open a subagent for each.
    const { skill, also } = allocation.specialists[0]!
    const next = allocation.next.map((id) => `\`${id}\``).join(" and ")
    return [
      `Keel allocated the skill \`${skill.id}\` to this work. Load it with the skill tool before you start.${also.length === 0 ? " If a later part of the work needs another skill, load that one when you reach it." : ` ${also.map((item) => `\`${item.id}\``).join(" and ")} ${also.length === 1 ? "goes" : "go"} with it: load ${also.length === 1 ? "it" : "each"} in this same context when you reach that part of the work, not before. Load any other skill the same way if the work turns out to need it.`}`,
      ...(next === "" ? [] : [`${next} builds on it: do only the part \`${skill.id}\` covers here.`, allocation.entry === "direct" ? `When that part is finished, give ${next} its own subagent with the finished result.` : `Report that part's finished result; ${next} runs next in a fresh context that is given it.`]),
    ].join(" ")
  }
  const ids = allocation.specialists.map((item) => [item.skill, ...item.also].map((skill) => `\`${skill.id}\``).join(" with ")).join(", ")
  const order = allocation.specialists.flatMap((item) =>
    item.after.length > 0 ? [`\`${item.skill.id}\` starts after ${item.after.map((id) => `\`${id}\``).join(" and ")}, in a fresh context that is given the finished result, not that skill.`] : [],
  )
  return [
    `This request has ${allocation.specialists.length} separate parts, by skill: ${ids}. Give each part its own subagent, with its skill ids as \`skill\` and only its part of the work, then combine their results. A part that needs another part's result starts after it. Do not load these skills here.`,
    ...(order.length > 0 ? [...order, "Start the others at once, without waiting."] : []),
  ].join(" ")
}

type Wanted = { readonly task: string; readonly catalog: ReadonlyArray<Skill.Info>; readonly evidence?: (id: string) => number; readonly pinned?: ReadonlyArray<string> }

/** The skills a person's own request needs, best first. Pure, so the choice can be scored without a model (scripts/skill-choice.ts). */
export const pick = (wanted: Wanted): ReadonlyArray<Choice> => {
  if (OrchestrationSkills.errand(wanted.task)) {
    const asked = OrchestrationSkills.named(wanted.task, wanted.catalog)
    return asked ? [ref(asked)] : []
  }
  const asked = OrchestrationSkills.named(wanted.task, wanted.catalog)
  const chosen = asked ? [asked] : OrchestrationSkills.chosen(wanted.task, wanted.catalog)
  if (chosen && chosen.length > 1 && OrchestrationSkills.severalIn(wanted.task)) return chosen.map((skill) => ({ ...ref(skill), also: [] }))
  if (chosen && chosen.length > 0) {
    // Ways of working go with the main skill; what makes a deliverable of its own is a part of its own.
    const parts = [chosen[0]!, ...chosen.slice(1).filter((skill) => OrchestrationSkills.delivers(skill) && OrchestrationSkills.delivers(chosen[0]!))]
    return parts.map((skill, index) => ({ ...ref(skill), also: index === 0 ? chosen.filter((other) => !parts.includes(other)).map(ref) : [] }))
  }
  // It was read, and neither a skill nor a known job is in it: a word it happens to share with a skill is chance.
  if (chosen && OrchestrationSkills.plan(wanted).length === 0) return []
  if (!chosen && !wanted.pinned?.length && OrchestrationSkills.ordinary(wanted.task)) return []
  // A request in everyday words shares few with a skill's description, so its jobs are recognised too.
  // A question makes nothing: only a way of finding the answer (debugging) helps, never a skill that only shares its words.
  const question = OrchestrationExecutive.isQuestionOnly(wanted.task)
  const parts = wanted.pinned?.length ? [] : OrchestrationSkills.plan(wanted).filter((item) => !question || !OrchestrationSkills.delivers(item.skill))
  const part = (skill: Skill.Info, also: ReadonlyArray<Skill.Info>): Choice => ({ ...ref(skill), also: also.filter((item) => item.id !== skill.id).map(ref) })
  if (parts.length > 1) return parts.map((item) => part(item.skill, item.also))
  if (parts.length === 1 && !OrchestrationSkills.delivers(parts[0]!.skill)) return parts.map((item) => part(item.skill, item.also))
  const matched = OrchestrationSkills.search(wanted).filter((skill) => !question || wanted.task.toLowerCase().split(/[^\w-]+/).includes(skill.id.toLowerCase()))
  // The best match by words leads. The ways of working the request names go with it; a deliverable it names is most likely
  // the same job under another skill's name.
  const jobs = parts.flatMap((item) => [item.skill, ...item.also]).filter((skill) => !OrchestrationSkills.delivers(skill))
  return matched.length > 0 ? matched.map((skill, index) => (index === 0 ? part(skill, jobs) : ref(skill))) : parts.map((item) => part(item.skill, item.also))
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const skills = yield* Skill.Service
    const db = (yield* Database.Service).db
    const pool = yield* Effect.serviceOption(SkillPool.Service)
    const live = new Map<string, Allocation>()
    const loaded = new Map<string, ReadonlyArray<string>>()
    // When each session's current request began. Lost on restart; then the session's whole history counts.
    const began = new Map<string, number>()

    const history: Interface["history"] = (filter = {}) =>
      db
        .select({
          skill: SkillPerformanceTable.skill_id,
          version: SkillPerformanceTable.skill_version,
          judged: count(),
          passed: sql<number>`coalesce(sum(case when ${SkillPerformanceTable.passed} then 1 else 0 end), 0)`,
          retries: sql<number>`coalesce(sum(${SkillPerformanceTable.retries}), 0)`,
        })
        .from(SkillPerformanceTable)
        .where(
          and(
            eq(SkillPerformanceTable.status, "verified"),
            filter.model === undefined ? undefined : eq(SkillPerformanceTable.model, filter.model),
            filter.workload === undefined ? undefined : eq(SkillPerformanceTable.workload, filter.workload),
          ),
        )
        .groupBy(SkillPerformanceTable.skill_id, SkillPerformanceTable.skill_version)
        .pipe(
          Effect.orDie,
          Effect.map((rows) =>
            rows.reduce((map, row) => {
              const wanted = filter.versions?.get(row.skill)
              if (wanted !== undefined && wanted !== row.version) return map
              const sum = map.get(row.skill) ?? { passed: 0, judged: 0, retries: 0 }
              return map.set(row.skill, { passed: sum.passed + Number(row.passed), judged: sum.judged + Number(row.judged), retries: sum.retries + Number(row.retries) })
            }, new Map<string, Performance>()),
          ),
        )

    /** The version of each proven skill that is installed now, so a replaced version's record does not judge the new text. */
    const currentVersions = (catalog: ReadonlyArray<Skill.Info>, proven: ReadonlyMap<string, Performance>) =>
      Option.isNone(pool)
        ? Effect.succeed(new Map<string, string>())
        : Effect.forEach(
            catalog.filter((skill) => proven.has(skill.id) && path.basename(skill.path) === "SKILL.md" && !Skill.isUri(skill.path)),
            (skill) => pool.value.hash(path.dirname(skill.path)).pipe(Effect.map((hash) => [skill.id, hash] as const)),
            { concurrency: 8 },
          ).pipe(Effect.map((items) => new Map(items)))

    const discover: Interface["discover"] = (input) =>
      Effect.gen(function* () {
        const catalog = yield* skills.list().pipe(Effect.orElseSucceed(() => []))
        const versions = yield* currentVersions(catalog, yield* history())
        // Narrowest record first: this model on this work, this work, this model, then everything the version did.
        const records = yield* Effect.forEach(
          [
            ...(input.model && input.nodeID ? [{ model: input.model, workload: input.nodeID }] : []),
            ...(input.nodeID ? [{ workload: input.nodeID }] : []),
            ...(input.model ? [{ model: input.model }] : []),
            {},
          ],
          (filter) => history({ ...filter, versions }),
        )
        const evidence = (id: string) => {
          const found = records.map((record) => record.get(id)).find((record) => record !== undefined && record.judged >= MIN_JUDGED)
          // Retries only break a tie between equal pass rates; they never add to a pass.
          return found ? found.passed / found.judged - Math.min(found.retries / found.judged, 10) / 1000 : 0.5
        }
        const wanted = { task: input.task, catalog, evidence, ...(input.pinned ? { pinned: input.pinned } : {}) }
        // Without a specialist domain (direct requests, subagents) nothing narrows the catalog, so only a confident match counts.
        if (input.router) return OrchestrationSkills.select({ ...wanted, nodeID: input.nodeID ?? "", router: input.router }).map(ref)
        // A helper's brief is written by a model that was told to name the skill, and runs to hundreds of words, any of which could
        // look like a job ("security", "review"): its name decides, never a word in passing.
        if (input.entry === "subagent") {
          const asked = OrchestrationSkills.named(input.task, catalog)
          // A reading that names none means that none is needed.
          return (asked ? [asked] : (OrchestrationSkills.chosen(input.task, catalog) ?? OrchestrationSkills.search(wanted))).map(ref)
        }
        return pick(wanted)
      })

    const conflictIn = (catalog: ReadonlyArray<Skill.Info>, first: string, second: string) => {
      const found = [first, second].map((id) => catalog.find((skill) => skill.id === id))
      // Read side by side before, in any conversation, and found to contradict each other.
      const read = [...SkillIsolation.checked.values()].flat().some((clash) => clash.skills.includes(first) && clash.skills.includes(second))
      if (read) return "their rules contradict each other"
      return found[0] && found[1] ? OrchestrationSkills.conflict(found[0], found[1]) : undefined
    }

    /** The skills each of these builds on, by their manifests, and the installed ones among them that were not asked for. */
    const requirements = (asked: ReadonlyArray<SkillRef>) =>
      Effect.gen(function* () {
        const of = new Map<string, ReadonlyArray<string>>()
        if (asked.length === 0) return { of, extra: [] as ReadonlyArray<SkillRef> }
        const catalog = yield* skills.list().pipe(Effect.orElseSucceed(() => []))
        const queue = asked.map((item) => item.id)
        for (const id of queue) {
          const found = catalog.find((skill) => skill.id === id)
          if (of.has(id) || !found || Skill.isUri(found.path)) continue
          const text = yield* Effect.promise(() => Bun.file(found.path).text().catch(() => ""))
          of.set(id, SkillManifest.parse(text).requires.skills)
          queue.push(...of.get(id)!)
        }
        const extra = catalog.filter((skill) => of.has(skill.id) && !asked.some((item) => item.id === skill.id)).map(ref)
        return { of: of as ReadonlyMap<string, ReadonlyArray<string>>, extra }
      })

    /** What a skill's permission is checked against: its id and `id@version`. */
    const resourcesOf = (id: string) =>
      skills.approval(Skill.ID.make(id)).pipe(Effect.map((approval) => approval.resources), Effect.orElseSucceed(() => [id] as ReadonlyArray<string>))
    /** The parents' combined answer: any deny wins, then any ask. */
    const combined = (resources: ReadonlyArray<string>, parents: ReadonlyArray<Permission.Ruleset>) => {
      const effects = resources.flatMap((resource) => parents.map((rules) => Permission.evaluate("skill", resource, rules).effect))
      return effects.includes("deny") ? ("deny" as const) : effects.includes("ask") ? ("ask" as const) : ("allow" as const)
    }

    const inherited: Interface["inherited"] = (parents) =>
      Effect.gen(function* () {
        // The answer for a skill no rule names, which also covers one installed later.
        const base = combined(["opencode/unlisted-skill"], parents)
        const start = { action: "skill", resource: "*", effect: base }
        // Without a rule that names skills one by one, the answer is the same for all of them.
        if (parents.flat().every((rule) => rule.resource === "*" || rule.effect === base)) return [start]
        const catalog = yield* skills.list().pipe(Effect.orElseSucceed(() => []))
        const own = yield* Effect.forEach(catalog, (skill) =>
          resourcesOf(skill.id).pipe(
            Effect.map((resources) => {
              const effect = combined(resources, parents)
              return effect === base ? [] : resources.map((resource) => ({ action: "skill", resource, effect }))
            }),
          ),
        )
        return [start, ...own.flat()]
      })

    const allocate: Interface["allocate"] = (input) =>
      Effect.gen(function* () {
        const catalog = yield* skills.list().pipe(Effect.orElseSucceed(() => []))
        const named = input.skills
          ? [...new Set(input.skills)].map((id) => catalog.find((skill) => skill.id === id) ?? id)
          : undefined
        const wanted: ReadonlyArray<Choice | string> = named
          ? named.map((item) => (typeof item === "string" ? item : ref(item)))
          : yield* discover({ entry: input.entry, task: input.task, ...(input.nodeID ? { nodeID: input.nodeID } : {}), ...(input.router ? { router: input.router } : {}) })
        const needs = yield* requirements(wanted.flatMap((item) => (typeof item === "string" ? [] : [item])))
        const parents = input.parents ?? []
        // The parents' combined answer for every resource the skill is checked against: any deny wins, then any ask.
        type Judged = { readonly item: Choice | string; readonly effect: "allow" | "ask" | "deny" }
        // Skills that only go with another are judged like the rest, but never get a context of their own.
        const companions = wanted.flatMap((item) => (typeof item === "string" ? [] : (item.also ?? []))).filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index && !wanted.some((other) => typeof other !== "string" && other.id === item.id) && !needs.extra.some((other) => other.id === item.id))
        const judged = yield* Effect.forEach([...wanted, ...needs.extra, ...companions], (item): Effect.Effect<Judged> =>
          typeof item === "string"
            ? Effect.succeed({ item, effect: "deny" as const })
            : resourcesOf(item.id).pipe(Effect.map((resources) => ({ item, effect: combined(resources, parents) }))),
        )
        const allowed = judged.flatMap((entry) => (entry.effect === "deny" || typeof entry.item === "string" ? [] : [{ ...entry, item: entry.item }]))
        // A skill runs only when everything it builds on can run too.
        const met = (id: string, path: ReadonlyArray<string> = []): boolean =>
          !path.includes(id) && allowed.some((entry) => entry.item.id === id) && (needs.of.get(id) ?? []).every((need) => met(need, [...path, id]))
        const usable = allowed.filter((entry) => met(entry.item.id))
        const unavailable = [
          ...new Set(judged.map((entry) => (typeof entry.item === "string" ? entry.item : entry.item.id)).filter((id) => !usable.some((entry) => entry.item.id === id))),
        ].filter((id) => ![...needs.extra, ...companions].some((item) => item.id === id))

        const capacity = Math.max(0, input.capacity ?? Number.POSITIVE_INFINITY)
        // When there is no room for both, what must run first takes the place and the skill built on it waits.
        const finished = new Set(input.finished ?? [])
        const pending = (id: string) => (needs.of.get(id) ?? []).filter((need) => !finished.has(need))
        const chain = (id: string): ReadonlyArray<string> => [...pending(id).flatMap(chain), id]
        const ordered = [...new Set(usable.filter((entry) => ![...needs.extra, ...companions].some((item) => item.id === entry.item.id)).flatMap((entry) => chain(entry.item.id)))]
        const place = (ids: ReadonlyArray<string>) => ids.flatMap((id) => usable.find((entry) => entry.item.id === id) ?? [])
        const chosen = place(ordered.slice(0, capacity))
        const composable = (id: string) => (input.compose ?? []).includes(id)
        const taken = new Set(chosen.map((entry) => entry.item.id))
        const together = chosen.map((entry) => {
          const own = [...(entry.item.also ?? []).map((item) => item.id), ...(composable(entry.item.id) ? ordered.filter(composable) : [])]
          return place([...new Set(own)]).reduce<typeof chosen>((held, next) => {
            if (taken.has(next.item.id) || pending(next.item.id).length > 0) return held
            if (held.some((item) => conflictIn(catalog, item.item.id, next.item.id) !== undefined)) return held
            taken.add(next.item.id)
            return [...held, next]
          }, [entry])
        })
        const deferred = place(ordered.filter((id) => !taken.has(id))).map((entry) => entry.item)
        const id = `kal_${crypto.randomUUID()}`
        const after = chosen.map((entry) => pending(entry.item.id))
        const permissions = yield* inherited(parents)
        const allocation: Allocation = {
          id,
          owner: input.owner,
          entry: input.entry,
          topology:
            chosen.length === 0 ? "none" : chosen.length === 1 ? (together[0]!.length > 1 ? "composed" : "single") : after.some((needs) => needs.some((need) => taken.has(need))) ? "sequential" : "isolated",
          specialists: together.map((held, index) => ({
            id: `${id}/${index}`,
            skill: bare(held[0]!.item),
            also: held.slice(1).map((entry) => bare(entry.item)),
            permissions,
            after: after[index]!,
          })),
          deferred,
          next: deferred.flatMap((item) => (pending(item.id).some((need) => chosen.some((entry) => entry.item.id === need)) ? [item.id] : [])),
          unavailable,
          time: yield* Clock.currentTimeMillis,
        }
        if (input.entry === "direct") remember(began, input.owner, allocation.time)
        if (allocation.topology !== "none") remember(live, id, allocation)
        yield* Effect.logInfo("keel allocation").pipe(
          Effect.annotateLogs({ entry: input.entry, owner: input.owner, topology: allocation.topology, skills: together.map((held) => held.map((entry) => entry.item.id).join("+")).join(","), unavailable: unavailable.join(",") }),
        )
        return allocation
      })

    return Service.of({
      discover,
      allocate,
      release: (id) =>
        Effect.sync(() => {
          const found = live.get(id)
          live.delete(id)
          return found
        }),
      used: (sessionID) =>
        db
          .select({ sessionID: SkillLoadTable.session_id, skill: SkillLoadTable.name })
          .from(SkillLoadTable)
          .innerJoin(SessionTable, eq(SkillLoadTable.session_id, SessionTable.id))
          .where(and(or(eq(SessionTable.id, SessionSchema.ID.make(sessionID)), eq(SessionTable.parent_id, SessionSchema.ID.make(sessionID))), gte(SkillLoadTable.loaded_at, began.get(sessionID) ?? 0)))
          .all()
          .pipe(Effect.orDie),
      holding: (sessionID) => Effect.sync(() => loaded.get(sessionID) ?? []),
      inherited,
      conflict: (first, second) => skills.list().pipe(Effect.orElseSucceed(() => []), Effect.map((catalog) => conflictIn(catalog, first, second))),
      active: (owner) => Effect.sync(() => [...live.values()].filter((item) => item.owner === owner)),
      hold: (input) =>
        Effect.gen(function* () {
          const held = loaded.get(input.sessionID) ?? []
          if (held.includes(input.skill)) return undefined
          remember(loaded, input.sessionID, [...held, input.skill])
          const catalog = yield* skills.list().pipe(Effect.orElseSucceed(() => []))
          const clash = held.map((id) => ({ id, why: conflictIn(catalog, id, input.skill) })).find((item) => item.why !== undefined)
          return clash
            ? `This context also holds \`${clash.id}\`, and ${clash.why}. Follow \`${input.skill}\` for the part you loaded it for and \`${clash.id}\` for its own part; never mix their rules in one piece of work. Separate parts are done best by a subagent each, with its skill id as \`skill\`.`
            : undefined
        }),
      recordOutcome: (input) =>
        Effect.gen(function* () {
          const loaded = input.sessionID
            ? yield* db
                .select({ hash: SkillLoadTable.hash })
                .from(SkillLoadTable)
                .where(and(eq(SkillLoadTable.session_id, input.sessionID), eq(SkillLoadTable.name, input.skill)))
                .orderBy(asc(SkillLoadTable.loaded_at))
                .get()
                .pipe(Effect.orDie)
            : undefined
          const version = loaded?.hash ?? input.version
          const evidence = input.evidenceID
            ? yield* db
                .select({ run: VerificationEvidenceTable.run_id, passed: VerificationEvidenceTable.passed })
                .from(VerificationEvidenceTable)
                .where(eq(VerificationEvidenceTable.id, input.evidenceID as Orchestration.VerificationEvidenceID))
                .get()
                .pipe(Effect.orDie)
            : undefined
          // The database decides, not the caller: the evidence exists, is this run's, says the same, and the skill was really loaded.
          const verified = version !== undefined && evidence !== undefined && evidence.run === input.runID && evidence.passed === input.passed
          yield* db
            .insert(SkillPerformanceTable)
            .values({
              id: crypto.randomUUID(),
              skill_id: input.skill,
              skill_version: version ?? null,
              allocation_mode: input.mode,
              entry: input.entry,
              domain: input.domain ?? null,
              workload: input.workload ?? null,
              model: input.model ?? null,
              status: verified ? "verified" : "claimed",
              evidence_id: verified ? (input.evidenceID ?? null) : null,
              failure_class: input.failureClass ?? null,
              attempt_key: input.sessionID ? `${input.runID ?? ""}/${input.sessionID}/${input.skill}` : null,
              run_id: input.runID ?? null,
              session_id: input.sessionID ?? null,
              passed: input.passed,
              retries: input.retries,
              cost_usd: input.costUSD ?? null,
              latency_ms: Math.max(0, Math.round(input.latencyMs)),
              time_created: yield* Clock.currentTimeMillis,
            })
            .onConflictDoNothing()
            .run()
            .pipe(Effect.orDie)
        }),
      outcomes: (skill) =>
        db.select().from(SkillPerformanceTable).where(eq(SkillPerformanceTable.skill_id, skill)).orderBy(asc(SkillPerformanceTable.time_created)).pipe(Effect.orDie),
      history,
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [Skill.node, Database.node, SkillPool.node] })

