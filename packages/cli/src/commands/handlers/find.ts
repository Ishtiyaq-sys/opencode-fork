import { confirm, isCancel, password } from "@clack/prompts"
import { EOL } from "os"
import { Effect, Option } from "effect"
import { FindDeep } from "@opencode/schema/find-deep"
import { Service } from "@opencode/client/effect/service"
import { OpenCode } from "@opencode/client/promise"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServiceConfig } from "../../services/service-config"

export default Runtime.handler(
  Commands.commands.find,
  Effect.fn("cli.find")(function* (input: Runtime.Input<typeof Commands.commands.find>) {
    const endpoint = yield* Service.ensure(yield* ServiceConfig.options())
    const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
    const found = yield* Effect.tryPromise(() => client.experimental.find.search({ query: input.query }))
    if (input.json) return void process.stdout.write(JSON.stringify(found, null, 2) + EOL)
    if (input.deep) yield* deep(client, input.query)
    if (Option.isSome(input.try)) return yield* tryOnce(client, found.candidates, input.try.value)
    if (Option.isSome(input.install)) return yield* install(client, found.candidates, input.install.value)
    const lines = found.candidates.map((item, index) =>
      [
        `${String(index + 1).padStart(2)}. ${item.kind.padEnd(7)} ${item.name}${item.archived ? " (archived)" : ""}${item.stars === undefined ? "" : `  ★${item.stars}`}  [${item.source}]`,
        item.description === "" ? undefined : `        ${item.description.slice(0, 120)}`,
        `        ${item.sourceUrl}`,
        item.mcpPlan === undefined
          ? undefined
          : `        to add it, put this under mcp.servers.${item.mcpPlan.name}: ${JSON.stringify(item.mcpPlan.config)}${item.mcpPlan.environment.length ? `  (it reads ${item.mcpPlan.environment.join(", ")})` : ""}`,
      ]
        .filter((line) => line !== undefined)
        .join(EOL),
    )
    const failed = found.outcomes.filter((outcome) => !outcome.ok)
    process.stdout.write(
      [
        lines.length === 0 ? "No matches." : lines.join(EOL + EOL),
        ...(failed.length
          ? [
              "",
              `Not reached: ${failed.map((outcome) => `${outcome.source}${outcome.rateLimited ? " (rate limited)" : ""}`).join(", ")}`,
            ]
          : []),
        ...(found.outcomes.some((outcome) => outcome.stale)
          ? ["Some answers are from the cache because a source was offline."]
          : []),
        "",
      ].join(EOL) + EOL,
    )
  }),
)

type Client = ReturnType<typeof OpenCode.make>
type Found = Awaited<ReturnType<Client["experimental"]["find"]["search"]>>

// The model is in none of these steps. The card is printed in full before anything is asked, and nothing is placed without a typed yes.
const showCard = Effect.fnUntraced(function* (client: Client, candidates: Found["candidates"], number: number) {
  const chosen = candidates[number - 1]
  if (chosen === undefined)
    return yield* Effect.fail(
      new Error(`There is no result ${number}; run the search without a number flag to see them`),
    )
  const card = yield* Effect.tryPromise(() => client.experimental.find.prepare({ candidate: chosen }))
  process.stdout.write(
    [
      `${card.kind} ${card.name}  [${card.source}]`,
      `  from ${card.sourceUrl}`,
      card.plan.type === "skill"
        ? `  ${card.plan.files.length} files${card.plan.version ? `, version ${card.plan.version}` : ""}${card.plan.commit === "local" ? "" : `, commit ${card.plan.commit.slice(0, 12)}`}, sha256 ${card.plan.digest.slice(0, 12)}: ${card.plan.files.join(", ")}`
        : card.plan.type === "plugin"
          ? `  plugin ${card.plan.spec}`
          : `  config entry: ${JSON.stringify(card.plan.config)}${card.plan.environment.length ? `  (it reads ${card.plan.environment.join(", ")})` : ""}`,
      `  adds about ${card.tokens} tokens to a session`,
      ...card.findings.map(
        (finding) => `  ${finding.severity === "block" ? "BLOCK" : "warn "} ${finding.kind}: ${finding.detail}`,
      ),
      ...card.notes.map((note) => `  note  ${note}`),
      "",
    ].join(EOL) + EOL,
  )
  return card
})

// `F8`: runs the server once in a sandbox and reports what it offers. Nothing is placed.
const tryOnce = Effect.fnUntraced(function* (client: Client, candidates: Found["candidates"], number: number) {
  const card = yield* showCard(client, candidates, number)
  if (card.blocked) return yield* Effect.fail(new Error("This card has a blocking finding, so it will not be run"))
  const outcome = yield* Effect.tryPromise(() => client.experimental.find.try({ id: card.id }))
  process.stdout.write(
    `${outcome.ok ? "Works" : "Did not work"}: ${outcome.detail}${EOL}${outcome.tools.map((tool) => `  ${tool}${EOL}`).join("")}`,
  )
})

const install = Effect.fnUntraced(function* (client: Client, candidates: Found["candidates"], number: number) {
  const card = yield* showCard(client, candidates, number)
  if (card.blocked) return yield* Effect.fail(new Error("This card has a blocking finding, so it will not be placed"))
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    return yield* Effect.fail(
      new Error(`Run this in a terminal to confirm. Nothing was placed; the card is kept in quarantine as ${card.id}`),
    )
  const accepted = yield* Effect.promise(() =>
    confirm({ message: `Place ${card.kind} "${card.name}" and admit it?`, initialValue: false }),
  )
  if (isCancel(accepted) || accepted !== true) return void process.stdout.write("Nothing was placed." + EOL)
  // `F7`: keys are typed masked, sent once, and written to owner-only files; they are never echoed or put in the config.
  const wanted = card.plan.type === "mcp" && card.plan.config.type === "local" ? card.plan.environment : []
  const entered = yield* Effect.promise(async () => {
    const values: Record<string, string> = {}
    for (const variable of wanted) {
      const value = await password({ message: `${variable} (leave empty to set it later)` })
      if (isCancel(value)) return undefined
      if (value !== "") values[variable] = value
    }
    return values
  })
  if (entered === undefined) return void process.stdout.write("Nothing was placed." + EOL)
  const placed = yield* Effect.tryPromise(() =>
    client.experimental.find.install({ id: card.id, ...(Object.keys(entered).length ? { secrets: entered } : {}) }),
  )
  process.stdout.write(`Placed ${placed.kind} "${placed.name}" at ${placed.path}${EOL}`)
  const unset = wanted.filter((variable) => entered[variable] === undefined)
  if (unset.length)
    process.stdout.write(
      `Not set yet: ${unset.join(", ")}. Reinstall after \`opencode uninstall ${placed.name}\` to enter them.${EOL}`,
    )
  if (card.plan.type === "mcp" && card.plan.config.type === "remote")
    process.stdout.write(`It may need a sign-in: open /mcp in the TUI.${EOL}`)
})

// `F4`: a background session whose agent can only call websearch. It is started and left running; its answer is read in
// that session, and anything it names goes through the same card as any other result.
const deep = Effect.fnUntraced(function* (client: Client, query: string) {
  const session = yield* Effect.tryPromise(() =>
    client.session.create({
      agent: FindDeep.AGENT,
      title: `Find: ${query.slice(0, 60)}`,
      location: { directory: process.cwd() },
    }),
  )
  yield* Effect.tryPromise(() => client.session.prompt({ sessionID: session.id, text: FindDeep.prompt(query) }))
  process.stderr.write(
    `Deep search running in session ${session.id}. Its answer is untrusted text and nothing was installed.${EOL}`,
  )
})
