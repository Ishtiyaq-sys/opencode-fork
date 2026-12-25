export * as RunReport from "./run-report.js"

import { DateTime } from "effect"

/**
 * A plain-text summary of one session for a person (`CH-101`), and the advisory claim labels (`CH-79`). Built from what
 * the session already recorded: it adds nothing to a run and changes nothing.
 */
export interface Tool {
  readonly name: string
  readonly status: "streaming" | "running" | "completed" | "error"
  readonly command?: string
  readonly workdir?: string
  readonly exit?: number
}

export interface Step {
  readonly cost?: number
  /** The step's model has no known price, so its `cost` of 0 is not a real figure. */
  readonly unpriced?: boolean
  readonly created: number
  readonly completed?: number
  readonly text: string
  readonly tools: ReadonlyArray<Tool>
}

export interface Input {
  readonly steps: ReadonlyArray<Step>
  /** Flags that were on, from the latest step's run tag. */
  readonly flags: ReadonlyArray<string>
  /** Why the run stopped when the harness stopped it, such as the step ceiling. */
  readonly stopped?: string
}

const CHECK =
  /(^|[\s;&|(])(bun|npm|pnpm|yarn)\s+(run\s+)?(test|typecheck|check|lint|build)\b|\b(tsc|pytest|vitest|jest|oxlint|eslint|ruff|mypy)\b|\b(cargo|go|deno|dotnet|swift|mix|flutter|dart|mvn|gradlew?)\s+(test|build|check)\b|\bnode\s+(--?[\w=-]+\s+)*--test\b|\b(rspec|phpunit|ctest)\b|\bmake\s+(test|check)\b/

/** Claims that something was run or works. A claim with no matching successful check is flagged, never blocked. */
const CLAIM =
  /\b(all (tests|checks) pass(ed|es)?|tests? pass(ed|es)?|passes|passing|typechecks? (is |are )?clean|no (type )?errors|verified|tested|works (as expected|correctly)|all green)\b/i

export const checks = (steps: ReadonlyArray<Step>) =>
  steps.flatMap((step) =>
    step.tools.flatMap((tool) =>
      tool.name === "shell" && tool.command && CHECK.test(tool.command)
        ? [{ command: tool.command, ok: tool.status === "completed" && (tool.exit === undefined || tool.exit === 0) }]
        : [],
    ),
  )

const NEGATED = /\b(not|never|nothing|none|neither|no longer|cannot|without|untested|unverified)\b|n't\b/i

export const claims = (text: string) =>
  text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => CLAIM.test(sentence) && !sentence.endsWith("?") && !NEGATED.test(sentence))

const SEPARATOR = /&&|\|\||[;|&\n]/
const PRINTS = /^\s*(echo|printf|cat|head|tail|grep|rg|ls|which|type|man|command\s+-v|true|:)\b|#/

/** What a check command proved. A pipe, `||`, `;` or `&` after the check replaces its exit status, so then nothing is proved. */
const verdict = (tool: Tool): "passed" | "failed" | "hidden" | undefined => {
  if (tool.name !== "shell" || !tool.command || (tool.status !== "completed" && tool.status !== "error")) return undefined
  const command = tool.command.replace(/\d?>&\d|&>/g, " ")
  const found = CHECK.exec(command)
  if (!found) return undefined
  const segment = command.slice(0, found.index + 1).split(SEPARATOR).at(-1) + command.slice(found.index + 1).split(SEPARATOR)[0]!
  if (PRINTS.test(segment) || /\s(--help|--version|-h)\b/.test(segment)) return undefined
  const rest = command.slice(found.index + found[0].length).replaceAll("&&", " ").trim()
  if (/[;&\n]|\|\|/.test(rest) || (rest.includes("|") && !/\bpipefail\b/.test(command))) return "hidden"
  if (tool.status === "completed" && tool.exit === 0) return "passed"
  return tool.exit === undefined ? "hidden" : "failed"
}

export interface Evidence {
  readonly status: "passed" | "failed" | "unverified"
  readonly note: string
  readonly relevant: boolean
}

const quote = (commands: ReadonlyArray<string>) => commands.map((command) => `\`${command.replace(/\s+/g, " ").trim().slice(0, 160)}\``).join(", ")

export const evidence = (steps: ReadonlyArray<Step>): Evidence => {
  const tools = steps.flatMap((step) => step.tools)
  const edited = tools.findLastIndex((tool) => EDIT_TOOLS.has(tool.name) && tool.status === "completed")
  const runs = tools.flatMap((tool, at) => {
    const result = verdict(tool)
    return result ? [{ command: tool.command!.trim(), workdir: tool.workdir ?? "", result, at }] : []
  })
  const last = runs.findLast((run) => run.result !== "hidden")
  const later = (run: (typeof runs)[number]) =>
    runs.some((next) => next.at > run.at && next.result === "passed" && next.workdir === run.workdir && `${run.command} `.startsWith(`${next.command} `))
  const broken = runs.filter((run) => run.result === "failed" && !later(run))
  const fresh = runs.filter((run) => run.result === "passed" && run.at > edited)
  const names = (items: typeof runs) => quote([...new Set(items.map((item) => item.command))])
  const relevant = edited !== -1 || runs.length > 0 || claims(steps.at(-1)?.text ?? "").length > 0
  if (last?.result === "failed") return { status: "failed", note: `failed: ${names(broken.length > 0 ? broken : [last])}`, relevant }
  if (broken.length > 0) return { status: "unverified", note: `failed earlier and not seen passing since: ${names(broken)}`, relevant }
  if (fresh.length > 0) return { status: "passed", note: `passed: ${names(fresh)}`, relevant }
  if (last) return { status: "unverified", note: `files changed after the last passing check (${names([last])})`, relevant }
  if (runs.length > 0) return { status: "unverified", note: `ran in a way that hides whether it passed: ${names(runs)}`, relevant }
  return { status: "unverified", note: "no check ran since its latest instruction", relevant }
}

/** The sentences of the final reply that claim a result no check in this run backs. */
export const unbackedClaims = (steps: ReadonlyArray<Step>) => {
  const final = steps.at(-1)?.text ?? ""
  return checks(steps).some((check) => check.ok) ? [] : claims(final)
}

/** The same check failed twice in a row with nothing passing in between: the retry is not working at this effort (`CH-74`). */
export const failingRepeat = (steps: ReadonlyArray<Step>) => {
  const [last, before] = checks(steps).slice(-2).reverse()
  return last !== undefined && before !== undefined && !last.ok && !before.ok && last.command === before.command
}

/** The turn changed files through the edit tools and no check that passed ran after the user's message (`CH-47`). */
export const editedWithoutCheck = (steps: ReadonlyArray<Step>) =>
  steps.some((step) => step.tools.some((tool) => EDIT_TOOLS.has(tool.name) && tool.status === "completed")) &&
  !checks(steps).some((check) => check.ok)

const EDIT_TOOLS = new Set(["write", "edit", "patch"])

export const build = (input: Input) => {
  const ran = checks(input.steps)
  const failed = input.steps.flatMap((step) => step.tools).filter((tool) => tool.status === "error").length
  const cost = input.steps.reduce((sum, step) => sum + (step.cost ?? 0), 0)
  const start = input.steps[0]?.created
  const end = input.steps.reduce<number | undefined>(
    (latest, step) => (step.completed === undefined ? latest : Math.max(latest ?? 0, step.completed)),
    undefined,
  )
  const unbacked = unbackedClaims(input.steps)
  return [
    `Steps: ${input.steps.length}. Tool calls: ${input.steps.reduce((sum, step) => sum + step.tools.length, 0)} (${failed} failed).`,
    `Cost: $${cost.toFixed(4)}${input.steps.some((step) => step.unpriced) ? " plus steps on models with no known price" : ""}.${start !== undefined && end !== undefined ? ` Time: ${Math.max(0, Math.round((end - start) / 1000))}s.` : ""}`,
    `Stopped: ${input.stopped ?? "the model finished"}.`,
    `Checks that ran: ${ran.length === 0 ? "none" : ran.map((check) => `${check.command} (${check.ok ? "ok" : "failed"})`).join("; ")}.`,
    `Flags on: ${input.flags.length === 0 ? "none recorded" : input.flags.join(", ")}.`,
    ...(unbacked.length === 0 ? [] : [`Not backed by a run: ${unbacked.map((sentence) => JSON.stringify(sentence)).join("; ")}`]),
  ].join("\n")
}

/** The slice of a stored message this reads, so callers pass history as it is. */
export interface StoredMessage {
  readonly type: string
  readonly description?: string
  readonly finish?: string
  readonly error?: { readonly message?: string }
  readonly cost?: number
  readonly unpriced?: boolean
  readonly time?: { readonly created: unknown; readonly completed?: unknown }
  readonly content?: ReadonlyArray<{
    readonly type: string
    readonly text?: string
    readonly name?: string
    readonly state?: { readonly status: string; readonly input?: unknown; readonly metadata?: unknown }
  }>
}

const millis = (value: unknown) =>
  DateTime.isDateTime(value) ? DateTime.toEpochMillis(value) : value instanceof Date ? value.getTime() : Number(value)

/** The steps since the last user message: what this turn did, in order. */
export const fromMessages = (messages: ReadonlyArray<StoredMessage>): ReadonlyArray<Step> => {
  const last = messages.findLastIndex((message) => message.type === "user")
  return messages
    .slice(last + 1)
    .filter((message) => message.type === "assistant")
    .map((message) => ({
      ...(message.cost === undefined ? {} : { cost: Number(message.cost) }),
      ...(message.unpriced ? { unpriced: true } : {}),
      created: millis(message.time?.created),
      ...(message.time?.completed === undefined ? {} : { completed: millis(message.time.completed) }),
      text: (message.content ?? []).flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])).join("\n"),
      tools: (message.content ?? []).flatMap((part) => {
        if (part.type !== "tool" || !part.name || !part.state) return []
        const input = part.state.input as { command?: unknown; workdir?: unknown } | undefined
        const exit = (part.state.metadata as { exit?: unknown } | undefined)?.exit
        const inner = (part.state.metadata as { toolCalls?: unknown } | undefined)?.toolCalls
        return [
          // What a Code Mode script ran counts like a direct call: `bun test` inside `execute` is a check that ran.
          ...(Array.isArray(inner) ? inner : []).flatMap((call: { tool?: unknown; status?: unknown; input?: { command?: unknown; workdir?: unknown }; metadata?: { exit?: unknown } }) =>
            typeof call?.tool === "string" && (call.status === "completed" || call.status === "error")
              ? [
                  {
                    name: call.tool,
                    status: call.status as Tool["status"],
                    ...(typeof call.input?.command === "string" ? { command: call.input.command } : {}),
                    ...(typeof call.input?.workdir === "string" ? { workdir: call.input.workdir } : {}),
                    ...(typeof call.metadata?.exit === "number" ? { exit: call.metadata.exit } : {}),
                  },
                ]
              : [],
          ),
          {
            name: part.name,
            status: part.state.status as Tool["status"],
            ...(typeof input?.command === "string" ? { command: input.command } : {}),
            ...(typeof input?.workdir === "string" ? { workdir: input.workdir } : {}),
            ...(typeof exit === "number" ? { exit } : {}),
          },
        ]
      }),
    }))
}

/** Why the turn ended, from what the session stored (`CH-80`): a stop is always named, never left as "finished". */
export const stopReason = (messages: ReadonlyArray<StoredMessage>) => {
  const turn = messages.slice(messages.findLastIndex((message) => message.type === "user") + 1)
  if (turn.some((message) => message.type === "synthetic" && message.description === "Stopped at the step ceiling"))
    return "the step ceiling (tools were turned off so the agent could summarize)"
  const final = turn.findLast((message) => message.type === "assistant")
  if (final === undefined) return "no model step has run for this input"
  if (final.error) return `an error: ${final.error.message ?? "unknown"}`
  if (final.finish === "length") return "the model's output limit"
  if (final.finish === "content-filter") return "the provider's content filter"
  if (final.finish === "error") return "a provider error"
  if (final.finish === "tool-calls" || final.finish === undefined)
    return "an interruption: the last step has tool calls and no final reply (stopped by you, or still running)"
  return "the model finished"
}
