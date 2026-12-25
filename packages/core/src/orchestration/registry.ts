export * as OrchestrationRegistry from "./registry.js"

import { Context, Effect, Layer, Option, Schema } from "effect"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Orchestration } from "@opencode/schema/orchestration"
import { optional } from "@opencode/schema/schema"
import { Flag } from "../flag.js"

export class ParseError extends Schema.TaggedError<ParseError>()("OrchestrationRegistry.ParseError", {
  line: Schema.Int,
  message: Schema.String,
}) {}

export class IntegrityError extends Schema.TaggedError<IntegrityError>()("OrchestrationRegistry.IntegrityError", {
  id: optional(Orchestration.NodeID),
  message: Schema.String,
}) {}

export class FlagDisabledError extends Schema.TaggedError<FlagDisabledError>()(
  "OrchestrationRegistry.FlagDisabledError",
  {
    key: Schema.Literal("orchestration"),
  },
) {}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("OrchestrationRegistry.NotFoundError", {
  id: Orchestration.NodeID,
}) {}

export interface Registry {
  readonly size: number
  readonly root: Orchestration.NodeID
  readonly maxDepth: number
  readonly get: (id: Orchestration.NodeID) => Effect.Effect<Orchestration.Node, NotFoundError>
  readonly children: (id: Orchestration.NodeID) => Effect.Effect<ReadonlyArray<Orchestration.Node>, NotFoundError>
  readonly byKind: (kind: Orchestration.Kind) => ReadonlyArray<Orchestration.Node>
  readonly byTemplate: (template: Orchestration.Template) => ReadonlyArray<Orchestration.Node>
}

export const parse = (text: string): Effect.Effect<Registry, ParseError | IntegrityError> => {
  const parsed = parseRows(text)
  if (parsed instanceof ParseError) return Effect.fail(parsed)
  const built = buildRegistry(parsed)
  if (built instanceof IntegrityError) return Effect.fail(built)
  return Effect.succeed(built)
}

export interface Interface {
  readonly load: (text: string) => Effect.Effect<Registry, ParseError | IntegrityError | FlagDisabledError>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/OrchestrationRegistry") {}

export const layer: Layer.Layer<Service, never, Flag.Service> = Layer.effect(
  Service,
  Effect.gen(function* () {
    const flags = yield* Flag.Service
    return Service.of({
      load: (text) =>
        Effect.gen(function* () {
          const isEnabled = yield* flags.enabled("orchestration")
          if (!isEnabled) return yield* new FlagDisabledError({ key: "orchestration" })
          return yield* parse(text)
        }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Flag.node],
})

const HEADER = "id\tname\ttype\tlevel\tparent\tdetail"
const GATE_MARKER = "Gate: "

const KIND_BY_TYPE: Record<string, Orchestration.Kind> = {
  root: "root",
  "major-group lead": "major-group-lead",
  "minor-group lead": "minor-group-lead",
  "broad-occupation lead": "broad-occupation-lead",
  "occupation agent": "occupation-agent",
  "general work-activity specialist": "general-activity",
  "intermediate work-activity specialist": "intermediate-activity",
  "detailed work-activity specialist": "detailed-activity",
  "engine role": "engine-role",
  "extension lead": "extension-lead",
  "extension agent": "extension-agent",
  verifier: "verifier",
}

const TEMPLATE_BY_KIND: Record<Orchestration.Kind, Orchestration.Template> = {
  root: "root",
  "major-group-lead": "lead",
  "minor-group-lead": "lead",
  "broad-occupation-lead": "lead",
  "extension-lead": "lead",
  "occupation-agent": "worker",
  "general-activity": "worker",
  "intermediate-activity": "worker",
  "detailed-activity": "worker",
  "extension-agent": "worker",
  verifier: "verifier",
  "engine-role": "engine",
}

const decodeNodeID = Schema.decodeUnknownOption(Orchestration.NodeID)
const decodeLevel = Schema.decodeUnknownOption(Orchestration.Level)

function parseRows(text: string): ReadonlyArray<Orchestration.Row> | ParseError {
  const rawLines = text.split("\n")
  const lines = rawLines.at(-1) === "" ? rawLines.slice(0, -1) : rawLines
  if (lines[0] !== HEADER) {
    return new ParseError({ line: 1, message: "Invalid or missing registry TSV header" })
  }

  return lines.slice(1).reduce<Orchestration.Row[] | ParseError>((acc, rawLine, index) => {
    if (acc instanceof ParseError) return acc
    const line = index + 2
    if (rawLine.includes("\r")) {
      return new ParseError({ line, message: "Carriage return is not allowed in registry TSV" })
    }
    const fields = rawLine.split("\t")
    if (fields.length !== 6) {
      return new ParseError({ line, message: `Expected 6 tab-separated columns, got ${fields.length}` })
    }
    if (fields.some((field) => field.trim().length === 0)) {
      return new ParseError({ line, message: "Registry TSV columns must not be blank" })
    }
    const idOption = decodeNodeID(fields[0])
    if (Option.isNone(idOption)) {
      return new ParseError({ line, message: "Invalid node ID" })
    }
    if (!Object.hasOwn(KIND_BY_TYPE, fields[2])) {
      return new ParseError({ line, message: `Unknown registry type: ${fields[2]}` })
    }
    const levelOption = decodeLevel(fields[3])
    if (Option.isNone(levelOption)) {
      return new ParseError({ line, message: `Unknown registry level: ${fields[3]}` })
    }
    const parentRaw = fields[4]
    const parentOption = parentRaw === "none" ? Option.none<Orchestration.NodeID>() : decodeNodeID(parentRaw)
    if (parentRaw !== "none" && Option.isNone(parentOption)) {
      return new ParseError({ line, message: "Invalid parent node ID" })
    }
    const detail = fields[5]
    const gateIndex = detail.indexOf(GATE_MARKER)
    const gateText = gateIndex >= 0 ? detail.slice(gateIndex + GATE_MARKER.length).trim() : ""
    acc.push({
      id: idOption.value,
      name: fields[1],
      kind: KIND_BY_TYPE[fields[2]],
      level: levelOption.value,
      ...(Option.isSome(parentOption) ? { parent: parentOption.value } : {}),
      detail,
      ...(gateText.length > 0 ? { gate: gateText } : {}),
    })
    return acc
  }, [])
}

function buildRegistry(rows: ReadonlyArray<Orchestration.Row>): Registry | IntegrityError {
  const seenIds = new Set<Orchestration.NodeID>()
  const duplicate = rows.find((row) => {
    if (seenIds.has(row.id)) return true
    seenIds.add(row.id)
    return false
  })
  if (duplicate) {
    return new IntegrityError({ id: duplicate.id, message: `Duplicate node ID: ${duplicate.id}` })
  }

  const roots = rows.filter((row) => row.parent === undefined)
  if (roots.length === 0) {
    return new IntegrityError({ message: "Registry must contain a root node" })
  }
  if (roots.length > 1) {
    return new IntegrityError({ id: roots[1].id, message: `Multiple root nodes found: ${roots[1].id}` })
  }
  const rootRow = roots[0]
  if (rootRow.kind !== "root") {
    return new IntegrityError({ id: rootRow.id, message: `Root node ${rootRow.id} must have kind 'root'` })
  }

  const byId = new Map<Orchestration.NodeID, Orchestration.Row>(rows.map((row) => [row.id, row]))
  const orphan = rows.find((row) => row.parent !== undefined && !byId.has(row.parent))
  if (orphan) {
    return new IntegrityError({
      id: orphan.id,
      message: `Unresolved parent ${orphan.parent} for node ${orphan.id}`,
    })
  }

  const childIdsByParent = rows.reduce((map, row) => {
    if (row.parent === undefined) return map
    const existing = map.get(row.parent)
    if (existing) {
      existing.push(row.id)
      return map
    }
    map.set(row.parent, [row.id])
    return map
  }, new Map<Orchestration.NodeID, Orchestration.NodeID[]>())

  const pathsById = rows.reduce<Map<Orchestration.NodeID, ReadonlyArray<Orchestration.NodeID>> | IntegrityError>(
    (acc, row) => {
      if (acc instanceof IntegrityError) return acc
      const resolved = resolvePath(byId, row, new Set())
      if (resolved instanceof IntegrityError) return resolved
      acc.set(row.id, resolved)
      return acc
    },
    new Map(),
  )
  if (pathsById instanceof IntegrityError) return pathsById

  const nodes = rows.map((row): Orchestration.Node => {
    const path = pathsById.get(row.id) ?? [row.id]
    const children = childIdsByParent.get(row.id) ?? []
    return {
      ...row,
      template: TEMPLATE_BY_KIND[row.kind],
      path: [...path],
      children: [...children],
    }
  })

  const nodesById = new Map<Orchestration.NodeID, Orchestration.Node>(nodes.map((item) => [item.id, item]))
  const childrenById = new Map<Orchestration.NodeID, ReadonlyArray<Orchestration.Node>>(
    nodes.map((item) => [
      item.id,
      item.children.flatMap((childId) => {
        const child = nodesById.get(childId)
        return child ? [child] : []
      }),
    ]),
  )
  const nodesByKind = nodes.reduce((map, item) => {
    const bucket = map.get(item.kind)
    if (bucket) {
      bucket.push(item)
      return map
    }
    map.set(item.kind, [item])
    return map
  }, new Map<Orchestration.Kind, Orchestration.Node[]>())

  const nodesByTemplate = nodes.reduce((map, item) => {
    const bucket = map.get(item.template)
    if (bucket) {
      bucket.push(item)
      return map
    }
    map.set(item.template, [item])
    return map
  }, new Map<Orchestration.Template, Orchestration.Node[]>())

  const maxDepth = nodes.reduce((max, item) => Math.max(max, item.path.length - 1), 0)

  return {
    size: nodes.length,
    root: rootRow.id,
    maxDepth,
    get: (id) => {
      const found = nodesById.get(id)
      if (!found) return Effect.fail(new NotFoundError({ id }))
      return Effect.succeed(found)
    },
    children: (id) => {
      const found = childrenById.get(id)
      if (!found) return Effect.fail(new NotFoundError({ id }))
      return Effect.succeed(found)
    },
    byKind: (kind) => nodesByKind.get(kind) ?? [],
    byTemplate: (template) => nodesByTemplate.get(template) ?? [],
  }
}

function resolvePath(
  byId: ReadonlyMap<Orchestration.NodeID, Orchestration.Row>,
  current: Orchestration.Row,
  seen: ReadonlySet<Orchestration.NodeID>,
): ReadonlyArray<Orchestration.NodeID> | IntegrityError {
  if (seen.has(current.id)) {
    return new IntegrityError({ id: current.id, message: `Cycle detected involving node ${current.id}` })
  }
  if (current.parent === undefined) return [current.id]
  const parent = byId.get(current.parent)
  if (!parent) {
    return new IntegrityError({ id: current.id, message: `Unresolved parent ${current.parent} for node ${current.id}` })
  }
  const nextSeen = new Set(seen)
  nextSeen.add(current.id)
  const prefix = resolvePath(byId, parent, nextSeen)
  if (prefix instanceof IntegrityError) return prefix
  return [...prefix, current.id]
}
