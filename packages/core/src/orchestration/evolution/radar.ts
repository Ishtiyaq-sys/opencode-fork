export * as EvolutionRadar from "./radar.js"

import { Effect, Option, Schema } from "effect"
import { EvolutionFingerprint } from "./fingerprint.js"
import type { EvolutionScout } from "./scout.js"

/**
 * The tech radar (`H1.3.3`, Pillar 3): a read-only scan of what the stack runs on against what is now available, drafted as
 * upgrade proposals with the expected impact. It reads public version numbers and the local model catalog; nothing it reads
 * is ever executed or put into a prompt as an instruction.
 */

export interface Dependency {
  readonly name: string
  readonly current: string
}

const PackageJson = Schema.Struct({
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
})
const decodePackage = Schema.decodeUnknownOption(Schema.fromJsonString(PackageJson))

const SAFE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/

/** Dependencies with a concrete version; `catalog:`, `workspace:` and ranges without a number are skipped. */
export const dependencies = (packageJson: string): ReadonlyArray<Dependency> => {
  const parsed = decodePackage(packageJson)
  if (Option.isNone(parsed)) return []
  return Object.entries({ ...parsed.value.dependencies, ...parsed.value.devDependencies }).flatMap(([name, range]) => {
    const version = /(\d+\.\d+\.\d+(?:-[\w.]+)?)/.exec(range)?.[1]
    return version && SAFE_NAME.test(name) ? [{ name, current: version }] : []
  })
}

const numbers = (version: string) => version.split("-")[0]!.split(".").map(Number)

/** How far `latest` is ahead of `current`; prereleases are never "latest". */
export const gap = (current: string, latest: string) => {
  if (latest.includes("-")) return undefined
  const [a, b] = [numbers(current), numbers(latest)]
  if ((b[0] ?? 0) > (a[0] ?? 0)) return "major" as const
  if ((b[0] ?? 0) === (a[0] ?? 0) && (b[1] ?? 0) > (a[1] ?? 0)) return "minor" as const
  if ((b[0] ?? 0) === (a[0] ?? 0) && (b[1] ?? 0) === (a[1] ?? 0) && (b[2] ?? 0) > (a[2] ?? 0)) return "patch" as const
  return undefined
}

const decodeLatest = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ version: Schema.String })))

/** The newest published version from an npm-compatible registry. */
export const registryLatest = (name: string, registry = "https://registry.npmjs.org") =>
  Effect.tryPromise(async () => {
    const response = await fetch(`${registry}/${name.replace("/", "%2F")}/latest`, { signal: AbortSignal.timeout(10_000) })
    return response.ok ? Option.getOrUndefined(decodeLatest(await response.text()))?.version : undefined
  }).pipe(Effect.orElseSucceed(() => undefined))

/** Proposals for the watched packages that are behind. A major bump is high risk; patches and minors are low. */
export const packageProposals = (
  deps: ReadonlyArray<Dependency>,
  watch: ReadonlyArray<string>,
  latestOf: (name: string) => Effect.Effect<string | undefined>,
) =>
  Effect.forEach(
    deps.filter((dep) => watch.includes(dep.name)),
    (dep) =>
      latestOf(dep.name).pipe(
        Effect.map((latest): ReadonlyArray<EvolutionScout.Proposal> => {
          const behind = latest ? gap(dep.current, latest) : undefined
          if (!latest || !behind) return []
          return [
            {
              id: `radar-${dep.name}-${latest}`,
              trigger: "radar",
              title: `Update ${dep.name} ${dep.current} → ${latest} (${behind})`,
              goal: `Update the dependency ${dep.name} from ${dep.current} to ${latest}, read its changelog for breaking changes, adjust usage, and keep typecheck and tests green.`,
              risk: behind === "major" ? "high" : "low",
              evidence: [`${dep.name} ${latest} is published; this harness uses ${dep.current}`],
              fingerprint: EvolutionFingerprint.goalFingerprint(`update dependency ${dep.name} ${latest}`),
            },
          ]
        }),
      ),
  ).pipe(Effect.map((lists) => lists.flat()))

export interface CatalogModel {
  readonly providerID: string
  readonly id: string
  /** Dollars per million tokens. */
  readonly input: number
  readonly output: number
  readonly context: number
}

/** A blended price per million tokens, weighting input three to one over output as typical agent traffic does. */
export const blended = (model: Pick<CatalogModel, "input" | "output">) => (model.input * 3 + model.output) / 4

/**
 * For each tier's current model, finds an available one that is at least `minSaving` cheaper with no less context, and
 * proposes trying it. A proposal is only a hypothesis; the frozen vault decides whether it is actually as good.
 */
export const modelProposals = (
  current: ReadonlyArray<{ readonly tier: string; readonly model: CatalogModel }>,
  catalog: ReadonlyArray<CatalogModel>,
  minSaving = 0.2,
): ReadonlyArray<EvolutionScout.Proposal> =>
  current.flatMap(({ tier, model }) => {
    const price = blended(model)
    const better = catalog
      .filter((item) => item.id !== model.id && item.context >= model.context && blended(item) > 0 && blended(item) <= price * (1 - minSaving))
      .toSorted((a, b) => blended(a) - blended(b))[0]
    if (!better) return []
    const saving = Math.round((1 - blended(better) / price) * 100)
    return [
      {
        id: `radar-model-${tier}-${better.id}`,
        trigger: "radar" as const,
        title: `Try ${better.providerID}/${better.id} for the ${tier} tier (~${saving}% cheaper)`,
        goal: `Switch the ${tier} tier from ${model.providerID}/${model.id} to ${better.providerID}/${better.id}, then run the frozen vault and keep it only if the score is not lower.`,
        risk: "low" as const,
        evidence: [`${better.id}: $${blended(better).toFixed(2)}/M blended vs ${model.id}: $${price.toFixed(2)}/M`],
        fingerprint: EvolutionFingerprint.goalFingerprint(`switch ${tier} tier model ${better.id}`),
      },
    ]
  })

// ---- the catalog and pricing ingestor (`H1.1.2`) -----------------------------------------------------------------------------

export type Snapshot = Readonly<Record<string, { readonly input: number; readonly output: number; readonly context: number }>>

export const snapshotOf = (catalog: ReadonlyArray<CatalogModel>): Snapshot =>
  Object.fromEntries(catalog.map((model) => [`${model.providerID}/${model.id}`, { input: model.input, output: model.output, context: model.context }]))

const decodeSnapshot = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Struct({ input: Schema.Number, output: Schema.Number, context: Schema.Number }))),
)

export const parseSnapshot = (text: string): Snapshot => Option.getOrElse(decodeSnapshot(text), () => ({}))

export interface Change {
  readonly model: string
  readonly kind: "added" | "removed" | "cheaper" | "dearer"
  readonly detail: string
}

/** What changed in the catalog since the last scan: new and removed models, and prices that moved by at least `threshold`. */
export const diffSnapshots = (previous: Snapshot, current: Snapshot, threshold = 0.1): ReadonlyArray<Change> => {
  const price = (entry: { input: number; output: number }) => (entry.input * 3 + entry.output) / 4
  return [
    ...Object.keys(current).filter((key) => !(key in previous)).map((model): Change => ({ model, kind: "added", detail: `$${price(current[model]!).toFixed(2)}/M blended, ${current[model]!.context} context` })),
    ...Object.keys(previous).filter((key) => !(key in current)).map((model): Change => ({ model, kind: "removed", detail: "no longer available" })),
    ...Object.keys(current).flatMap((model): ReadonlyArray<Change> => {
      const before = previous[model]
      if (!before || price(before) === 0) return []
      const move = price(current[model]!) / price(before) - 1
      if (Math.abs(move) < threshold) return []
      return [{ model, kind: move < 0 ? "cheaper" : "dearer", detail: `${before.input}/${before.output} → ${current[model]!.input}/${current[model]!.output} (${move > 0 ? "+" : ""}${Math.round(move * 100)}%)` }]
    }),
  ]
}

/** A tier's model that vanished or got dearer is worth acting on; everything else is information. */
export const changeProposals = (
  tiers: ReadonlyArray<{ readonly tier: string; readonly model: CatalogModel }>,
  changes: ReadonlyArray<Change>,
): ReadonlyArray<EvolutionScout.Proposal> =>
  tiers.flatMap(({ tier, model }) =>
    changes
      .filter((change) => change.model === `${model.providerID}/${model.id}` && (change.kind === "removed" || change.kind === "dearer"))
      .map((change) => ({
        id: `radar-change-${tier}-${change.kind}-${model.id}`,
        trigger: "radar" as const,
        title: change.kind === "removed" ? `The ${tier} tier's model ${model.id} is no longer available` : `The ${tier} tier's model ${model.id} got more expensive`,
        goal: `The ${tier} tier uses ${model.providerID}/${model.id}, which ${change.kind === "removed" ? "has been removed from the catalog" : `changed price: ${change.detail}`}. Pick the best replacement from the catalog, switch the tier, and keep it only if the frozen vault score is not lower.`,
        risk: "low" as const,
        evidence: [change.detail],
        fingerprint: EvolutionFingerprint.goalFingerprint(`tier ${tier} model ${model.id} ${change.kind}`),
      })),
  )
