export * as ShellConsequence from "./consequence.js"

import { ShellConsequence as Schema } from "@opencode/schema/shell-consequence"

const RANK = { low: 0, medium: 1, high: 2 } as const
const worst = (items: ReadonlyArray<Schema.Risk>) => items.reduce<Schema.Risk>((a, b) => (RANK[b] > RANK[a] ? b : a), "low")

type Step = { readonly words: string; readonly risk: Schema.Risk; readonly undo: Schema.Undo }

const READ_ONLY = new Set(["ls", "cat", "head", "tail", "grep", "rg", "find", "pwd", "echo", "which", "wc", "diff", "stat", "file", "tree", "env", "printf", "true", "false", "test", "sort", "uniq", "cut", "less", "more", "date", "whoami", "ps"])
const GIT_READ = new Set(["status", "log", "diff", "show", "branch", "remote", "blame", "ls-files", "rev-parse", "describe", "config"])

const wordsOf = (command: string) => command.match(/"[^"]*"|'[^']*'|\S+/g)?.map((word) => word.replace(/^["']|["']$/g, "")) ?? []
const operands = (words: ReadonlyArray<string>) => words.slice(1).filter((word) => !word.startsWith("-"))
const joined = (items: ReadonlyArray<string>) => (items.length === 0 ? "what it names" : items.slice(0, 3).join(", ") + (items.length > 3 ? ` and ${items.length - 3} more` : ""))

/** One simple command in plain words. A program it does not know is medium risk and cannot be assumed undoable. */
const step = (command: string): Step => {
  const words = wordsOf(command)
  const program = (words[0] ?? "").replace(/^.*\//, "")
  const args = operands(words)
  const flags = words.slice(1).filter((word) => word.startsWith("-")).join("")
  const sub = args[0] ?? ""
  const redirect = words.findIndex((word) => /^\d?>>?$/.test(word))
  if (redirect >= 0) return { words: `Writes the output of ${program} to ${words[redirect + 1] ?? "a file"}`, risk: "medium", undo: "none" }
  if (program === "sudo" || program === "doas") return { words: `Runs ${words.slice(1).join(" ") || "a command"} as an administrator`, risk: "high", undo: "none" }
  if (program === "rm" || program === "unlink" || program === "rmdir" || program === "shred")
    return { words: `Deletes ${joined(args)}${/r/.test(flags) ? " and everything inside" : ""}`, risk: "high", undo: "none" }
  if (program === "mv") return { words: `Moves ${joined(args.slice(0, -1))} to ${args.at(-1) ?? "a new place"}`, risk: "medium", undo: "none" }
  if (program === "cp") return { words: `Copies ${joined(args.slice(0, -1))} to ${args.at(-1) ?? "a new place"}, replacing what is there`, risk: "medium", undo: "none" }
  if (program === "mkdir" || program === "touch") return { words: `Creates ${joined(args)}`, risk: "low", undo: "none" }
  if (program === "chmod" || program === "chown" || program === "chgrp") return { words: `Changes who may use ${joined(args.slice(1))}`, risk: "medium", undo: "none" }
  if (program === "kill" || program === "killall" || program === "pkill") return { words: `Stops ${joined(args)}`, risk: "medium", undo: "none" }
  if (program === "sed" && /i/.test(flags)) return { words: `Edits ${joined(args.slice(1))} in place`, risk: "medium", undo: "none" }
  if (program === "curl" || program === "wget") return { words: `Downloads from ${args.find((arg) => /^https?:/.test(arg)) ?? "the network"}`, risk: "medium", undo: "none" }
  if (program === "git") {
    if (GIT_READ.has(sub)) return { words: `Reads git ${sub}`, risk: "low", undo: "nothing-changes" }
    if (sub === "push") return { words: `Publishes commits to ${args[1] ?? "the remote"}${/f/.test(flags) ? " and overwrites what is there" : ""}`, risk: "high", undo: "none" }
    if (sub === "reset" && /hard/.test(command)) return { words: "Throws away uncommitted changes", risk: "high", undo: "none" }
    if (sub === "clean") return { words: "Deletes files git does not track", risk: "high", undo: "none" }
    if (sub === "checkout" || sub === "restore" || sub === "switch") return { words: `Changes files or branch with git ${sub}`, risk: "medium", undo: "git" }
    return { words: `Changes the repository with git ${sub || "a command"}`, risk: "low", undo: "git" }
  }
  if (["npm", "pnpm", "yarn", "bun", "pip", "pip3", "cargo", "brew", "apt", "apt-get"].includes(program) && /^(install|add|i|remove|uninstall|update|upgrade)$/.test(sub))
    return { words: `${/^(remove|uninstall)$/.test(sub) ? "Removes" : "Installs or updates"} packages with ${program}`, risk: "medium", undo: "none" }
  if (READ_ONLY.has(program)) return { words: `Reads or lists ${joined(args)}`, risk: "low", undo: "nothing-changes" }
  return { words: `Runs ${program || "a command"}`, risk: "medium", undo: "none" }
}

/** Plain-words consequence of the simple commands a shell line was split into. */
export const describe = (commands: ReadonlyArray<string>): Schema.Info => {
  const steps = commands.map(step)
  const touching = commands.flatMap((command) => operands(wordsOf(command)).filter((word) => /[/.~]/.test(word) && !/^https?:/.test(word)))
  const changes = steps.filter((item) => item.undo !== "nothing-changes")
  return {
    steps: steps.map((item) => ({ words: item.words, risk: item.risk })),
    paths: [...new Set(touching)].slice(0, 8),
    undo: changes.length === 0 ? "nothing-changes" : changes.every((item) => item.undo === "git") ? "git" : "none",
    risk: worst(steps.map((item) => item.risk)),
  }
}
