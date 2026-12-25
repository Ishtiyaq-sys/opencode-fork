export * as SkillScripts from "./skill-scripts.js"

import { createHash } from "crypto"
import path from "path"

/**
 * Skill scripts run only under a grant for their exact content (`CH-92`). The grant's resource is the file's hash, so
 * editing a script, or swapping in another one at the same path, asks again.
 */
export const hash = async (file: string) =>
  `sha256:${createHash("sha256").update(new Uint8Array(await Bun.file(file).arrayBuffer())).digest("hex")}`

const INTERPRETERS = new Set(["python", "python3", "bash", "sh", "zsh", "fish", "dash", "node", "bun", "deno", "ruby", "perl", "php"])

/**
 * The file a command runs: its first word, or for an interpreter the first word after it that is not a flag, so
 * `bash skills/x/run.sh` asks for a grant on the script and not on `bash`.
 */
export const program = (command: string) => {
  const [first = "", ...rest] = command.trim().split(/\s+/)
  return INTERPRETERS.has(path.basename(first)) ? (rest.find((word) => !word.startsWith("-")) ?? "") : first
}

/** The permission request for a command whose program is a file inside a skill directory, or undefined for any other command. */
export const request = async (program: string, cwd: string) => {
  const file = path.resolve(cwd, program)
  if (!file.split(path.sep).includes("skills")) return undefined
  if (!(await Bun.file(file).exists())) return undefined
  const digest = await hash(file)
  return { action: "skill.script", resources: [digest], save: [digest], metadata: { file } }
}

/** Every script a skill ships, with its hash: what a person reviews before granting. */
export const list = async (skillDir: string) =>
  Promise.all(
    (await Array.fromAsync(new Bun.Glob("scripts/**/*").scan({ cwd: skillDir, onlyFiles: true })))
      .sort()
      .map(async (file) => ({ file, hash: await hash(path.join(skillDir, file)) })),
  )
