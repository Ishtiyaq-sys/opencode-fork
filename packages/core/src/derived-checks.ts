export * as DerivedChecks from "./derived-checks.js"

import path from "path"

/**
 * The checks a project already names for itself (`CH-63`, `CH-69`): package scripts, `run:` lines in CI workflows, and
 * commands in backticks on a check line in AGENTS.md. Nothing is run here; the list only tells the model which commands
 * count as proof, and "none" is itself reported so unchecked work is not passed off as checked.
 */
export interface Check {
  readonly command: string
  readonly source: string
}

const SCRIPTS = ["typecheck", "check", "lint", "test", "build"]
const CHECK_COMMAND = /^(bun|npm|pnpm|yarn)\s+(run\s+)?(test|typecheck|check|lint|build)\b|^(tsc|pytest|vitest|jest|oxlint|eslint|ruff|mypy)\b|^(cargo|go|deno|dotnet|swift|mix|flutter|dart|mvn|gradlew?)\s+(test|build|check)\b|^node\s+(--?[\w=-]+\s+)*--test\b|^make\s+(test|check)\b/

/** Whether a command is one of the project-check verbs (`bun typecheck`, `pytest`, ...), with nothing a shell would reinterpret. */
export const isCheck = (command: string) => /^[\w@./:= -]+$/.test(command) && CHECK_COMMAND.test(command.trim())

export const derive = async (directory: string): Promise<ReadonlyArray<Check>> => {
  const found = [...(await packageScripts(directory)), ...(await workflowRuns(directory)), ...(await agentsCommands(directory))]
  return found.filter((check, index) => found.findIndex((other) => other.command === check.command) === index)
}

const text = (file: string) => Bun.file(file).text().catch(() => undefined)

const packageScripts = async (directory: string): Promise<ReadonlyArray<Check>> => {
  const raw = await text(path.join(directory, "package.json"))
  if (raw === undefined) return []
  const scripts = (() => {
    try {
      return (JSON.parse(raw) as { scripts?: Record<string, unknown> }).scripts ?? {}
    } catch {
      return {}
    }
  })()
  return SCRIPTS.filter((name) => typeof scripts[name] === "string").map((name) => ({
    command: `bun run ${name}`,
    source: `package.json scripts.${name}`,
  }))
}

const workflowRuns = async (directory: string): Promise<ReadonlyArray<Check>> => {
  const dir = path.join(directory, ".github", "workflows")
  const files = await Array.fromAsync(new Bun.Glob("*.{yml,yaml}").scan({ cwd: dir })).catch(() => [])
  const parsed = await Promise.all(
    files.sort().map(async (file) =>
      ((await text(path.join(dir, file))) ?? "").split("\n").flatMap((line) => {
        const match = /^\s*(?:-\s*)?run:\s*(.+?)\s*$/.exec(line)
        const command = match?.[1]?.replace(/^["']|["']$/g, "")
        return command && CHECK_COMMAND.test(command) ? [{ command, source: `.github/workflows/${file}` }] : []
      }),
    ),
  )
  return parsed.flat()
}

const agentsCommands = async (directory: string): Promise<ReadonlyArray<Check>> =>
  ((await text(path.join(directory, "AGENTS.md"))) ?? "").split("\n").flatMap((line) =>
    /\b(check|verif|typecheck|lint|test)/i.test(line)
      ? [...line.matchAll(/`([^`]+)`/g)].flatMap((match) =>
          CHECK_COMMAND.test(match[1]) ? [{ command: match[1], source: "AGENTS.md" }] : [],
        )
      : [],
  )

/** What the model sees. Without any check the work is labelled unchecked rather than left unsaid. */
export const render = (checks: ReadonlyArray<Check>) =>
  checks.length === 0
    ? "Checks for this project: none found, so say a change is unchecked unless you ran something that tests it."
    : `Checks for this project (run the ones that cover your change before saying it works): ${checks
        .slice(0, 6)
        .map((check) => `\`${check.command}\``)
        .join(", ")}`

/**
 * Flags a diff that weakens the checks themselves (`CH-63`): removed assertions, newly skipped tests, or any change
 * under `.github/`. Advisory; the output is shown to the model and the person, never used to block.
 */
export const weakens = (diff: string) => {
  const lines = diff.split("\n")
  const files = lines.flatMap((line) => (line.startsWith("+++ b/") ? [line.slice(6)] : []))
  const removed = lines.filter((line) => line.startsWith("-") && !line.startsWith("---"))
  const added = lines.filter((line) => line.startsWith("+") && !line.startsWith("+++"))
  const assertion = /\b(expect|assert)\w*\s*\(/
  const skip = /\b(test|it|describe)\.(skip|todo)\b|\bxit\b|\bxdescribe\b|@pytest\.mark\.skip/
  return [
    ...(files.some((file) => file.startsWith(".github/")) ? ["changes CI configuration under .github/"] : []),
    ...(removed.filter((line) => assertion.test(line)).length > added.filter((line) => assertion.test(line)).length
      ? ["removes more assertions than it adds"]
      : []),
    ...(added.some((line) => skip.test(line)) ? ["skips a test"] : []),
  ]
}

/** The uncommitted changes in `directory`, or "" when it is not a git checkout; `weakens` reads this at the end of a turn. */
export const workingDiff = async (directory: string) => {
  const proc = Bun.spawn(["git", "diff", "HEAD", "--unified=0", "--no-color"], { env: process.env, cwd: directory, stdout: "pipe", stderr: "ignore" })
  const out = await new Response(proc.stdout).text()
  return (await proc.exited) === 0 ? out : ""
}
