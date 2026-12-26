import type {
  ControlAuditCheck,
  ControlBackupInfo,
  ControlConnectivity,
  ControlForgetPreview,
  ControlHaltState,
  ControlHealth,
  ControlImportPreview,
  ControlRestorePlan,
  ControlStopReport,
  ControlSystem,
  ControlTombstone,
  PermissionSavedInfo,
  RuntimeStatus,
} from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"
import { perfTracker } from "../../util/perf-budget"
import {
  bytes,
  COMMAND_SECTION,
  duration,
  indicator,
  INDICATOR_GLYPH,
  newestComplete,
  SECTIONS,
  unsettled,
  type Indicator,
  type Reads,
  type SectionID,
} from "./system-center-view"

const id = "opencode.system-center"

/** The header the server requires on the person's own acts (`§9.8`): only the person's interface sends it. */
const TRUSTED = { headers: { "x-opencode-client": "tui" } }

type Mcp = { readonly name: string; readonly status: { readonly status: string } }
type Extra = {
  readonly tombstones?: ReadonlyArray<ControlTombstone> | null
  readonly stops?: ReadonlyArray<ControlStopReport> | null
  readonly mcp?: ReadonlyArray<Mcp> | null
  readonly projectID?: string
}

type Mode = "browse" | "restore" | "import" | "import-apply" | "forget" | "stop-all"

const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0)
const when = (at: unknown) => (finite(at) > 0 ? new Date(finite(at)).toLocaleString() : "never")

/**
 * `§9.9`: one terminal System Center over the settings, diagnostics and security views. Every value is read from the
 * enforcing code, the stores or the runtime (control health and system, runtime status, backups, connectivity, halt,
 * audit, saved permissions); every act that changes something is the person's, sent with the trusted-interface mark, and
 * the destructive ones need a typed confirmation: restore and forgetting the id the backend checks, import (skip or
 * replace) and Stop-All ("stop all") a confirmation this screen checks before it sends anything; repairs need a second press.
 */
export function SystemCenter(props: {
  context: Plugin.Context
  section?: SectionID
  sessionID?: string
  onClose: () => void
}) {
  const theme = props.context.theme
  const toast = useToast()
  const [section, setSection] = createSignal<SectionID>(props.section ?? "health")
  const [item, setItem] = createSignal(0)
  const [mode, setMode] = createSignal<Mode>("browse")
  const [draft, setDraft] = createSignal("")
  const [tick, setTick] = createSignal(0)
  const [armed, setArmed] = createSignal<string>()
  const [staged, setStaged] = createSignal<ControlImportPreview>()
  const [note, setNote] = createSignal("")
  const location = () => {
    const dir = (
      (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined) ??
      props.context.location
    )?.directory
    return dir ? { location: { directory: dir } } : {}
  }
  const control = () => props.context.client.experimental.control
  /** A read that failed is `null` (shown as unavailable), never a guessed value. */
  const read = async <T,>(call: Promise<{ readonly data: T }>): Promise<T | null> =>
    (await call.catch(() => undefined))?.data ?? null

  /**
   * Two sets of reads. The cheap ones (runtime, halt, connectivity, backups, stops, tombstones) follow control and runtime
   * events, at most once a second. The costly ones (health runs the database checks, the audit check reads the whole
   * chain, the security state reads the denial log) run on opening, on r, after an act and on control events only.
   */
  const [deepTick, setDeepTick] = createSignal(0)
  const refresh = () => {
    setTick((value) => value + 1)
    setDeepTick((value) => value + 1)
  }
  let pending: ReturnType<typeof setTimeout> | undefined
  let deepPending = false
  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (!type.startsWith("control.") && !type.startsWith("runtime.operation")) return
    if (type.startsWith("control.")) deepPending = true
    if (pending) return
    pending = setTimeout(() => {
      pending = undefined
      setTick((value) => value + 1)
      if (deepPending) setDeepTick((value) => value + 1)
      deepPending = false
    }, 1000)
  })
  onCleanup(() => {
    unsubscribe()
    clearTimeout(pending)
  })

  const [quick] = createResource(
    () => tick(),
    async () => {
      const loc = location()
      const [backups, connectivity, halt, tombstones, stops, runtime] = await Promise.all([
        read<ReadonlyArray<ControlBackupInfo>>(control().backups(loc)),
        read<ControlConnectivity>(control().connectivity(loc)),
        read<ControlHaltState>(control().halt(loc)),
        read<ReadonlyArray<ControlTombstone>>(control().tombstones(loc)),
        read<ReadonlyArray<ControlStopReport>>(control().stops(loc)),
        props.context.client.experimental.runtime.status().catch(() => null) as Promise<RuntimeStatus | null>,
      ])
      return {
        backups: backups?.toSorted((a, b) => finite(b.at) - finite(a.at)) ?? null,
        connectivity,
        halt,
        tombstones,
        stops,
        runtime,
      }
    },
  )
  const [deep] = createResource(
    () => deepTick(),
    async () => {
      const loc = location()
      const here = await props.context.client.location.get(loc).catch(() => undefined)
      const projectID = here?.project?.id
      const [health, system, audit, apps, mcp] = await Promise.all([
        read<ControlHealth>(control().health(loc)),
        read<ControlSystem>(control().system(loc, TRUSTED)),
        read<ControlAuditCheck>(control().verifyAudit(loc)),
        props.context.client.permission.saved
          .list(projectID ? { projectID } : undefined)
          .catch(() => null) as Promise<ReadonlyArray<PermissionSavedInfo> | null>,
        props.context.client.mcp
          .list(loc)
          .then((result) => (result as { readonly data?: ReadonlyArray<Mcp> }).data ?? [])
          .catch(() => null),
      ])
      return {
        health,
        system,
        audit: audit ? { ok: audit.ok, ...(audit.problem ? { problem: audit.problem } : {}) } : null,
        apps,
        mcp,
        ...(projectID ? { projectID } : {}),
      }
    },
  )
  const [gateway] = createResource(
    () => (section() === "jobs" ? { tick: tick() } : undefined),
    () => props.context.client.experimental["server.gateway"].status(location()).then((result) => result.data, () => undefined),
  )
  /** Everything read so far; a field still loading is `undefined`, one that failed is `null`. */
  const reads = {
    get latest(): (Reads & Extra) | undefined {
      const a = quick.latest
      const b = deep.latest
      if (!a && !b) return undefined
      return { ...(a ?? {}), ...(b ?? {}) } as Reads & Extra
    },
  }
  const [diagnostics, setDiagnostics] = createSignal<{ readonly path: string; readonly files: number } | null>()
  const judged = (target: SectionID): Indicator => {
    const found = indicator(target, { ...(reads.latest ?? {}), diagnostics: diagnostics() })
    // A budget over its target is shown in this section, so the section does not call itself verified.
    if (target === "resources" && found === "verified" && perfTracker.snapshot().budgets.some((budget) => budget.status === "over")) return "degraded"
    return found
  }

  /** The selectable items of the open section (backups, jobs, saved permissions); others have none. */
  const items = createMemo((): ReadonlyArray<{ readonly id: string; readonly label: string }> => {
    const value = reads.latest
    if (section() === "backups" || section() === "integrity" || section() === "restore")
      return (value?.backups ?? []).map((backup) => ({ id: backup.id, label: backup.id }))
    if (section() === "jobs")
      return (value?.runtime?.operations ?? [])
        .filter((operation) => operation.status === "running" || operation.status === "queued")
        .map((operation) => ({ id: operation.id, label: operation.label }))
    return []
  })
  createEffect(() => {
    if (item() >= items().length) setItem(Math.max(0, items().length - 1))
  })
  const selectedBackup = () => reads.latest?.backups?.find((backup) => backup.id === items()[item()]?.id)
  const [restorePlan] = createResource(
    () => (section() === "restore" && selectedBackup() ? { id: selectedBackup()!.id, tick: tick() } : undefined),
    async ({ id }) => read<ControlRestorePlan>(control().restorePreview({ ...location(), id })),
  )
  const [forgetPlan] = createResource(
    () =>
      section() === "forget" && reads.latest?.projectID
        ? { projectID: reads.latest.projectID, tick: tick() }
        : undefined,
    async ({ projectID }) => read<ControlForgetPreview>(control().forgetPreview({ ...location(), projectID })),
  )

  /** Runs one act; a refusal (wrong confirmation, not the trusted interface, a halt) is shown, never hidden. */
  const act = async <T,>(what: string, call: () => Promise<{ readonly data: T }>, done: (value: T) => string) => {
    const result = await call().catch((error: unknown) => {
      toast.show({ message: `${what}: ${String((error as { message?: string }).message ?? error)}`, variant: "error" })
      return undefined
    })
    if (!result) return undefined
    toast.show({ message: done(result.data), variant: "info" })
    refresh()
    return result.data
  }
  const twice = (key: string, message: string, run: () => void) => {
    if (armed() !== key) {
      setArmed(key)
      toast.show({ message, variant: "warning" })
      return
    }
    setArmed(undefined)
    run()
  }
  const cleanInterrupted = (key: string) =>
    twice(
      "interrupted",
      `Press ${key} again to remove half-done import, export and restore folders older than ten minutes`,
      () =>
        void act(
          "Not repaired",
          () => control().repair({ ...location(), area: "interrupted" }, TRUSTED),
          (item) =>
            item.status === "ok" || item.details.some((detail) => detail.startsWith("removed "))
              ? item.summary
              : "Nothing removed: folders younger than ten minutes may still be in use; try again later",
        ),
    )
  const start = (next: Mode) => {
    setDraft("")
    setMode(next)
  }
  const submit = async () => {
    const text = draft().trim()
    if (mode() === "restore") {
      const backup = selectedBackup()
      if (!backup) return
      await act(
        "Not restored",
        () => control().restore({ ...location(), id: backup.id, confirmation: text }, TRUSTED),
        (plan) =>
          plan.pending
            ? `Restore of ${backup.id} is staged; it completes at the next start (a safety backup ${plan.safetyBackup ?? ""} was taken first)`
            : `Restored ${backup.id}`,
      )
    }
    if (mode() === "import") {
      if (!text) return
      const preview = await act(
        "Not staged",
        () => control().importStage({ ...location(), path: text }, TRUSTED),
        (value) =>
          value.problems.length > 0
            ? `Staged with problems: ${value.problems.join("; ")}`
            : `Staged ${value.newRows} new row(s); review, then apply`,
      )
      setStaged(preview)
      if (preview && preview.problems.length === 0) return start("import-apply")
    }
    if (mode() === "import-apply") {
      const preview = staged()
      if (!preview || (text !== "skip" && text !== "replace")) {
        toast.show({ message: "Type skip or replace; nothing was applied", variant: "error" })
        return
      }
      await act(
        "Not imported",
        () => control().importApply({ ...location(), staging: preview.staging, onConflict: text }, TRUSTED),
        (result) =>
          `Imported: ${result.inserted} new, ${result.replaced} replaced, ${result.skipped} skipped, ${result.files} file(s)`,
      )
      setStaged(undefined)
    }
    if (mode() === "forget") {
      const projectID = reads.latest?.projectID
      if (!projectID) return
      await act(
        "Not forgotten",
        () => control().forget({ ...location(), projectID, confirmation: text }, TRUSTED),
        (preview) =>
          `Forgot project ${preview.projectID}: ${preview.tables.reduce((sum, table) => sum + table.rows, 0)} row(s) removed, a tombstone keeps backups from bringing it back`,
      )
    }
    if (mode() === "stop-all") {
      if (text !== "stop all") {
        toast.show({
          message: "Type stop all to stop every session, job and runtime; nothing was stopped",
          variant: "error",
        })
        return
      }
      await act(
        "Not stopped",
        () => control().stop({ ...location(), scope: "global", reason: "Stop-All from the System Center" }, TRUSTED),
        (report) =>
          `Stopped ${report.items.length} item(s); new work is halted until you resume (u)${report.residual.length > 0 ? `; still running: ${report.residual.join(", ")}` : ""}`,
      )
    }
    setDraft("")
    setMode("browse")
  }

  const go = (delta: number) => {
    const index = SECTIONS.findIndex((entry) => entry.id === section())
    setSection(SECTIONS[(index + delta + SECTIONS.length) % SECTIONS.length]!.id)
    setItem(0)
    setArmed(undefined)
  }
  const moveItem = (delta: number) =>
    setItem((value) => Math.min(Math.max(0, items().length - 1), Math.max(0, value + delta)))

  Keymap.createLayer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Close the System Center",
        group: "System Center",
        run() {
          if (mode() !== "browse") {
            setMode("browse")
            setDraft("")
            return
          }
          props.onClose()
        },
      },
      ...(mode() !== "browse"
        ? []
        : [
            { bind: "up", title: "Previous section", group: "System Center", run: () => go(-1) },
            { bind: "k", title: "Previous section", group: "System Center", run: () => go(-1) },
            { bind: "down", title: "Next section", group: "System Center", run: () => go(1) },
            { bind: "j", title: "Next section", group: "System Center", run: () => go(1) },
            { bind: "left", title: "Previous item", group: "System Center", run: () => moveItem(-1) },
            { bind: "right", title: "Next item", group: "System Center", run: () => moveItem(1) },
            { bind: "r", title: "Refresh", group: "System Center", run: refresh },
            {
              bind: "o",
              title: "Repair: remove orphan rows (System health) / toggle offline mode (Offline)",
              group: "System Center",
              run: async () => {
                if (section() === "health")
                  return twice(
                    "orphans",
                    "Press o again to delete the rows that point at rows that are gone",
                    () =>
                      void act(
                        "Not repaired",
                        () => control().repair({ ...location(), area: "orphans" }, TRUSTED),
                        (item) => `${item.summary}: ${item.details[0] ?? ""}`,
                      ),
                  )
                if (section() === "offline") {
                  const offline = !reads.latest?.connectivity?.offlineMode
                  return void act(
                    "Not changed",
                    () => control().setOffline({ ...location(), offline }, TRUSTED),
                    (now) =>
                      now.offlineMode ? "Offline mode is on: network work waits for you" : "Offline mode is off",
                  )
                }
              },
            },
            {
              bind: "i",
              title: "Clean half-done imports, exports and restores (System health) / import (Export / import)",
              group: "System Center",
              run: () => {
                if (section() === "health") return cleanInterrupted("i")
                if (section() === "transfer") start("import")
              },
            },
            {
              bind: "b",
              title: "Back up now",
              group: "System Center",
              run: () => {
                if (section() !== "backups" && section() !== "integrity") return
                void act(
                  "No backup",
                  () => control().backup({ ...location(), kind: "manual" }, TRUSTED),
                  (backup) => `Backup ${backup.id} is ${backup.status}`,
                )
              },
            },
            {
              bind: "v",
              title: "Verify the selected backup",
              group: "System Center",
              run: () => {
                const backup = selectedBackup()
                if (!backup || (section() !== "integrity" && section() !== "backups")) return
                void act(
                  "Not verified",
                  () => control().verifyBackup({ ...location(), id: backup.id }),
                  (value) =>
                    value.problems.length > 0
                      ? `Backup ${value.id}: ${value.problems.join("; ")}`
                      : `Backup ${value.id} verified`,
                )
              },
            },
            {
              bind: "h",
              title: "Rehearse restoring the selected backup in isolation",
              group: "System Center",
              run: () => {
                const backup = selectedBackup()
                if (!backup || section() !== "integrity") return
                void act(
                  "Not rehearsed",
                  () => control().rehearseBackup({ ...location(), id: backup.id }),
                  (value) =>
                    value.rehearsal?.ok
                      ? `Rehearsal of ${value.id} passed`
                      : `Rehearsal of ${value.id} failed: ${(value.rehearsal?.details ?? []).join("; ")}`,
                )
              },
            },
            {
              bind: "s",
              title: "Restore the selected backup (type its id)",
              group: "System Center",
              run: () => section() === "restore" && selectedBackup() && start("restore"),
            },
            {
              bind: "e",
              title: "Export everything to a portable archive",
              group: "System Center",
              run: () => {
                if (section() !== "transfer") return
                void act(
                  "Not exported",
                  () => control().exportData({ ...location() }, TRUSTED),
                  (info) => {
                    setNote(`export ${info.id}: ${info.path}`)
                    return `Exported ${info.rows} row(s) and ${info.files} file(s) to ${info.path}`
                  },
                )
              },
            },
            {
              bind: "f",
              title: "Forget this project (type its id)",
              group: "System Center",
              run: () => section() === "forget" && reads.latest?.projectID && start("forget"),
            },
            {
              bind: "c",
              title: "Check connectivity now",
              group: "System Center",
              run: () => {
                if (section() !== "offline") return
                void act(
                  "Not checked",
                  () => control().checkConnectivity({ ...location() }),
                  (now) => (now.online ? "Online" : "The network does not answer"),
                )
              },
            },
            {
              bind: "p",
              title: "Open performance budgets (/perf)",
              group: "System Center",
              run: () => {
                if (section() !== "resources") return
                props.context.ui.router.navigate({
                  type: "plugin",
                  id: "opencode.perf",
                  name: "perf",
                  ...(props.sessionID ? { data: { sessionID: props.sessionID } } : {}),
                })
              },
            },
            {
              bind: "x,delete",
              title: "Cancel the selected background job / clean half-done transfers (Export / import) (twice)",
              group: "System Center",
              run: () => {
                if (section() === "transfer") return cleanInterrupted("x or Delete")
                const operation = items()[item()]
                if (section() !== "jobs" || !operation) return
                twice(`cancel:${operation.id}`, `Press x again to cancel ${operation.label}`, () => {
                  void props.context.client.experimental.runtime
                    .cancel({ operationID: operation.id })
                    .then((result: { readonly cancelled: boolean }) => {
                      toast.show({
                        message: result.cancelled
                          ? `Cancelled ${operation.label}`
                          : `${operation.label} had already finished; nothing was cancelled`,
                        variant: result.cancelled ? "info" : "warning",
                      })
                      setTick((value) => value + 1)
                    })
                    .catch((error: unknown) =>
                      toast.show({
                        message: `Not cancelled: ${String((error as { message?: string }).message ?? error)}`,
                        variant: "error",
                      }),
                    )
                })
              },
            },
            {
              bind: "shift+s",
              title: "Stop-All: stop every session, job and runtime (type stop all)",
              group: "System Center",
              run: () => section() === "emergency" && start("stop-all"),
            },
            {
              bind: "u",
              title: "Resume after a Stop-All",
              group: "System Center",
              run: () => {
                if (!reads.latest?.halt?.halted) return
                void act(
                  "Not resumed",
                  () => control().resume({ ...location() }, TRUSTED),
                  () => "Resumed: new work may start again",
                )
              },
            },
            {
              bind: "d",
              title: "Gather diagnostics into a folder (secrets redacted)",
              group: "System Center",
              run: () => {
                if (section() !== "doctor") return
                void act(
                  "No diagnostics",
                  () => control().diagnostics({ ...location() }, TRUSTED),
                  (value) => {
                    setDiagnostics({ path: value.path, files: value.files.length })
                    return `Diagnostics written to ${value.path}`
                  },
                )
              },
            },
          ]),
    ],
  }))

  const tone = (value: Indicator) =>
    value === "failed"
      ? outcomeColor(theme, "error")
      : value === "degraded"
        ? outcomeColor(theme, "warning")
        : value === "verified"
          ? outcomeColor(theme, "success")
          : theme.text.muted
  const line = (text: string, color = theme.text.base) => (
    <text fg={color} wrapMode="word">
      {text}
    </text>
  )
  const actions = () => {
    const keys: Record<SectionID, string> = {
      health: "o Remove orphans · i Clean half-done work",
      runtime: "",
      policy: "",
      protected: "",
      grants: "",
      apps: "",
      denied: "",
      backups: "b Back up now · v Verify · ←/→ Backup",
      integrity: "v Verify · h Rehearse · b Back up · ←/→ Backup",
      restore: "s Restore · ←/→ Backup",
      transfer: "e Export · i Import · x/Del Clean half-done (twice)",
      forget: "f Forget this project",
      offline: "o Toggle offline · c Check now",
      resources: "p Performance budgets",
      jobs: items().length > 0 ? "x/Del Cancel (twice) · ←/→ Job" : "",
      emergency: "Shift+S Stop-All · u Resume",
      doctor: "d Gather diagnostics · /doctor for checks with fixes",
    }
    return keys[section()]
  }
  const hint = () => (mode() !== "browse" ? "Enter Submit · Esc Cancel" : "j/k Section · r Refresh · Esc Close")

  const Detail = () => {
    const value = () => reads.latest
    // Still loading reads as loading; only a read that failed says it could not be read.
    const missing = (current: unknown, what: string) =>
      line(
        current === undefined
          ? `Reading ${what.charAt(0).toLowerCase()}${what.slice(1)}…`
          : `${what} could not be read.`,
        theme.text.muted,
      )
    return (
      <box flexDirection="column">
        <Show when={section() === "health"}>
          <Show when={value()?.health} fallback={missing(value()?.health, "System health")}>
            {(health) => (
              <For each={health().items}>
                {(entry) => (
                  <box flexDirection="column">
                    {line(
                      `${entry.status === "ok" ? "✓" : entry.status === "warning" ? "!" : "✗"} ${entry.area}: ${entry.summary}`,
                      entry.status === "problem"
                        ? outcomeColor(theme, "error")
                        : entry.status === "warning"
                          ? outcomeColor(theme, "warning")
                          : theme.text.base,
                    )}
                    <For each={entry.details.slice(0, 4)}>{(detail) => line(`    ${detail}`, theme.text.muted)}</For>
                  </box>
                )}
              </For>
            )}
          </Show>
        </Show>
        <Show when={section() === "runtime"}>
          <Show when={value()?.runtime} fallback={missing(value()?.runtime, "Runtime status")}>
            {(runtime) => (
              <box flexDirection="column">
                {line(
                  `${value()?.halt?.halted ? "background work halted by Stop-All (u resumes it)" : runtime().interactive ? "interactive work first" : "background work allowed"} · capacity ${finite(runtime().capacity)}`,
                )}
                <For each={runtime().classes}>
                  {(entry) =>
                    line(
                      `${entry.class.replaceAll("_", " ").padEnd(16)}${entry.running} running · ${entry.queued} queued${entry.boosted ? " · boosted" : ""}${entry.hold ? ` · held: ${JSON.stringify(entry.hold).replace(/[{}"]/g, "")}` : ""}`,
                      theme.text.muted,
                    )
                  }
                </For>
                {line(
                  `${runtime().operations.filter((operation) => operation.status === "running").length} running · ${runtime().operations.filter((operation) => operation.status === "queued").length} queued · ${unsettled(runtime().operations).length} failed or interrupted and not finished since`,
                )}
              </box>
            )}
          </Show>
        </Show>
        <Show when={section() === "policy"}>
          <Show when={value()?.system} fallback={missing(value()?.system, "The security state")}>
            {(system) => (
              <box flexDirection="column">
                {line(
                  `${system().sandbox.available ? "✓" : "!"} OS sandbox: ${system().sandbox.detail}`,
                  system().sandbox.available ? theme.text.base : outcomeColor(theme, "warning"),
                )}
                {line(
                  `✓ task-only authority: ${system().roots.length} protected root(s) are read-only to ordinary work`,
                )}
                {line(`${system().confinedSessions} session(s) confined to their own folders`)}
                <Show when={value()?.audit} fallback={line("Audit chain could not be checked.", theme.text.muted)}>
                  {(audit) => (
                    <>
                      {line(
                        audit().ok ? "✓ audit chain intact" : `✗ audit chain broken: ${audit().problem ?? ""}`,
                        audit().ok ? theme.text.base : outcomeColor(theme, "error"),
                      )}
                    </>
                  )}
                </Show>
                <For each={(value()?.health?.items ?? []).filter((entry) => entry.area === "policy")}>
                  {(entry) => line(`${entry.status === "ok" ? "✓" : "!"} policy files: ${entry.summary}`)}
                </For>
                {line(
                  "Harness code changes only through a manually started /evolve; promotion and rollback are your trusted acts.",
                  theme.text.muted,
                )}
              </box>
            )}
          </Show>
        </Show>
        <Show when={section() === "protected"}>
          <Show when={value()?.system} fallback={missing(value()?.system, "The protected roots")}>
            {(system) => (
              <For each={system().roots}>
                {(root) =>
                  line(`${root.label} (${root.enforce === "top" ? "top level" : "file seam and OS"}): ${root.path}`)
                }
              </For>
            )}
          </Show>
        </Show>
        <Show when={section() === "grants"}>
          <Show when={value()?.system} fallback={missing(value()?.system, "The grants")}>
            {(system) => (
              <Show
                when={system().grants.length > 0}
                fallback={line(
                  "No live grants: no evolution mission holds candidate-write authority now.",
                  theme.text.muted,
                )}
              >
                <For each={system().grants}>
                  {(grant) =>
                    line(
                      `${grant.mission}: ${grant.authorizations} authorization(s), ${grant.grants} candidate grant(s), until ${when(grant.expiresAt)}`,
                    )
                  }
                </For>
              </Show>
            )}
          </Show>
        </Show>
        <Show when={section() === "apps"}>
          <Show when={value()?.apps} fallback={missing(value()?.apps, "Saved permissions")}>
            {(apps) => (
              <Show
                when={apps().length > 0}
                fallback={line("No saved permissions for this project: every request asks you.", theme.text.muted)}
              >
                {line("saved permissions (this project):", theme.text.muted)}
                <For each={apps() as ReadonlyArray<PermissionSavedInfo>}>
                  {(entry) => line(`  ${entry.action} · ${entry.resource}`)}
                </For>
              </Show>
            )}
          </Show>
          <Show when={value()?.mcp} fallback={missing(value()?.mcp, "Connected applications")}>
            {(servers) => (
              <box flexDirection="column" paddingTop={1}>
                {line(`connected applications (MCP servers): ${servers().length}`, theme.text.muted)}
                <For each={servers()}>
                  {(server) =>
                    line(
                      `  ${server.status.status === "connected" ? "✓" : server.status.status === "failed" || server.status.status === "needs_auth" ? "!" : "–"} ${server.name}: ${server.status.status.replaceAll("_", " ")}`,
                      server.status.status === "failed" || server.status.status === "needs_auth"
                        ? outcomeColor(theme, "warning")
                        : theme.text.base,
                    )
                  }
                </For>
                {line("Connect, sign in or disconnect them in /apps.", theme.text.muted)}
              </box>
            )}
          </Show>
        </Show>
        <Show when={section() === "denied"}>
          <Show when={value()?.system} fallback={missing(value()?.system, "The denial record")}>
            {(system) => (
              <Show
                when={system().denials.length > 0}
                fallback={line("No operation has been denied.", theme.text.muted)}
              >
                {line(`${system().deniedTotal} denial(s) recorded; newest first`, theme.text.muted)}
                <For each={system().denials}>
                  {(denial) =>
                    line(
                      `${denial.time.replace("T", " ").slice(0, 19)} · ${denial.operation} ${denial.path}${denial.tool ? ` · ${denial.tool}` : ""} · ${denial.reason}`,
                    )
                  }
                </For>
              </Show>
            )}
          </Show>
        </Show>
        <Show when={section() === "backups" || section() === "integrity" || section() === "restore"}>
          <Show when={value()?.backups} fallback={missing(value()?.backups, "The backups")}>
            {(backups) => (
              <Show
                when={backups().length > 0}
                fallback={line("No backups yet. Press b to back up now.", theme.text.muted)}
              >
                <For each={backups()}>
                  {(backup, index) => (
                    <text
                      fg={
                        backup.status === "failed" || backup.status === "corrupt"
                          ? outcomeColor(theme, "error")
                          : theme.text.base
                      }
                      bg={index() === item() ? theme.background.raised.base : undefined}
                      wrapMode="word"
                    >
                      {index() === item() ? "▸ " : "  "}
                      {backup.id} · {backup.kind.replace("_", " ")} · {backup.status} · {when(backup.at)} ·{" "}
                      {finite(backup.files)} file(s), {bytes(finite(backup.bytes))}
                      {backup.encrypted ? " · encrypted" : ""}
                      {section() === "integrity"
                        ? ` · ${backup.verifiedAt ? `verified ${when(backup.verifiedAt)}` : "not verified"} · ${backup.rehearsal ? (backup.rehearsal.ok ? "rehearsal passed" : "rehearsal failed") : "not rehearsed"}`
                        : ""}
                      {backup.problems.length > 0 ? ` · ${backup.problems.join("; ")}` : ""}
                    </text>
                  )}
                </For>
                <Show when={section() === "integrity" && newestComplete(backups())}>
                  {(newest) => (
                    <>
                      {line(
                        `newest complete backup: ${newest().id}${newest().rehearsal ? ` · ${newest().rehearsal!.details.slice(0, 2).join("; ")}` : ""}`,
                        theme.text.muted,
                      )}
                    </>
                  )}
                </Show>
                <Show when={section() === "restore" && restorePlan()}>
                  {(plan) => (
                    <box flexDirection="column" paddingTop={1}>
                      {line(`restoring ${plan().id} brings back: ${plan().parts.join(", ") || "nothing"}`)}
                      <Show when={plan().tombstoned.length > 0}>
                        {line(`forgotten projects stay forgotten: ${plan().tombstoned.join(", ")}`, theme.text.muted)}
                      </Show>
                      {line("A safety backup of today's state is taken first.", theme.text.muted)}
                    </box>
                  )}
                </Show>
              </Show>
            )}
          </Show>
        </Show>
        <Show when={section() === "transfer"}>
          {line(
            "e exports sessions, memory, knowledge, learning, artifacts, automations and settings to a portable archive; i stages an archive for import, shows what it would add and what conflicts, then applies it only when you type skip or replace.",
          )}
          <Show when={value()?.health?.items.find((entry) => entry.area === "interrupted" && entry.status !== "ok")}>
            {(left) => (
              <box flexDirection="column" paddingTop={1}>
                {line(
                  `! ${left().summary}. An import you staged but did not apply counts too. Click Clean half-done below twice (or press x or Delete twice).`,
                  outcomeColor(theme, "warning"),
                )}
                <For each={left().details}>{(detail) => line(`    ${detail}`, theme.text.muted)}</For>
              </box>
            )}
          </Show>
          <Show when={note()}>{line(note(), theme.text.muted)}</Show>
          <Show when={staged()}>
            {(preview) => (
              <box flexDirection="column" paddingTop={1}>
                {line(
                  `staged: ${preview().projects.length} project(s), ${finite(preview().newRows)} new row(s), ${preview().conflicts.length} conflict(s)`,
                )}
                <For each={preview().conflicts.slice(0, 8)}>
                  {(conflict) => line(`  ${conflict.table} ${conflict.key}: ${conflict.kind}`, theme.text.muted)}
                </For>
                <Show when={preview().tombstoned.length > 0}>
                  {line(`forgotten here, so not imported: ${preview().tombstoned.join(", ")}`, theme.text.muted)}
                </Show>
                <For each={preview().problems}>{(problem) => line(`✗ ${problem}`, outcomeColor(theme, "error"))}</For>
              </box>
            )}
          </Show>
        </Show>
        <Show when={section() === "forget"}>
          <Show
            when={forgetPlan()}
            fallback={line(
              reads.latest?.projectID
                ? "Reading what forgetting this project removes…"
                : "No project for this location.",
              theme.text.muted,
            )}
          >
            {(plan) => (
              <box flexDirection="column">
                {line(
                  `forgetting project ${plan().projectID} removes ${plan().tables.reduce((sum, table) => sum + table.rows, 0)} row(s) from ${plan().tables.length} table(s), ${plan().files.length} folder(s) and ${plan().indexes.length} index(es)`,
                )}
                <For
                  each={plan()
                    .tables.filter((table) => table.rows > 0)
                    .slice(0, 10)}
                >
                  {(table) => line(`  ${table.table}: ${table.rows}`, theme.text.muted)}
                </For>
                <Show when={plan().kept.length > 0}>{line(`kept: ${plan().kept.join("; ")}`, theme.text.muted)}</Show>
              </box>
            )}
          </Show>
          <Show when={(value()?.tombstones ?? []).length > 0}>
            {line(
              `forgotten earlier: ${(value()?.tombstones ?? []).map((entry) => `${entry.projectID} (${when(entry.at)})`).join(", ")}`,
              theme.text.muted,
            )}
          </Show>
        </Show>
        <Show when={section() === "offline"}>
          <Show when={value()?.connectivity} fallback={missing(value()?.connectivity, "Connectivity")}>
            {(now) => (
              <box flexDirection="column">
                {line(
                  `${now().offlineMode ? "offline mode is on" : now().online ? "online" : "the network does not answer"} · checked ${when(now().checkedAt)}`,
                )}
                {line(
                  `local models (Ollama at ${now().ollama.url}): ${now().ollama.reachable ? `${now().ollama.models.length} model(s): ${now().ollama.models.slice(0, 6).join(", ")}` : "not reachable"}`,
                )}
                <For each={now().blockers}>{(blocker) => line(`✗ ${blocker}`, outcomeColor(theme, "error"))}</For>
                <Show when={now().deferred.length > 0}>
                  {line(`${now().deferred.length} network item(s) deferred until you decide`, theme.text.muted)}
                </Show>
              </box>
            )}
          </Show>
        </Show>
        <Show when={section() === "resources"}>
          <Show when={value()?.system} fallback={missing(value()?.system, "Resource usage")}>
            {(system) => (
              <box flexDirection="column">
                {line(
                  `memory ${bytes(system().resources.rssBytes)} resident · heap ${bytes(system().resources.heapUsedBytes)}`,
                )}
                {line(`server up ${duration(system().resources.uptimeSeconds)} · ${system().resources.platform}`)}
                <Show when={system().resources.databaseBytes !== undefined}>
                  {line(`database ${bytes(system().resources.databaseBytes ?? 0)}`)}
                </Show>
                <Show when={value()?.backups}>
                  {(backups) => (
                    <>
                      {line(
                        `backups ${bytes(backups().reduce((sum, backup) => sum + finite(backup.bytes), 0))} in ${backups().length}`,
                      )}
                    </>
                  )}
                </Show>
                <box height={1} />
                {line("Performance budgets", theme.text.base)}
                <For
                  each={(() => {
                    void system()
                    return perfTracker.snapshot().budgets
                  })()}
                >
                  {(budget) =>
                    line(
                      `${budget.status === "pass" ? "✓" : budget.status === "warn" ? "!" : budget.status === "over" ? "✗" : "?"} ${budget.label}: ${budget.measured} (target ${budget.target})`,
                      budget.status === "over"
                        ? outcomeColor(theme, "error")
                        : budget.status === "warn"
                          ? outcomeColor(theme, "warning")
                          : theme.text.muted,
                    )
                  }
                </For>
              </box>
            )}
          </Show>
        </Show>
        <Show when={section() === "jobs"}>
          <Show when={gateway()}>
            {(service) => (
              <box flexDirection="column" paddingBottom={1}>
                {line(
                  `${service().state === "running" ? "✓" : service().kept ? "!" : "·"} OmniRoute · background service · ${service().task?.running ? service().task!.step : service().state}${service().state === "running" ? ` · ${service().models} models` : ""} · /omniroute`,
                  service().state !== "running" && service().kept ? outcomeColor(theme, "warning") : theme.text.base,
                )}
                <Show when={service().task?.error}>{(error) => <>{line(`    ${error()}`, theme.text.muted)}</>}</Show>
              </box>
            )}
          </Show>
          <Show when={value()?.runtime} fallback={missing(value()?.runtime, "The background jobs")}>
            {(runtime) => (
              <Show when={runtime().operations.length > 0} fallback={line("No background jobs.", theme.text.muted)}>
                <For
                  each={runtime()
                    .operations.toSorted((a, b) => finite(b.timeCreated) - finite(a.timeCreated))
                    .slice(0, 30)}
                >
                  {(operation) => (
                    <text
                      fg={
                        unsettled(runtime().operations).includes(operation)
                          ? outcomeColor(theme, operation.status === "failed" ? "error" : "warning")
                          : operation.status === "running"
                            ? theme.text.base
                            : theme.text.muted
                      }
                      bg={items()[item()]?.id === operation.id ? theme.background.raised.base : undefined}
                      wrapMode="word"
                      onMouseUp={() => {
                        const index = items().findIndex((entry) => entry.id === operation.id)
                        if (index >= 0) setItem(index)
                      }}
                    >
                      {items()[item()]?.id === operation.id ? "▸ " : "  "}
                      {operation.label} · {operation.class} · {operation.status}
                      {operation.class === "evolution" && operation.status === "interrupted"
                        ? " · see /evolve for what comes next"
                        : ""}
                      {operation.progress?.detail ? ` · ${operation.progress.detail}` : ""}
                      {operation.error ? ` · ${operation.error}` : ""}
                    </text>
                  )}
                </For>
              </Show>
            )}
          </Show>
        </Show>
        <Show when={section() === "emergency"}>
          {/* A Show child function runs once, untracked: a line built in it would keep its first text. Each line
              below is a JSX child, so it follows a new read (after a Stop-All, a backup or a repair). */}
          <Show when={value()?.halt} fallback={missing(value()?.halt, "The halt state")}>
            {(halt) => (
              <>
                {line(
                  halt().halted
                    ? `HALTED since ${when(halt().since)}: ${halt().reason ?? ""} · press u to resume`
                    : "Running: no Stop-All is in effect",
                  halt().halted ? outcomeColor(theme, "warning") : theme.text.base,
                )}
              </>
            )}
          </Show>
          {line(
            "Stop-All stops every session, job, subagent and candidate runtime, checkpoints what it can and halts new work until you resume.",
            theme.text.muted,
          )}
          <For each={(value()?.stops ?? []).slice(0, 5)}>
            {(report) =>
              line(
                `${when(report.finishedAt)} · ${report.scope} · ${report.items.length} item(s) · ${report.reason}${report.residual.length > 0 ? ` · still running: ${report.residual.join(", ")}` : ""}`,
                theme.text.muted,
              )
            }
          </For>
        </Show>
        <Show when={section() === "doctor"}>
          {line(
            "d gathers the health report, logs (secrets redacted), config and policy into one folder for an incident. /doctor runs the checks with fixes.",
          )}
          <Show when={diagnostics()}>
            {(value) => <>{line(`written to ${value().path} (${value().files} file(s))`)}</>}
          </Show>
        </Show>
      </box>
    )
  }

  const prompt = () => {
    if (mode() === "restore")
      return `Type ${selectedBackup()?.id ?? "the backup id"} to restore it. A safety backup is taken first; the database is replaced at the next start.`
    if (mode() === "import") return "Path of the archive to stage (nothing is imported yet)."
    if (mode() === "import-apply")
      return "Type skip to keep existing rows where they conflict, or replace to take the archive's."
    if (mode() === "forget")
      return `Type ${reads.latest?.projectID ?? "the project id"} to forget this project. It cannot be undone; backups will not bring it back.`
    return "Type stop all to stop every session, job and runtime now."
  }

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={theme.background.base}>
      <box flexDirection="row" flexShrink={0} paddingLeft={1} paddingRight={1} gap={2}>
        <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
          SYSTEM CENTER
        </text>
        <text fg={theme.text.muted} wrapMode="none" truncate>
          {reads.latest?.halt?.halted ? "background work halted, press u to resume · " : ""}
          {SECTIONS.filter((entry) => judged(entry.id) === "failed").length} failed ·{" "}
          {SECTIONS.filter((entry) => judged(entry.id) === "degraded").length} degraded
        </text>
      </box>
      <box flexGrow={1} flexDirection="row" minHeight={0}>
        <box width={26} flexShrink={0} border borderColor={theme.border.base} paddingLeft={1}>
          <For each={SECTIONS}>
            {(entry) => (
              <text
                fg={entry.id === section() ? theme.text.action.primary.selected : tone(judged(entry.id))}
                attributes={entry.id === section() ? TextAttributes.BOLD : undefined}
                onMouseUp={() => (setSection(entry.id), setItem(0))}
                wrapMode="none"
                truncate
              >
                {INDICATOR_GLYPH[judged(entry.id)]} {entry.label}
              </text>
            )}
          </For>
        </box>
        <box
          flexGrow={1}
          flexDirection="column"
          border
          borderColor={theme.border.base}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={tone(judged(section()))} attributes={TextAttributes.BOLD}>
            {SECTIONS.find((entry) => entry.id === section())?.label} · {judged(section())}
          </text>
          <scrollbox flexGrow={1} minHeight={0}>
            <Detail />
            <Show when={mode() === "browse" && actions()}>
              <box paddingTop={1}>
                <HintBar theme={theme} text={actions()} buttons />
              </box>
            </Show>
          </scrollbox>
          <Show when={mode() !== "browse"}>
            <box flexDirection="column" paddingTop={1} flexShrink={0}>
              <text fg={outcomeColor(theme, "warning")} wrapMode="word">
                {prompt()}
              </text>
              <box backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
                <input
                  focused
                  value={draft()}
                  onInput={(value: string) => setDraft(value)}
                  onSubmit={() => void submit()}
                />
              </box>
            </box>
          </Show>
        </box>
      </box>
      <box flexShrink={0} backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
        <HintBar
          theme={theme}
          text={hint()}
        />
      </box>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "system-center",
      render: (route) => {
        const data = (route.data ?? {}) as { readonly sessionID?: string; readonly section?: SectionID }
        const back = () =>
          data.sessionID
            ? context.ui.router.navigate({ type: "session", sessionID: data.sessionID })
            : context.ui.router.navigate({ type: "home" })
        return <SystemCenter context={context} sessionID={data.sessionID} section={data.section} onClose={back} />
      },
    })
    const open = (section: SectionID) => {
      const current = context.ui.router.current()
      const sessionID =
        current.type === "session"
          ? current.sessionID
          : current.type === "plugin"
            ? (current.data as { readonly sessionID?: string } | undefined)?.sessionID
            : undefined
      context.ui.router.navigate({
        type: "plugin",
        name: "system-center",
        id,
        data: { ...(sessionID ? { sessionID } : {}), section },
      })
    }
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "system.center",
          title:
            "System Center: health, security, backups, restore, export, forgetting, offline and Stop-All (/system)",
          group: "System",
          palette: true,
          slash: { name: "system" },
          run: () => open(COMMAND_SECTION.system),
        },
        {
          id: "system.security",
          title: "Security policy, protected resources, grants and denials (/security)",
          group: "System",
          palette: true,
          slash: { name: "security" },
          run: () => open(COMMAND_SECTION.security),
        },
        {
          id: "system.backup",
          title: "Backups: history, back up now, verify and rehearse (/backup)",
          group: "System",
          palette: true,
          slash: { name: "backup" },
          run: () => open(COMMAND_SECTION.backup),
        },
        {
          id: "system.restore",
          title: "Restore a verified backup (/restore)",
          group: "System",
          palette: true,
          slash: { name: "restore" },
          run: () => open(COMMAND_SECTION.restore),
        },
        {
          // In a session /export keeps exporting the transcript; elsewhere it opens the data export.
          id: "system.export",
          title: "Export all harness data to a portable archive (/export outside a session)",
          group: "System",
          palette: true,
          enabled: () => context.ui.router.current().type !== "session",
          slash: { name: "export" },
          run: () => open(COMMAND_SECTION.export),
        },
        {
          id: "system.import",
          title: "Import an exported archive: stage, review, apply (/import)",
          group: "System",
          palette: true,
          slash: { name: "import" },
          run: () => open(COMMAND_SECTION.import),
        },
        {
          id: "system.forget",
          title: "Forget a project and everything kept about it (/forget)",
          group: "System",
          palette: true,
          slash: { name: "forget" },
          run: () => open(COMMAND_SECTION.forget),
        },
        {
          id: "system.offline",
          title: "Offline capabilities and offline mode (/offline)",
          group: "System",
          palette: true,
          slash: { name: "offline" },
          run: () => open(COMMAND_SECTION.offline),
        },
        {
          id: "system.stop-all",
          title: "Emergency Stop-All and resume (/stop-all)",
          group: "System",
          palette: true,
          slash: { name: "stop-all" },
          run: () => open(COMMAND_SECTION["stop-all"]),
        },
      ],
    }))
  },
})
