export * as OrchestrationInvariants from "./invariants.js"

import fs from "fs/promises"
import path from "path"
import { Effect } from "effect"

/**
 * The compiler rules a worker's code must satisfy, read from the project itself: the effective `tsconfig.json` of the
 * package its write scope is in (with its `extends` chain), and how that package already writes relative imports. A
 * worker told these up front writes code that compiles on the first attempt instead of learning them from a failed check.
 * Nothing here is assumed about a particular repository: a project without a tsconfig gets no lines.
 */
export const forScope = (directory: string, writeScope: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    const start = path.resolve(directory, staticPrefix(writeScope[0] ?? "."))
    const tsconfig = await nearest(start, directory, "tsconfig.json")
    if (!tsconfig) return [] as ReadonlyArray<string>
    const options = await compilerOptions(tsconfig, new Set())
    const style = await importStyle(path.dirname(tsconfig), start)
    return rules(options, style, path.relative(directory, tsconfig) || "tsconfig.json")
  }).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>))

type Options = Readonly<Record<string, unknown>>

export const rules = (options: Options, style: "js" | "ts" | "none" | undefined, source: string): ReadonlyArray<string> => {
  const resolution = String(options.moduleResolution ?? options.module ?? "").toLowerCase()
  const lines = [
    options.verbatimModuleSyntax === true
      ? "Import types with `import type` (or an inline `type` modifier): `verbatimModuleSyntax` is on, so a type imported as a value breaks the build."
      : undefined,
    resolution === "node16" || resolution === "nodenext"
      ? `Relative imports need an explicit \`.js\` extension (\`moduleResolution: ${resolution}\`).`
      : style === "js"
        ? "Relative imports in this package end in `.js` (for a `.ts` file); write new ones the same way."
        : style === "ts" && options.allowImportingTsExtensions === true
          ? "Relative imports in this package end in `.ts`; write new ones the same way."
          : style === "none"
            ? "Relative imports in this package have no extension; write new ones the same way."
            : undefined,
    options.noUncheckedIndexedAccess === true
      ? "Indexing an array or record gives `T | undefined` (`noUncheckedIndexedAccess`): handle the missing case instead of asserting it away."
      : undefined,
    options.exactOptionalPropertyTypes === true
      ? "An optional property cannot be given `undefined` explicitly (`exactOptionalPropertyTypes`): leave it out instead."
      : undefined,
    options.strict === true ? "TypeScript `strict` is on: no implicit `any`, and `null`/`undefined` are checked." : undefined,
    options.noUnusedLocals === true ? "Unused locals fail the build (`noUnusedLocals`)." : undefined,
  ].filter((line): line is string => line !== undefined)
  return lines.length === 0 ? [] : [`From ${source}:`, ...lines]
}

/** The directory part of a glob before its first wildcard (`src/pay/*.ts` → `src/pay`). */
const staticPrefix = (glob: string) => {
  const head = glob.split(/[*?[{]/)[0] ?? ""
  return head.endsWith("/") || head === "" ? head || "." : path.dirname(head)
}

/** The closest file of this name from `start` up to and including `root`. */
async function nearest(start: string, root: string, name: string): Promise<string | undefined> {
  const candidate = path.join(start, name)
  if (await Bun.file(candidate).exists()) return candidate
  if (path.relative(root, start) === "" || start === path.dirname(start) || path.relative(root, start).startsWith("..")) return undefined
  return nearest(path.dirname(start), root, name)
}

/** compilerOptions after following `extends` (a path or a package), nearest file winning. */
async function compilerOptions(file: string, seen: Set<string>): Promise<Options> {
  if (seen.has(file)) return {}
  seen.add(file)
  const config = Bun.JSONC.parse(await fs.readFile(file, "utf8")) as { extends?: string | ReadonlyArray<string>; compilerOptions?: Options }
  const parents = config.extends === undefined ? [] : typeof config.extends === "string" ? [config.extends] : config.extends
  const inherited = await Promise.all(
    parents.map(async (spec) => {
      const target = resolveExtends(spec, path.dirname(file))
      return target ? compilerOptions(target, seen).catch(() => ({})) : {}
    }),
  )
  return Object.assign({}, ...inherited, config.compilerOptions ?? {})
}

function resolveExtends(spec: string, from: string): string | undefined {
  if (spec.startsWith(".") || path.isAbsolute(spec)) return path.resolve(from, spec.endsWith(".json") ? spec : `${spec}.json`)
  for (const candidate of [spec, `${spec}/tsconfig.json`, `${spec}.json`]) {
    try {
      return Bun.resolveSync(candidate, from)
    } catch {
      // try the next spelling: packages publish their config under different names
    }
  }
  return undefined
}

/** How the package already writes relative imports, from a sample of its TypeScript files: a clear majority, or nothing. */
async function importStyle(packageDir: string, start: string): Promise<"js" | "ts" | "none" | undefined> {
  const dir = (await fs.stat(start).catch(() => undefined))?.isDirectory() ? start : path.dirname(start)
  const sample = [dir, path.join(packageDir, "src")]
  const files = (
    await Promise.all(
      sample.map(async (folder) =>
        (await fs.readdir(folder).catch(() => [] as string[])).filter((name) => /\.tsx?$/.test(name) && !name.endsWith(".d.ts")).map((name) => path.join(folder, name)),
      ),
    )
  )
    .flat()
    .slice(0, 20)
  const specifiers = (await Promise.all(files.map((file) => fs.readFile(file, "utf8").catch(() => ""))))
    .flatMap((text) => [...text.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/g)].map((match) => match[1]!))
  if (specifiers.length < 3) return undefined
  const share = (test: (spec: string) => boolean) => specifiers.filter(test).length / specifiers.length
  if (share((spec) => spec.endsWith(".js")) >= 0.8) return "js"
  if (share((spec) => /\.tsx?$/.test(spec)) >= 0.8) return "ts"
  if (share((spec) => !/\.[cm]?[jt]sx?$/.test(spec)) >= 0.8) return "none"
  return undefined
}
