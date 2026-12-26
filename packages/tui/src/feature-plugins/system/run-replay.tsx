import { Plugin } from "@opencode/plugin/tui"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { AccessibleStatusLine, useAccessibleTextMode } from "../../ui/accessible-text"
import { BotCrewStrip, type BotCrewMember } from "../../ui/bot-crew"
import { ButtonBar } from "../../ui/button"
import { DialogHeader, DialogLayout, useDialog } from "../../ui/dialog"
import { useToast } from "../../ui/toast"
import { exportRunAsciinema } from "../../ui/u17-extras"
import { outcomeColor, type AgentRole } from "../../ui/visual-language"
import type { NodeState } from "../sidebar/orchestration-motion"
import type { Run } from "../sidebar/orchestration"

const id = "opencode.run-replay"

export type ReplaySpeed = 1 | 4 | 16

export interface ReplayStep {
  readonly offsetMs: number
  readonly runID: string
  readonly nodeID: string
  readonly role: AgentRole
  readonly state: NodeState
  readonly summary: string
  readonly file?: string
  readonly line?: number
  readonly kind: "read" | "edit" | "lifecycle"
}

export interface FileHeat {
  readonly path: string
  readonly reads: number
  readonly edits: number
  readonly temperature: "read" | "edited"
}

function inferRole(node: Run["nodes"][number]): AgentRole {
  const name = node.template.toLowerCase()
  if (name.includes("verifier") || name.includes("judge")) return "judge"
  if (name.includes("scout") || name.includes("explore") || name.includes("research")) return "scout"
  if (node.hops === 0) return "lead"
  return "builder"
}

export function buildReplayTimeline(runs: readonly Run[]): ReplayStep[] {
  const run = runs[0]
  if (!run) return []
  const origin = Math.min(
    run.run.timeCreated,
    ...run.nodes.map((node) => node.timeCreated),
  )
  const steps: ReplayStep[] = []
  for (const node of run.nodes) {
    const role = inferRole(node)
    steps.push({
      offsetMs: Math.max(0, node.timeCreated - origin),
      runID: run.run.id,
      nodeID: node.nodeID,
      role,
      state: node.hops > 0 ? "handoff" : "working",
      summary: `${node.nodeID} (${node.template}) started`,
      kind: "lifecycle",
    })
    if (node.outcome) {
      steps.push({
        offsetMs: Math.max(0, node.timeCreated + 1_000 - origin),
        runID: run.run.id,
        nodeID: node.nodeID,
        role,
        state: node.outcome,
        summary: `${node.nodeID} ${node.outcome}`,
        kind: "lifecycle",
      })
    }
  }
  return steps.toSorted((a, b) => a.offsetMs - b.offsetMs)
}

export function computeRepoHeatMap(
  touches: readonly { readonly path: string; readonly kind: "read" | "edit" }[],
): FileHeat[] {
  const counts = new Map<string, { reads: number; edits: number }>()
  for (const touch of touches) {
    const entry = counts.get(touch.path) ?? { reads: 0, edits: 0 }
    if (touch.kind === "edit") entry.edits += 1
    if (touch.kind === "read") entry.reads += 1
    counts.set(touch.path, entry)
  }
  return [...counts.entries()]
    .map(([filePath, stat]): FileHeat => ({
      path: filePath,
      reads: stat.reads,
      edits: stat.edits,
      temperature: stat.edits > 0 ? "edited" : "read",
    }))
    .toSorted((a, b) => b.edits - a.edits || b.reads - a.reads || a.path.localeCompare(b.path))
}

const SPEEDS: readonly ReplaySpeed[] = [1, 4, 16]

export function RunReplayDialog(props: {
  context: Plugin.Context
  steps?: readonly ReplayStep[]
  heatMap?: readonly FileHeat[]
  onExportCast?: (cast: string) => void
}) {
  const dialog = useDialog()
  const toast = useToast()
  const plain = useAccessibleTextMode()
  const [speed, setSpeed] = createSignal<ReplaySpeed>(4)
  const [cursor, setCursor] = createSignal(0)
  const [playing, setPlaying] = createSignal(false)

  const [loaded] = createResource(async () => {
    if (props.steps) return props.steps
    const route = props.context.ui.router.current()
    if (route.type !== "session") return []
    const res = await props.context.client.experimental.orchestration
      .runs({ sessionID: route.sessionID })
      .catch(() => ({ data: [] }))
    return buildReplayTimeline(res.data.slice(0, 1))
  })

  const timeline = createMemo(() => props.steps ?? loaded() ?? [])
  const current = createMemo(() => timeline()[Math.min(cursor(), Math.max(0, timeline().length - 1))])

  const heat = createMemo(() => {
    if (props.heatMap) return props.heatMap
    const touches = timeline()
      .slice(0, cursor() + 1)
      .flatMap((step) =>
        step.file && (step.kind === "read" || step.kind === "edit") ? [{ path: step.file, kind: step.kind }] : [],
      )
    return computeRepoHeatMap(touches)
  })

  const members = createMemo<BotCrewMember[]>(() => {
    const step = current()
    if (!step) return []
    return [{ id: step.nodeID, role: step.role, label: step.nodeID, state: step.state }]
  })

  createEffect(() => {
    if (!playing() || plain() || timeline().length <= 1) return
    const delay = Math.max(50, Math.round(1_000 / speed()))
    const handle = setInterval(() => {
      setCursor((idx) => {
        if (idx + 1 >= timeline().length) {
          setPlaying(false)
          return idx
        }
        return idx + 1
      })
    }, delay)
    onCleanup(() => clearInterval(handle))
  })

  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed()) + 1) % SPEEDS.length]!
    setSpeed(next)
  }

  const doExport = () => {
    const cast = exportRunAsciinema({
      title: `OpenCode Replay (${timeline()[0]?.runID ?? "run"})`,
      events: timeline().map((step) => ({
        offsetSeconds: step.offsetMs / 1_000,
        text: `${step.nodeID}: ${step.summary}${step.file ? ` [${step.file}${step.line ? `:${step.line}` : ""}]` : ""}`,
      })),
    })
    if (props.onExportCast) {
      props.onExportCast(cast)
      return
    }
    toast.show({ variant: "success", message: `Prepared Asciinema cast (${timeline().length} events)` })
  }

  // What appears here and when, as the other harness screens say it.
  const empty = () =>
    props.steps !== undefined || props.context.ui.router.current().type === "session"
      ? "No finished run in this session yet. When the harness runs workers here, Replay steps through what each did and which files it touched."
      : "Replay shows a finished run of a session. Open a session in which the harness ran workers, then type /replay."

  return (
    <DialogLayout
      header={<DialogHeader title={`Run Replay (${speed()}x · step ${timeline().length === 0 ? 0 : cursor() + 1}/${timeline().length})`} />}
    >
      <box flexDirection="column" gap={1}>
        <Show
          when={current()}
          fallback={
            <text fg={props.context.theme.text.muted} wrapMode="word">
              {empty()}
            </text>
          }
        >
          {(step) => (
            <box flexDirection="column" gap={1}>
              <Show
                when={!plain()}
                fallback={
                  <AccessibleStatusLine
                    theme={props.context.theme}
                    update={{ role: step().role, state: step().state, detail: step().summary }}
                  />
                }
              >
                <BotCrewStrip theme={props.context.theme} members={members()} />
              </Show>
              <box flexDirection="row" gap={2}>
                <box flexDirection="column" border borderColor={props.context.theme.border.base} paddingLeft={1} paddingRight={1} flexGrow={1}>
                  <text fg={props.context.theme.text.base}>
                    <b>Live code view</b>
                  </text>
                  <text fg={props.context.theme.text.base} wrapMode="word">
                    {step().summary}
                  </text>
                  <Show when={step().file}>
                    <text fg={outcomeColor(props.context.theme, "info")}>
                      {`▸ ${step().file}${step().line ? `:${step().line}` : ""}`}
                    </text>
                  </Show>
                </box>
                <box flexDirection="column" border borderColor={props.context.theme.border.base} paddingLeft={1} paddingRight={1} flexGrow={1}>
                  <text fg={props.context.theme.text.base}>
                    <b>Repo heat map</b>
                  </text>
                  <Show
                    when={heat().length > 0}
                    fallback={<text fg={props.context.theme.text.muted}>No file touches yet</text>}
                  >
                    <For each={heat().slice(0, 6)}>
                      {(entry) => (
                        <text
                          fg={
                            entry.temperature === "edited"
                              ? outcomeColor(props.context.theme, "success")
                              : props.context.theme.text.muted
                          }
                          wrapMode="none"
                        >
                          {`${entry.temperature === "edited" ? "▪" : "·"} ${entry.path} (r:${entry.reads} e:${entry.edits})`}
                        </text>
                      )}
                    </For>
                  </Show>
                </box>
              </box>
            </box>
          )}
        </Show>
        <ButtonBar
          buttons={[
            {
              id: "prev",
              label: "Prev",
              shortcut: "p",
              disabled: cursor() <= 0,
              onPress: () => setCursor((idx) => Math.max(0, idx - 1)),
            },
            {
              id: "next",
              label: "Next",
              shortcut: "n",
              disabled: cursor() + 1 >= timeline().length,
              onPress: () => setCursor((idx) => Math.min(timeline().length - 1, idx + 1)),
            },
            {
              id: "play",
              label: playing() ? "Stop" : "Play",
              shortcut: " ",
              variant: "primary",
              disabled: plain() || timeline().length <= 1,
              onPress: () => setPlaying((on) => !on),
            },
            { id: "speed", label: `Speed ${speed()}x`, shortcut: "s", onPress: cycleSpeed },
            { id: "export", label: "Export .cast", shortcut: "e", onPress: doExport },
            { id: "close", label: "Close", shortcut: "x", onPress: () => dialog.clear() },
          ]}
        />
      </box>
    </DialogLayout>
  )
}

function Commands(props: { context: Plugin.Context }) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "orchestration.replay",
        title: "Replay finished run with heat map (/replay)",
        group: "Orchestration",
        slash: { name: "replay" },
        palette: true,
        run() {
          props.context.ui.dialog.show(() => <RunReplayDialog context={props.context} />)
        },
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({ append: "app", render: () => <Commands context={context} /> })
  },
})
