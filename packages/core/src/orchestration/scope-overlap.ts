export * as ScopeOverlap from "./scope-overlap.js"

/**
 * `CH-86`: two live runs in one repository whose write scopes can reach the same file will overwrite each other. Scopes are
 * root-relative globs, so two overlap when the literal directory prefix of one is a prefix of the other's. Conservative on
 * purpose: it warns, it never refuses.
 */
const prefix = (glob: string) => glob.replace(/^\.\//, "").split(/[*?[{]/)[0]

const overlaps = (a: string, b: string) => {
  const [x, y] = [prefix(a), prefix(b)]
  return x.startsWith(y) || y.startsWith(x)
}

/** The extension a glob's last segment pins down (`src/*.ts`, `a/b.md`), if it pins one. */
const extension = (glob: string) => /\.(\w+)$/.exec(glob.split("/").at(-1) ?? "")?.[1]

/**
 * Whether two globs can name the same file, for a refusal rather than a warning: the `overlaps` prefix test, except that globs
 * which pin different extensions (`src/*.ts` and `src/*.md`) are disjoint.
 */
export const touches = (a: string, b: string) => {
  const [x, y] = [extension(a), extension(b)]
  return overlaps(a, b) && (x === undefined || y === undefined || x === y)
}

export interface Live {
  readonly directory: string
  readonly mission: string
  readonly scope: ReadonlyArray<string>
}

/** The live runs in `directory` whose scope can touch the same files as `scope`. A read-only scope never conflicts. */
export const conflicts = (live: ReadonlyArray<Live>, directory: string, scope: ReadonlyArray<string>) =>
  live.filter((run) => run.directory === directory && run.scope.some((a) => scope.some((b) => overlaps(a, b))))

export const notice = (found: ReadonlyArray<Live>) =>
  found.length === 0
    ? ""
    : `\nConflict: ${found.length} other run(s) in this repository can write the same files (${found.map((run) => `"${run.mission.slice(0, 60)}" on ${run.scope.join(", ")}`).join("; ")}). Check that their changes still hold.`
