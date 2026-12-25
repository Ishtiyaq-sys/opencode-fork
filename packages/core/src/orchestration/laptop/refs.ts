export * as LaptopRefs from "./refs.js"

import { Effect, Schema } from "effect"
import { LaptopAtspi } from "./atspi.js"

/**
 * Semantic element ids for the accessibility tree (feature #6). A snapshot names each element `@e12`; later actions give the
 * id, and a changed UI is detected (`STALE_REF`) and re-found by role and name instead of clicking the wrong thing.
 */

export interface Entry {
  readonly ref: string
  readonly app: string
  readonly path: ReadonlyArray<number>
  readonly role: string
  readonly name: string
  readonly bounds?: LaptopAtspi.Bounds
  readonly states?: ReadonlyArray<string>
  readonly secret?: boolean
}

export interface SnapshotNode {
  readonly key: string
  readonly ref: string
  readonly path: ReadonlyArray<number>
  readonly role: string
  readonly name: string
  readonly statesKey: string
  readonly boundsKey: string
  readonly secret: boolean
  readonly focused: boolean
}

export interface Table {
  readonly counter: number
  readonly entries: ReadonlyMap<string, Entry>
  /** Previous flattened snapshot per app for tree delta diffs (`C4`). */
  readonly previous?: ReadonlyMap<string, ReadonlyMap<string, SnapshotNode>>
}

export const empty: Table = { counter: 0, entries: new Map(), previous: new Map() }

// Layout containers carry no meaning for the model; their children are shown at the parent's depth.
const NOISE: ReadonlySet<string> = new Set(["filler", "panel", "section", "unknown", "redundant object", "layered pane"])

export interface Options {
  /** Most elements listed; the rest are counted, not dumped (a Slack-sized app is never 50k tokens). */
  readonly maxNodes?: number
  /** Force a full snapshot instead of a delta (e.g. after navigation or `STALE_REF`). */
  readonly full?: boolean
}

const flatten = (node: LaptopAtspi.Node, depth: number): ReadonlyArray<{ node: LaptopAtspi.Node; depth: number }> => {
  const quiet = node.name === "" && NOISE.has(node.role)
  return [
    ...(quiet ? [] : [{ node, depth }]),
    ...(node.children ?? []).flatMap((child) => flatten(child, quiet ? depth : depth + 1)),
  ]
}

const stableKey = (node: LaptopAtspi.Node) => `${node.path.join(".")}|${node.role}`
const formatBounds = (bounds?: LaptopAtspi.Bounds) =>
  bounds ? `${bounds.x},${bounds.y},${bounds.width}x${bounds.height}` : ""
const formatStates = (states?: ReadonlyArray<string>) => (states ? [...states].toSorted().join(",") : "")

const formatLine = (item: { readonly ref: string; readonly depth: number; readonly node: LaptopAtspi.Node }) => {
  const expand = item.node.children === undefined && (item.node.count ?? 0) > 0 ? ` [+${item.node.count}]` : ""
  const secret = item.node.secret ? " [secret]" : ""
  const focused = item.node.states?.includes("focused") ? " [focused]" : ""
  // An element's current text, so a typed value can be read back without a screenshot.
  const value = item.node.value && item.node.value !== item.node.name ? ` value=${JSON.stringify(item.node.value)}` : ""
  return `${"  ".repeat(item.depth)}${item.ref} ${item.node.role} "${item.node.name}"${value}${expand}${secret}${focused}`
}

/**
 * Lists a tree as `@eN role "name"` lines, depth-first, up to `maxNodes` elements. A node whose children were not read says
 * `[+n]`; expanding it with its ref reads that subtree next. Returns the new table with every listed element registered.
 */
export const snapshot = (table: Table, app: string, nodes: ReadonlyArray<LaptopAtspi.Node>, options: Options = {}) => {
  const all = nodes.flatMap((node) => flatten(node, 0))
  const shown = all.slice(0, options.maxNodes ?? 80).map((item, index) => ({ ...item, ref: `@e${table.counter + index + 1}` }))
  const hidden = all.length - shown.length
  const lines = shown.map(formatLine)
  const appMap = new Map<string, SnapshotNode>(
    shown.map((item) => {
      const key = stableKey(item.node)
      return [
        key,
        {
          key,
          ref: item.ref,
          path: item.node.path,
          role: item.node.role,
          name: item.node.name,
          statesKey: formatStates(item.node.states),
          boundsKey: formatBounds(item.node.bounds),
          secret: Boolean(item.node.secret),
          focused: Boolean(item.node.states?.includes("focused")),
        },
      ] as const
    }),
  )
  const previous = new Map(table.previous ?? [])
  previous.set(app, appMap)
  return {
    table: {
      counter: table.counter + shown.length,
      entries: new Map([
        ...table.entries,
        ...shown.map(
          (item) =>
            [
              item.ref,
              {
                ref: item.ref,
                app,
                path: item.node.path,
                role: item.node.role,
                name: item.node.name,
                ...(item.node.bounds ? { bounds: item.node.bounds } : {}),
                ...(item.node.states ? { states: item.node.states } : {}),
                ...(item.node.secret ? { secret: true } : {}),
              },
            ] as const,
        ),
      ]),
      previous,
    } satisfies Table,
    text: [...lines, ...(hidden > 0 ? [`… ${hidden} more elements not shown; expand a ref or narrow with find`] : [])].join("\n"),
    hidden,
  }
}

export interface DeltaResult {
  readonly mode: "full" | "delta"
  readonly table: Table
  readonly text: string
  readonly added: ReadonlyArray<SnapshotNode>
  readonly removed: ReadonlyArray<SnapshotNode>
  readonly changed: ReadonlyArray<SnapshotNode>
  readonly focused?: SnapshotNode
  readonly stats: { readonly fullChars: number; readonly outputChars: number }
}

/**
 * Diffs the current accessibility tree against the last snapshot for `app` (`C4`) to send only added, removed,
 * changed, and focused elements. Falls back to a full snapshot on first observation, when `options.full` is true
 * (e.g. after navigation or `STALE_REF`), or if more than 60% of the tree changed.
 */
export const diffSnapshot = (
  table: Table,
  app: string,
  nodes: ReadonlyArray<LaptopAtspi.Node>,
  options: Options = {},
): DeltaResult => {
  const prevApp = options.full ? undefined : table.previous?.get(app)
  const full = snapshot(table, app, nodes, options)
  const nextApp = full.table.previous?.get(app) ?? new Map<string, SnapshotNode>()
  const focused = [...nextApp.values()].find((item) => item.focused)

  if (!prevApp || prevApp.size === 0) {
    return {
      mode: "full",
      table: full.table,
      text: full.text,
      added: [...nextApp.values()],
      removed: [],
      changed: [],
      ...(focused ? { focused } : {}),
      stats: { fullChars: full.text.length, outputChars: full.text.length },
    }
  }

  const reusedEntries = new Map(table.entries)
  let nextCounter = table.counter
  const currentNodes = new Map<string, SnapshotNode>()
  const added: SnapshotNode[] = []
  const changed: SnapshotNode[] = []
  const removed: SnapshotNode[] = []

  const all = nodes.flatMap((node) => flatten(node, 0)).slice(0, options.maxNodes ?? 80)
  for (const item of all) {
    const key = stableKey(item.node)
    const old = prevApp.get(key)
    const ref = old ? old.ref : `@e${++nextCounter}`
    const nextNode: SnapshotNode = {
      key,
      ref,
      path: item.node.path,
      role: item.node.role,
      name: item.node.name,
      statesKey: formatStates(item.node.states),
      boundsKey: formatBounds(item.node.bounds),
      secret: Boolean(item.node.secret),
      focused: Boolean(item.node.states?.includes("focused")),
    }
    currentNodes.set(key, nextNode)
    reusedEntries.set(ref, {
      ref,
      app,
      path: item.node.path,
      role: item.node.role,
      name: item.node.name,
      ...(item.node.bounds ? { bounds: item.node.bounds } : {}),
      ...(item.node.states ? { states: item.node.states } : {}),
      ...(item.node.secret ? { secret: true } : {}),
    })
    if (!old) {
      added.push(nextNode)
    } else if (old.name !== nextNode.name || old.statesKey !== nextNode.statesKey || old.boundsKey !== nextNode.boundsKey) {
      changed.push(nextNode)
    }
  }

  for (const [key, old] of prevApp) {
    if (!currentNodes.has(key)) removed.push(old)
  }

  // Major navigation (most nodes replaced): fall back to full snapshot so the model never loses context.
  const churn = added.length + removed.length
  if (churn > Math.max(prevApp.size, currentNodes.size) * 0.6 && currentNodes.size > 4) {
    return {
      mode: "full",
      table: full.table,
      text: full.text,
      added,
      removed,
      changed,
      ...(focused ? { focused } : {}),
      stats: { fullChars: full.text.length, outputChars: full.text.length },
    }
  }

  const nextPrev = new Map(table.previous ?? [])
  nextPrev.set(app, currentNodes)
  const deltaTable: Table = { counter: nextCounter, entries: reusedEntries, previous: nextPrev }
  const currentFocused = [...currentNodes.values()].find((item) => item.focused)

  const lines = [
    `[delta ${app}: +${added.length} -${removed.length} ~${changed.length}]`,
    ...(currentFocused ? [`focused: ${currentFocused.ref} ${currentFocused.role} "${currentFocused.name}"`] : []),
    ...added.map((item) => `+ ${item.ref} ${item.role} "${item.name}"${item.secret ? " [secret]" : ""}`),
    ...changed.map((item) => `~ ${item.ref} ${item.role} "${item.name}"${item.statesKey ? ` (${item.statesKey})` : ""}`),
    ...removed.map((item) => `- ${item.ref} ${item.role} "${item.name}"`),
  ]
  const text = lines.join("\n")

  return {
    mode: "delta",
    table: deltaTable,
    text,
    added,
    removed,
    changed,
    ...(currentFocused ? { focused: currentFocused } : {}),
    stats: { fullChars: full.text.length, outputChars: text.length },
  }
}

export const lookup = (table: Table, ref: string) => table.entries.get(ref.startsWith("@") ? ref : `@${ref}`)

/** Returns the logical click centre of a registered `@e` ref from its accessibility bounds (`B6`). */
export const centerOf = (table: Table, ref: string) => {
  const entry = lookup(table, ref)
  return entry?.bounds ? LaptopAtspi.centerOf(entry) : undefined
}

export class StaleRef extends Schema.TaggedError<StaleRef>()("LaptopRefs.StaleRef", { message: Schema.String }) {}

/**
 * Re-validates an entry against the live UI. The same role and name at the same path is fine. If the UI shifted, the element
 * is re-found by role and name in a fresh tree (`refreshed`); if it is gone, the ref is stale.
 */
export const revalidate = (entry: Entry) =>
  Effect.gen(function* () {
    const live = yield* LaptopAtspi.at(entry.path)
    if (live && live.role === entry.role && live.name === entry.name) return { entry, refreshed: false }
    const found = LaptopAtspi.find(yield* LaptopAtspi.tree(entry.app), entry.role, entry.name)
    if (!found)
      return yield* new StaleRef({ message: `STALE_REF ${entry.ref}: ${entry.role} "${entry.name}" is gone; take a new snapshot` })
    return { entry: { ...entry, path: found.path }, refreshed: true }
  })
