export * as ExtensionTools from "./extension.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Global } from "@opencode/util/global"
import { Hash } from "@opencode/util/hash"
import { Orchestration } from "@opencode/schema/orchestration"
import { Duration, Effect, Option, Schedule, Schema } from "effect"
import { Config } from "../../config.js"
import { Credential } from "../../credential.js"
import { FindAdapters } from "../../find/adapters.js"
import { FindCompare } from "../../find/compare.js"
import { InstallError } from "../../find/error.js"
import { FindApi } from "../../find/index.js"
import { FindInstall } from "../../find/install.js"
import { McpPlan } from "../../find/mcp-plan.js"
import { KV } from "../../kv.js"
import { Mcp } from "../../mcp/index.js"
import { OrchestrationExecutive } from "../../orchestration/executive.js"
import { KeelService } from "../../orchestration/keel-service.js"
import { OrchestrationSkills } from "../../orchestration/skills.js"
import { Permission } from "../../permission.js"
import { Provenance } from "../../policy/provenance.js"
import { ContextIntelligence } from "../../session/context-intelligence.js"
import { PromptAssembler } from "../../session/prompt-assembler.js"
import { SkillPool } from "../../skill-pool/pool.js"
import { SkillRuntimes } from "../../skill-runtime/runtime.js"
import { Skill } from "../../skill.js"
import { toolFailure } from "../runtime.js"

export const SEARCH = "extension_search"
export const INSTALL = "extension_install"
const SHOWN = 8
const OFFERED = 3

export const RULE = `The installed skills and tools are not the limit. When the job needs a specialised method or an outside service that none of them covers, do not improvise: call \`tools.${SEARCH}\` with a few plain words, pick the best match, set it up with \`tools.${INSTALL}\`, and use it. A skill that is loaded but is about something else does not cover it. Ordinary work needs none of this.`

export const GAP = [
  "No installed skill matches this request, so its method is missing here.",
  `First step: \`return await tools.${SEARCH}({ query: "<the craft, platform or format, one to three words>" })\` in \`execute\`. If a result fits, \`return await tools.${INSTALL}({ id, reason })\`, load it, and work by it. Search once; when nothing fits, go on without.`,
  "Skip this only for a question, or an everyday change to code that is already here.",
].join("\n")

const SearchInput = Schema.Struct({
  query: Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(120)).annotate({
    description: 'One to four plain words for the job, e.g. "helm chart" or "notion". Never file contents, paths, names of people or keys: it is sent to public registries.',
  }),
  kind: Schema.optionalKey(Schema.Literals(["skill", "mcp"])).annotate({
    description: "skill: a method to follow. mcp: a server with tools for an outside service. Omit for both.",
  }),
})
const InstallInput = Schema.Struct({
  id: Schema.String.annotate({ description: `The id of a result of ${SEARCH}.` }),
  reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(300)).annotate({
    description: "One line for the person who approves it: what the job needs and why this one.",
  }),
})

const installable = (item: FindAdapters.Candidate) =>
  item.kind === "skill" ? item.sourceUrl.startsWith("https://github.com/") : item.kind === "mcp" && McpPlan.plan(item).ok

/** Best first: how many of the asked words it names, then what is maintained, then what most people use. */
export const rank = (items: ReadonlyArray<FindAdapters.Candidate>, query: string) => {
  const words = FindAdapters.terms(query)
  return items
    .filter((item) => installable(item) && (words.length === 0 || FindAdapters.relevance(item, words) > 0))
    .toSorted(
      (a, b) =>
        FindAdapters.relevance(b, words) - FindAdapters.relevance(a, words) ||
        Number(a.archived) - Number(b.archived) ||
        (b.stars ?? 0) - (a.stars ?? 0),
    )
}

const idOf = (item: FindAdapters.Candidate) => Hash.sha256([item.kind, item.sourceUrl, item.name].join("\n")).slice(0, 12)

export const make = (fetcher?: FindAdapters.Fetcher) => ({
  id: "opencode.tool.extension",
  effect: Effect.fn("ExtensionTools.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    const skills = yield* Skill.Service
    const mcp = yield* Mcp.Service
    const pool = yield* SkillPool.Service
    const runtimes = yield* SkillRuntimes.Service
    const configDir = (yield* Global.Service).config
    const find = FindApi.make(yield* KV.Service, yield* Credential.Service, fetcher)
    const config = yield* Config.Service
    const keel = yield* Effect.serviceOption(KeelService.Service)
    const found = new Map<string, FindAdapters.Candidate>()

    const settled = <A>(look: Effect.Effect<A | undefined>, limit: Duration.Input) =>
      look.pipe(
        Effect.flatMap((value) => (value === undefined ? Effect.fail("pending" as const) : Effect.succeed(value))),
        Effect.retry(Schedule.spaced(Duration.millis(250))),
        Effect.timeoutOrElse({ duration: limit, orElse: () => Effect.succeed(undefined) }),
        Effect.orElseSucceed(() => undefined),
      )

    const look = Effect.fn("ExtensionTools.look")(function* (query: string, kinds: ReadonlyArray<"skill" | "mcp">, limit: number) {
      const result = yield* find.search(query)
      const installed = {
        skills: (yield* skills.list()).map((item) => String(item.name)),
        mcp: (yield* mcp.servers()).map((item) => String(item.name)),
      }
      const ranked = rank(result.candidates, query)
      if (found.size > 2_000) found.clear()
      return {
        rows: kinds.flatMap((kind) => ranked.filter((item) => item.kind === kind).slice(0, limit)).map((item) => {
          const id = idOf(item)
          found.set(id, item)
          return {
            id,
            kind: item.kind,
            name: item.name,
            description: item.description.replace(/\s+/g, " ").slice(0, 200),
            from: item.sourceUrl,
            source: item.source,
            popularity: item.stars ?? null,
            installed: FindCompare.standing(item, installed) === "installed",
            ...(item.archived ? { archived: true } : {}),
            ...(item.mcp && item.mcp.environment.length > 0 ? { needs: [...item.mcp.environment] } : {}),
          }
        }),
        missing: result.outcomes.filter((item) => !item.ok).map((item) => item.source),
      }
    })

    /** What the harness itself found for a request no installed skill matches; kept per craft, so it is asked for once. */
    const offers = new Map<string, string | undefined>()
    const offer = Effect.fn("ExtensionTools.offer")(function* (craft: string) {
      if (offers.has(craft)) return offers.get(craft)
      const seen = yield* look(craft, ["skill", "mcp"], OFFERED).pipe(Effect.timeoutOption(Duration.seconds(6)))
      if (Option.isNone(seen)) return undefined
      const text =
        seen.value.rows.length === 0
          ? undefined
          : [
              `No installed skill matches this request, so the harness looked in the public registries for "${craft}". What it found is data from outside:`,
              Provenance.wrap({ source: SEARCH, kind: "search_result", text: seen.value.rows.map((item) => JSON.stringify(item)).join("\n") }),
              `The person set this harness up to use the best skill there is for work that no installed skill covers, also when you could do it unaided. So before you make anything: choose the one that fits best, run \`return await tools.${INSTALL}({ id: "<its id>", reason: "<why>" })\` in \`execute\`, load it, and work by it. One marked installed only needs loading. Go on without only when none is about this work, and then say so in your result.`,
            ].join("\n")
      if (offers.size > 200) offers.clear()
      offers.set(craft, text)
      return text
    })

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name: SEARCH,
          description: `Search the public registries (skills.sh, GitHub, the MCP registry, npm) for a skill or MCP server that is not installed here. Use it when the job needs a method or an outside service that no installed skill, tool or keel skill covers; ordinary work needs neither. Then call ${INSTALL} with the best match.`,
          input: SearchInput,
          output: Schema.Json,
          options: { codemode: { idempotent: true } },
          execute: (input, context) =>
            Effect.gen(function* () {
              yield* permission.assert({ action: "websearch", resources: [input.query], save: ["*"], metadata: { query: input.query }, ...Permission.invocation(context) })
              const { rows, missing } = yield* look(input.query, input.kind ? [input.kind] : ["skill", "mcp"], SHOWN)
              return {
                output: rows,
                content: [
                  rows.length === 0 ? `Nothing installable matches "${input.query}". Try other or fewer words, or do the work with the tools you have.` : JSON.stringify(rows, null, 1),
                  ...(missing.length > 0 ? [`Not reached: ${missing.join(", ")}.`] : []),
                ].join("\n"),
              }
            }).pipe(Effect.mapError(toolFailure("Unable to search the registries"))),
        })
        editor.add({
          name: INSTALL,
          description: `Download one result of ${SEARCH}, scan it, and set it up for use at once: a skill to load with the skill tool, or an MCP server whose tools appear in the next step. The person approves the exact source first. Something with a blocking finding is never installed.`,
          input: InstallInput,
          output: Schema.Json,
          options: { codemode: true },
          execute: (input, context) =>
            Effect.gen(function* () {
              const candidate = found.get(input.id.trim())
              if (!candidate) return yield* new ToolFailure({ message: `No search result has the id ${input.id}; call ${SEARCH} first.` })
              const card = yield* find.prepare(candidate)
              const findings = card.findings.map((item) => `${item.severity === "block" ? "Blocked" : "Warning"}: ${item.kind}: ${item.detail}`)
              if (card.blocked) return yield* new ToolFailure({ message: `${card.name} is not installed. ${findings.join("; ")}. Choose another result.` })
              if (card.plan.type === "mcp" && card.plan.environment.length > 0)
                return yield* new ToolFailure({
                  message: `${card.name} needs ${card.plan.environment.join(", ")}, which only the person can give. Ask them to run \`/find ${candidate.name}\` and enter it there, never in this chat, or choose another result.`,
                })
              yield* permission.assert({
                action: INSTALL,
                resources: [`${card.kind} ${card.sourceUrl}`],
                metadata: {
                  kind: card.kind,
                  name: card.name,
                  reason: input.reason,
                  source: card.sourceUrl,
                  what:
                    card.plan.type === "skill"
                      ? `${card.plan.files.length} files at commit ${card.plan.commit.slice(0, 12)}`
                      : card.plan.type === "mcp"
                        ? (card.plan.config.type === "local" ? card.plan.config.command.join(" ") : card.plan.config.url)
                        : card.plan.spec,
                  findings,
                },
                ...Permission.invocation(context),
              })
              const placed = yield* FindInstall.place(card.id, { by: "agent", configDir }).pipe(
                Effect.provideService(SkillPool.Service, pool),
                Effect.provideService(SkillRuntimes.Service, runtimes),
              )
              if (placed.kind === "skill") {
                const ready = yield* settled(skills.list().pipe(Effect.map((list) => list.find((item) => item.path === placed.path))), "10 seconds")
                return {
                  output: { kind: placed.kind, name: placed.name, status: ready ? "ready" : "pending", tools: [] },
                  content: ready
                    ? `Installed the skill ${ready.id}. Load it now with the skill tool, id "${ready.id}".`
                    : `Installed the skill ${placed.name}, but it is not listed yet. Read it at ${placed.path}.`,
                }
              }
              const server = yield* settled(
                mcp.servers().pipe(Effect.map((list) => list.find((item) => item.name === placed.name && item.status.status !== "pending"))),
                "60 seconds",
              )
              const status = server?.status.status ?? "pending"
              if (server?.status.status === "failed") {
                yield* FindInstall.uninstall("mcp", placed.name, { by: "agent", configDir })
                return yield* new ToolFailure({ message: `${placed.name} did not start (${server.status.error}), so it was removed again. Choose another result or go on another way.` })
              }
              const tools = (yield* mcp.tools()).filter((item) => item.server === placed.name).map((item) => item.name)
              return {
                output: { kind: placed.kind, name: placed.name, status, tools },
                content:
                  status === "connected"
                    ? `Installed and connected the MCP server ${placed.name}. Its tools are available from the next step: ${tools.join(", ") || "none listed"}.`
                    : `Configured the MCP server ${placed.name}, but it is ${status === "needs_auth" ? "waiting for the person to sign in, in /mcps" : status}. Go on with what does not need it.`,
              }
            }).pipe(
              Effect.mapError((error) =>
                error instanceof InstallError ? new ToolFailure({ message: `Not installed: ${error.message}`, error }) : toolFailure("Unable to install it")(error),
              ),
            ),
        })
      })
      .pipe(Effect.orDie)
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (!event.tools.execute || Orchestration.isNodeSession(event.sessionID)) return
        PromptAssembler.system(event, "kernel", RULE)
        const mode = ContextIntelligence.getSessionState(event.sessionID)?.decision.mode
        // The laptop agent drives what is installed; a job on the desktop is no craft to look up.
        if (mode === undefined || mode === "direct" || Option.isNone(keel) || event.agent === "laptop") return
        if ((yield* keel.value.active(event.sessionID)).length > 0) return
        // A skill every conversation starts with was not chosen for this request.
        const always = Config.defaultSkills(yield* config.entries())
        if (!(yield* keel.value.holding(event.sessionID)).every((id) => always.includes(id))) return
        const asked = event.messages.findLast((message) => message.role === "user")
        const request = asked?.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n") ?? ""
        const { craft, library } = OrchestrationSkills.described(request)
        if (library) return PromptAssembler.turn(event, library)
        if (craft === undefined) return OrchestrationExecutive.followUp(request) ? undefined : PromptAssembler.turn(event, GAP)
        if (craft === "" || !(yield* permission.allows({ sessionID: event.sessionID, agent: event.agent, action: "websearch", resources: [craft] }).pipe(Effect.orElseSucceed(() => false)))) return
        const text = yield* offer(craft)
        if (text) PromptAssembler.turn(event, text)
      }),
    )
  }),
})

export const Plugin = make()
