export * as OrchestrationSvg from "./svg.js"

import type { OrchestrationLedger } from "./ledger.js"

const BOX_WIDTH = 240
const BOX_HEIGHT = 48
const COLUMN = BOX_WIDTH + 60
const ROW = BOX_HEIGHT + 16
const MARGIN = 16

// Fixed colors keep the export identical across machines and themes; the TUI uses theme tokens instead.
const OUTCOME_COLOR: Readonly<Record<string, string>> = {
  passed: "#2f855a",
  failed: "#c53030",
  escalated: "#b7791f",
  running: "#4a5568",
}

interface Placed {
  readonly row: OrchestrationLedger.NodeRow
  readonly depth: number
  readonly line: number
}

/**
 * Renders one run as a left-to-right tree (`H3.2.3` export): one box per worker or lead, in start order, linked to the
 * node that delegated it. Output depends only on the manifest, so two renders of the same run are byte-identical.
 */
export const render = (manifest: {
  readonly run: OrchestrationLedger.RunRow
  readonly nodes: ReadonlyArray<OrchestrationLedger.NodeRow>
}): string => {
  const ordered = manifest.nodes.toSorted((a, b) =>
    a.time_created !== b.time_created ? a.time_created - b.time_created : a.session_id < b.session_id ? -1 : 1,
  )
  const ids = new Set(ordered.map((row) => row.session_id))
  const childrenOf = (parent: string) => ordered.filter((row) => row.parent_session_id === parent)
  const roots = ordered.filter((row) => !ids.has(row.parent_session_id))
  const placed = roots.reduce<ReadonlyArray<Placed>>((acc, root) => [...acc, ...place(root, 0, acc.length)], [])

  function place(row: OrchestrationLedger.NodeRow, depth: number, line: number): ReadonlyArray<Placed> {
    return childrenOf(row.session_id).reduce<ReadonlyArray<Placed>>(
      (acc, child) => [...acc, ...place(child, depth + 1, line + acc.length)],
      [{ row, depth, line }],
    )
  }

  const position = new Map(placed.map((item) => [item.row.session_id, item]))
  const width = MARGIN * 2 + (Math.max(0, ...placed.map((item) => item.depth)) + 1) * COLUMN - (COLUMN - BOX_WIDTH)
  const height = MARGIN * 2 + Math.max(1, placed.length) * ROW + ROW
  const x = (item: Placed) => MARGIN + item.depth * COLUMN
  const y = (item: Placed) => MARGIN + ROW + item.line * ROW

  const edges = placed.flatMap((item) => {
    const parent = position.get(item.row.parent_session_id)
    if (!parent) return []
    return [
      `<path d="M${x(parent) + BOX_WIDTH} ${y(parent) + BOX_HEIGHT / 2} H${x(item) - 20} V${y(item) + BOX_HEIGHT / 2} H${x(item)}" fill="none" stroke="#718096" stroke-width="1.5"/>`,
    ]
  })
  const boxes = placed.map((item) => {
    const outcome = item.row.outcome ?? "running"
    const color = OUTCOME_COLOR[outcome] ?? OUTCOME_COLOR.running
    return [
      `<g>`,
      `<rect x="${x(item)}" y="${y(item)}" width="${BOX_WIDTH}" height="${BOX_HEIGHT}" rx="6" fill="#ffffff" stroke="${color}" stroke-width="2"/>`,
      `<text x="${x(item) + 10}" y="${y(item) + 19}" font-family="monospace" font-size="13" fill="#1a202c">${escape(item.row.node_id)}</text>`,
      `<text x="${x(item) + 10}" y="${y(item) + 37}" font-family="monospace" font-size="11" fill="${color}">${escape(`${item.row.template} · ${item.row.tier} · ${outcome}`)}</text>`,
      `</g>`,
    ].join("")
  })
  const title = `${manifest.run.route} run · ${manifest.run.outcome ?? "running"}${manifest.run.reason ? ` (${manifest.run.reason})` : ""}`
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="#f7fafc"/>`,
    `<text x="${MARGIN}" y="${MARGIN + 18}" font-family="monospace" font-size="14" fill="#1a202c">${escape(title)}</text>`,
    ...edges,
    ...boxes,
    `</svg>`,
  ].join("\n")
}

function escape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}
