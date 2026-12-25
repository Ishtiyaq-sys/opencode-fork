import path from "path"
import { Glob } from "bun"

/** Production sources by repo-relative path, whole-line comments removed, so a mention in prose is not a wire. */
export const sources = async (root: string, patterns: ReadonlyArray<string>) => {
  const files = (await Promise.all(patterns.map((pattern) => Array.fromAsync(new Glob(pattern).scan({ cwd: root }))))).flat()
  return new Map(
    await Promise.all(
      files
        .filter((file) => !/\.test\.|\.d\.ts$|\/generated\//.test(file))
        .map(async (file) => [file.replaceAll("\\", "/"), (await Bun.file(path.join(root, file)).text()).replace(/^\s*\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "")] as const),
    ),
  )
}

export type Sources = ReadonlyMap<string, string>

const some = (files: Sources, test: (text: string, file: string) => boolean) => [...files].some(([file, text]) => test(text, file))

/** Event definitions (`HarnessEvent.<name>`) that no production file publishes. */
export const unpublished = (files: Sources, namespace: string, names: ReadonlyArray<string>) =>
  names.filter((name) => !some(files, (text) => new RegExp(`publish\\(\\s*${namespace}\\.${name}\\b`).test(text)))

/** The forms in which this codebase reads a flag; a bare mention (`budget`, `todo` are ordinary words) is not a read. */
const READS = (key: string) =>
  new RegExp(`(?:enabled|flag|flagged|on|has)\\w*\\(\\s*["']${key}["']|\\bflags?[?]?:\\s*["']${key}["']|\\.${key}\\.enabled|\\bflags\\(\\)[?.]*\\.${key}\\b`, "i")

/** Flags no production file reads. */
export const unread = (files: Sources, keys: ReadonlyArray<string>) =>
  keys.filter((key) => !some(files, (text, file) => !file.endsWith("config/flag.ts") && READS(key).test(text)))

/** Modules under `directory` that no other production file imports. */
export const unimported = (files: Sources, directory: string) => {
  const imported = new Set(
    [...files].flatMap(([file, text]) =>
      [...text.matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)]
        .map((match) => path.posix.join(path.posix.dirname(file), match[1]!).replace(/\.js$/, ".ts"))
        .filter((target) => target !== file),
    ),
  )
  return [...files.keys()].filter((file) => file.startsWith(directory) && !imported.has(file)).toSorted()
}
