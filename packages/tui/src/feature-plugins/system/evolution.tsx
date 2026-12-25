import type {
  EvolutionCandidateComparison,
  EvolutionChanges,
  EvolutionCheckpoint,
  EvolutionDiagnostic,
  EvolutionHistoryEntry,
  EvolutionMission,
  EvolutionRelease,
  EvolutionReleasePreview,
  EvolutionRollbackPreview,
  EvolutionRuntimeStatus,
  EvolutionStep,
  EvolutionSyncPreview,
  EvolutionVerificationReport,
  VersionsEntry,
  VersionsStatus,
} from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { Keymap } from "../../context/keymap"
import { useSessionTerminals } from "../../context/session-terminals"
import { HintBar } from "../../ui/hint-bar"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"
import {
  activityLines,
  buildState,
  candidateState,
  COMPARE_CATEGORIES,
  developmentStages,
  mergeState,
  nextStep,
  PANEL_SECTION,
  SECTION_PANEL,
  SECTIONS,
  STAGE_GLYPH,
  stableFacts,
  type Panel,
  type Section,
} from "./evolution-view"

const id = "opencode.evolution"

/** The header the server requires on the person's authorization (`§8.1`): only the person's interface sends it. */
const TRUSTED = { headers: { "x-opencode-client": "tui" } }

type Mode =
  | "browse"
  | "request"
  | "confirm"
  | "steer"
  | "reauthorize"
  | "launch"
  | "run"
  | "sync"
  | "restore"
  | "approve"
  | "rollback"
  | "discard"
  | "abandon"

/** The statuses core can move to cancelled; a releasing or released mission is abandoned or rolled back instead. */
const DISCARDABLE = new Set([
  "draft",
  "authorized",
  "snapshotting",
  "preparing",
  "candidate_ready",
  "developing",
  "paused",
  "blocked",
  "awaiting_approval",
  "failed",
])

/** How many diff lines the Diff section renders (the scroll area pages through them). */
const DIFF_LINES = 400

export type EvolveArgument = {
  readonly panel?: Panel
  readonly mode?: "rollback" | "discard"
  readonly request?: string
  readonly unknown?: string
}

/**
 * `§12.9`: `/evolve status` opens the overview, `test` the Tests section (verification; l launches and tests the
 * candidate), `history` the release history, `rollback` the history with the rollback confirmation open, and `abort` the
 * discard confirmation for the selected mission. Several words are a description: they open the request prompt already
 * typed in. Nothing runs until the person confirms in the studio.
 */
export const evolveArgument = (input?: string): EvolveArgument => {
  const word = (input ?? "").trim().toLowerCase()
  if (word === "" || word === "status") return {}
  if (word === "test") return { panel: "verification" }
  if (word === "history") return { panel: "history" }
  if (word === "rollback") return { panel: "history", mode: "rollback" }
  if (word === "abort") return { mode: "discard" }
  if (/\s/.test(word)) return { request: input!.trim() }
  return { unknown: word }
}

/** Splits a command line into arguments, honouring single and double quotes (no shell runs it). */
export const splitArgs = (text: string) =>
  [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? match[3] ?? "")

const STEP_MARK: Record<string, string> = {
  pending: "○",
  running: "✱",
  passed: "✓",
  failed: "✗",
  skipped: "–",
  invalidated: "↺",
  blocked: "■",
}

const STATUS_LABEL: Record<string, string> = {
  draft: "draft: waiting for your authorization",
  authorized: "authorized: starting",
  snapshotting: "snapshotting the stable installation",
  preparing: "preparing the candidate worktree",
  candidate_ready: "candidate ready: development starting",
  developing: "developing in the candidate",
  paused: "paused: resume to continue",
  blocked: "blocked: needs you",
  awaiting_approval: "verified: waiting for your promotion approval",
  promoting: "approved: the release controller is merging, re-verifying and activating it",
  promoted: "released: running as the stable harness",
  cancelled: "cancelled",
  quarantined: "quarantined",
  failed: "failed",
}

/**
 * `§8.1`: the Evolution Studio's mission view. Opening it grants nothing. `n` records a request as a structured contract
 * and proposes a branch; authorizing (`a`) is the person's own act: they type the branch name, and the request carries
 * the trusted-interface mark the server requires. Preparation (snapshot, worktree, candidate folders) runs in the
 * background and its progress arrives as live events.
 */
export function EvolutionPage(props: {
  context: Plugin.Context
  sessionID?: string
  /** `§12.9` `/evolve status|test|history|rollback|abort`: where the studio opens. */
  initial?: EvolveArgument
  onClose: () => void
}) {
  const theme = props.context.theme
  const toast = useToast()
  const terminals = useSessionTerminals()
  const [panel, setPanelSignal] = createSignal<Panel>("steps")
  const [section, setSection] = createSignal<Section>("overview")
  /** A number key or an action opens a detail panel; the tab row follows it to the panel's section. */
  const setPanel = (next: Panel) => {
    setPanelSignal(next)
    setSection(PANEL_SECTION[next])
  }
  if (props.initial?.panel) setPanel(props.initial.panel)
  const goSection = (delta: number) => {
    const index = SECTIONS.findIndex((item) => item.id === section())
    const next = SECTIONS[(index + delta + SECTIONS.length) % SECTIONS.length]!.id
    setSection(next)
    setPanelSignal(SECTION_PANEL[next])
  }
  const [output, setOutput] = createSignal("")
  const [selected, setSelected] = createSignal(0)
  const [mode, setMode] = createSignal<Mode>("browse")
  const [draft, setDraft] = createSignal("")
  const [tick, setTick] = createSignal(0)
  const [abandonTarget, setAbandonTarget] = createSignal<EvolutionRelease>()
  const location = () => {
    const dir = (
      (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined) ??
      props.context.location
    )?.directory
    return dir ? { location: { directory: dir } } : {}
  }
  /** The location object, kept the same while its directory is, so it never refetches a resource by itself. */
  const stableLocation = createMemo(location, undefined, {
    equals: (a, b) => a.location?.directory === b.location?.directory,
  })
  /**
   * A resource source that changes only when one of its fields does. Solid compares sources with `===`, so a fresh
   * object would refetch on every dependency change (a new missions array after each event) and defeat the throttle.
   */
  const keyed = <T extends Record<string, unknown>>(source: () => T | undefined) =>
    createMemo(source, undefined, {
      equals: (a, b) =>
        a === b ||
        (a !== undefined &&
          b !== undefined &&
          Object.keys(a).length === Object.keys(b).length &&
          Object.keys(a).every((key) => a[key] === b[key])),
    })
  const api = () => props.context.client.experimental.evolution
  const [missions] = createResource(
    keyed(() => ({ tick: tick(), loc: stableLocation() })),
    async ({ loc }) =>
      ((
        await api()
          .missions(loc)
          .catch(() => undefined)
      )?.data ?? []) as ReadonlyArray<EvolutionMission>,
  )
  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (
      type === "evolution.mission.changed" ||
      type === "evolution.step.changed" ||
      type === "evolution.release.changed" ||
      type === "server.connected"
    )
      setTick((v) => v + 1)
  })
  onCleanup(() => unsubscribe())
  /** A discarded mission is gone for the person; only its record stays on the server. */
  const list = createMemo(() => (missions() ?? []).filter((mission) => mission.status !== "cancelled"))
  createEffect(() => {
    if (selected() >= list().length) setSelected(Math.max(0, list().length - 1))
  })
  const current = () => list()[selected()]
  const currentID = createMemo(() => current()?.id)
  const [steps] = createResource(
    keyed(() => ({ tick: tick(), id: currentID(), loc: stableLocation() })),
    async ({ id, loc }) =>
      id
        ? (((
            await api()
              .steps({ ...loc, id })
              .catch(() => undefined)
          )?.data ?? []) as ReadonlyArray<EvolutionStep>)
        : [],
  )
  /**
   * Refreshes are throttled, not debounced: a burst of step events refreshes at most every 400 ms and always once more
   * after the last event, so a steady stream of events can never starve the panes.
   */
  const [settled, setSettled] = createSignal(0)
  let throttle: ReturnType<typeof setTimeout> | undefined
  createEffect(() => {
    const value = tick()
    if (throttle || untrack(settled) === value) return
    throttle = setTimeout(() => {
      throttle = undefined
      setSettled(tick())
    }, 400)
  })
  onCleanup(() => clearTimeout(throttle))
  /** After the person's own action the result is read at once; only background events are throttled. */
  const refreshNow = () => {
    clearTimeout(throttle)
    throttle = undefined
    const next = untrack(tick) + 1
    setSettled(next)
    setTick(next)
  }
  /**
   * What the panes, stages and merge line need whatever section is open: the stable version status, and the selected
   * candidate's runtime, verification, release preview and releases. The Tests, Releases and Terminal panels reuse it
   * rather than reading the same things again.
   */
  const [summaryRead] = createResource(
    keyed(() => ({ tick: settled(), id: currentID(), loc: stableLocation() })),
    async ({ id, loc }) => {
      const read = async <T,>(call: Promise<{ readonly data: T }>) =>
        (await call.catch(() => ({ data: undefined }))).data
      const stable = (await props.context.client.experimental["server.versions"].status().catch(() => undefined)) as
        | VersionsStatus
        | undefined
      const at = Date.now()
      if (!id) return { id, at, stable }
      const input = { ...loc, id }
      const [runtime, verification, preview, releases] = await Promise.all([
        read<EvolutionRuntimeStatus>(api().runtimeStatus(input)),
        read<EvolutionVerificationReport | null>(api().verification(input)),
        read<EvolutionReleasePreview>(api().releasePreview(input)),
        read<ReadonlyArray<EvolutionRelease>>(api().releases(input)),
      ])
      return { id, at, stable, runtime, verification, preview, releases }
    },
  )
  /** The summary, only while it belongs to the selected mission: a refetch after j/k never shows the previous one's state. */
  const summary = createMemo((): Summary | undefined => {
    const value = summaryRead.latest
    if (!value) return undefined
    if (value.id === current()?.id) return value
    return { id: current()?.id, at: value.at, stable: value.stable, loading: true }
  })
  /** While the candidate runs, its log tail is re-read every 2 s so the output pane follows the terminal. */
  const [pulse, setPulse] = createSignal(0)
  const [runtimeRead] = createResource(
    keyed(() => {
      const id = currentID()
      return pulse() > 0 && id ? { pulse: pulse(), id, loc: stableLocation() } : undefined
    }),
    async ({ id, loc }) => ({
      id,
      at: Date.now(),
      status: (
        await api()
          .runtimeStatus({ ...loc, id })
          .catch(() => undefined)
      )?.data,
    }),
  )
  const runtime = createMemo((): EvolutionRuntimeStatus | undefined => {
    const live = runtimeRead.latest
    // Whichever read is newer wins: the pulse while the candidate runs, the summary after an action or event.
    if (live?.status && live.id === current()?.id && live.at > (summary()?.at ?? 0)) return live.status
    return summary()?.runtime
  })
  /** A primitive, so the pulse interval starts and stops only when the candidate does, not on every refresh. */
  const running = createMemo(() => runtime()?.state === "running")
  createEffect(() => {
    if (!running()) return
    const timer = setInterval(() => setPulse((value) => value + 1), 2000)
    onCleanup(() => clearInterval(timer))
  })
  const developing = createMemo(() => current()?.status === "developing")
  const [workPulse, setWorkPulse] = createSignal(0)
  createEffect(() => {
    if (!developing()) return
    const timer = setInterval(() => setWorkPulse((value) => value + 1), 2000)
    onCleanup(() => clearInterval(timer))
  })
  /**
   * What the candidate's agents are doing, read from the newest session the engine opened for this mission (its
   * development or a review), every 2 s while it develops. Found by the mission's mark: the mission itself names its
   * session only once the first step has finished.
   */
  const [workRead] = createResource(
    keyed(() => {
      const id = currentID()
      const directory = current()?.candidate?.source
      return id && directory ? { id, directory, pulse: workPulse(), tick: settled() } : undefined
    }),
    async ({ id, directory }) => {
      const session = (
        await props.context.client.session.list({ directory, limit: 20 }).catch(() => undefined)
      )?.data.find((item) => item.metadata?.evolution_mission === id)
      if (!session) return { id }
      const page = await props.context.client.message
        .list({ sessionID: session.id, limit: 15, order: "desc" })
        .catch(() => undefined)
      return { id, sessionID: session.id, lines: activityLines(page?.data.toReversed() ?? []) }
    },
  )
  const work = createMemo(() => (workRead.latest?.id === currentID() ? workRead.latest : undefined))
  const runningStep = () => steps()?.find((step) => step.status === "running")
  const workText = () =>
    [
      ...(work()?.lines ?? []).slice(-18),
      ...(developing() && runningStep()
        ? [
            `◐ ${runningStep()!.name.replaceAll("_", " ")} is running: ${runningStep()!.summary?.split("\n")[0] || "working…"}`,
          ]
        : []),
      ...(developing() && steps() && !runningStep()
        ? ["! No step is running. If this stays, development was stopped: press p, then s to continue"]
        : []),
    ].join("\n")
  /** The release preview approval is shown and sent with: one source, and only the selected mission's. */
  const approvalPreview = createMemo(() => {
    const preview = summary()?.preview
    return preview && preview.missionID === current()?.id ? preview : undefined
  })
  /** The detail panel's data, read only for the panel shown (each is a real backend read). */
  const [detailRead] = createResource(
    keyed(() => ({ tick: settled(), id: currentID(), panel: panel(), loc: stableLocation() })),
    async ({ id, panel, loc }) => {
      const read = async <T,>(call: Promise<{ readonly data: T }>) =>
        (await call.catch((error: unknown) => ({ data: undefined, error }))).data
      // The release history is the installation's, not a mission's: it reads with or without one.
      if (panel === "history")
        return { id, history: await read<ReadonlyArray<EvolutionHistoryEntry>>(api().history(loc)) }
      if (!id || panel === "steps" || panel === "verification" || panel === "runtime") return { id }
      const input = { ...loc, id }
      if (panel === "changes") return { id, changes: await read<EvolutionChanges>(api().changes(input)) }
      if (panel === "sync") return { id, sync: await read<EvolutionSyncPreview>(api().syncPreview(input)) }
      if (panel === "checkpoints")
        return { id, checkpoints: await read<ReadonlyArray<EvolutionCheckpoint>>(api().checkpoints(input)) }
      if (panel === "diagnostics")
        return { id, diagnostics: await read<ReadonlyArray<EvolutionDiagnostic>>(api().diagnostics(input)) }
      if (panel === "release")
        return {
          id,
          versions: await props.context.client.experimental["server.versions"]
            .list({ limit: 8 })
            .catch(() => undefined),
        }
      // Compare: stable against candidate comes from the verification's comparative checks (from the summary); a second
      // candidate, when one exists, is compared through the backend's candidate comparison.
      const other = list().find((item) => item.id !== id && item.candidate)
      return {
        id,
        changes: await read<EvolutionChanges>(api().changes(input)),
        comparison: other
          ? {
              other,
              result: await read<EvolutionCandidateComparison>(api().compare({ ...loc, first: id, second: other.id })),
            }
          : undefined,
      }
    },
  )
  /** The panel data for the selected mission, with the summary's reads filled in. */
  const detail = createMemo((): Detail | undefined => {
    const value = detailRead.latest
    const own = value && value.id === current()?.id ? value : undefined
    return {
      ...own,
      verification: summary()?.verification,
      releasePreview: approvalPreview(),
      releases: summary()?.releases?.filter((release) => release.missionID === current()?.id),
      runtime: runtime(),
    }
  })
  const state = createMemo(() => {
    const mission = current()
    if (!mission) return undefined
    return candidateState({ mission, runtime: runtime(), verification: summary()?.verification })
  })
  const stages = createMemo(() => {
    const mission = current()
    if (!mission) return []
    return developmentStages({
      mission,
      steps: steps() ?? [],
      verification: summary()?.verification,
      releases: summary()?.releases,
    })
  })
  /** Until the selected mission's own reads land, say so rather than showing "not verified" or "not built". */
  const loading = () => !summary() || summary()?.loading === true
  const merge = createMemo(() =>
    loading() && current()
      ? { ready: false, text: "Reading the candidate's state…" }
      : mergeState({ mission: current(), preview: approvalPreview(), verification: summary()?.verification }),
  )
  const stable = createMemo(() => stableFacts(summary()?.stable))
  const build = createMemo(() =>
    loading() ? "reading…" : buildState({ steps: steps() ?? [], verification: summary()?.verification }),
  )
  const sessions = createMemo(() => {
    const roots = props.context.data.session.list().filter((item) => !item.parentID && !item.time.archived)
    return {
      open: roots.length,
      busy: roots.filter((item) => props.context.data.session.status(item.id) === "running").length,
    }
  })
  /** The candidate output pane: the running candidate's log; otherwise the last command's output, else the newest log. */
  const liveOutput = createMemo(
    () =>
      (runtime()?.state === "running"
        ? runtime()?.log
        : developing()
          ? workText()
          : output() || runtime()?.log || workText()) || "",
  )
  const failed = (what: string) => (error: unknown) => {
    toast.show({ message: `${what}: ${String((error as { message?: string }).message ?? error)}`, variant: "error" })
    return undefined
  }
  /** Calls a trusted action and refreshes; the server refuses anything not sent from the person's interface. */
  const act = async <T,>(what: string, call: () => Promise<{ readonly data: T }>, done: (value: T) => string) => {
    const result = await call().catch(failed(what))
    if (!result) return undefined
    toast.show({ message: done(result.data), variant: "info" })
    refreshNow()
    return result.data
  }
  const explain = () => toast.show({ message: nextStep(current()), variant: "info" })
  /** The selected mission once it has a candidate; before that the key says what to do first instead of failing. */
  const prepared = () => {
    const mission = current()
    if (mission?.candidate) return mission
    explain()
    return undefined
  }
  /** The draft a first Delete asked about; choosing another mission forgets it. */
  const [armed, setArmed] = createSignal<string>()
  const move = (delta: number) => {
    setArmed(undefined)
    setSelected((n) => Math.min(Math.max(0, list().length - 1), Math.max(0, n + delta)))
  }

  const submit = async () => {
    const text = draft().trim()
    if (!text) return
    if (mode() === "request") {
      const result = await api()
        .open({ ...location(), request: text })
        .catch((error: unknown) => ({ error }))
      if ("error" in result) {
        toast.show({
          message: `Could not open the mission: ${String((result.error as { message?: string }).message ?? result.error)}`,
          variant: "error",
        })
        return
      }
      toast.show({ message: `Mission drafted on ${result.data.branch}. ${nextStep(result.data)}`, variant: "info" })
      setSelected(0)
    }
    if (mode() === "confirm") {
      const mission = current()
      if (!mission) return
      // A branch name has no spaces: a sentence here is a description, so keep it and offer it as a request.
      if (/\s/.test(text)) {
        setMode("request")
        toast.show({
          message: `Nothing was authorized: that is a description, not the branch name ${mission.branch}. Press Enter to draft it as a new mission, or Esc to go back`,
          variant: "info",
        })
        return
      }
      const result = await api()
        .authorize({ ...location(), id: mission.id, confirmation: text, revision: mission.revision }, TRUSTED)
        .catch((error: unknown) => ({ error }))
      if ("error" in result) {
        toast.show({
          message: `Not authorized: ${String((result.error as { message?: string }).message ?? result.error)}`,
          variant: "error",
        })
        return
      }
      toast.show({
        message: `Authorized ${mission.branch}: snapshotting the stable installation and preparing the candidate`,
        variant: "success",
      })
    }
    if (mode() === "steer") {
      const mission = current()
      if (!mission) return
      // Read the contract as it stands now, so a requirement added elsewhere since the list loaded is kept.
      const fresh =
        (
          (
            await api()
              .missions(location())
              .catch(() => undefined)
          )?.data ?? []
        ).find((item: EvolutionMission) => item.id === mission.id) ?? mission
      const result = await api()
        .steer({ ...location(), id: mission.id, requirements: [...fresh.contract.requirements, text] }, TRUSTED)
        .catch((error: unknown) => ({ error }))
      if ("error" in result) {
        toast.show({
          message: `Not steered: ${String((result.error as { message?: string }).message ?? result.error)}`,
          variant: "error",
        })
        return
      }
      toast.show({
        message: `Requirement added to ${mission.branch}; affected evidence will be redone`,
        variant: "info",
      })
    }
    if (mode() === "reauthorize") {
      const mission = current()
      if (!mission) return
      await act(
        "Not authorized",
        () => api().reauthorize({ ...location(), id: mission.id, confirmation: text }, TRUSTED),
        () => `${mission.branch} is authorized again; press s to continue development`,
      )
    }
    if (mode() === "run") {
      const mission = current()
      if (!mission) return
      const ran = await act(
        "The candidate did not run",
        () => api().run({ ...location(), id: mission.id, args: splitArgs(text), credentials: [] }, TRUSTED),
        (value) => `candidate exited ${value.exit}`,
      )
      if (ran) {
        setOutput(`$ ${ran.command} (exit ${ran.exit}, ${ran.durationMs} ms)\n${ran.output}`)
        setPanel("runtime")
      }
    }
    if (mode() === "sync") {
      const mission = current()
      const preview = detail()?.sync
      if (!mission) return
      if (!preview) {
        toast.show({ message: "The preview has not loaded (or failed); see diagnostics with 5", variant: "error" })
        return
      }
      const [strategy, confirmation] = text.split(/\s+/)
      if (strategy !== "reset" && strategy !== "merge" && strategy !== "rebase") {
        toast.show({ message: "Type merge, rebase, or reset followed by the branch name", variant: "error" })
        return
      }
      const synced = await act(
        "Not synchronized",
        () =>
          api().sync(
            {
              ...location(),
              id: mission.id,
              strategy,
              proposed: preview.proposed,
              ...(confirmation ? { confirmation } : {}),
            },
            TRUSTED,
          ),
        (value) => value.message,
      )
      if (synced && synced.conflicts.length > 0)
        setOutput(`Conflicts (nothing changed):\n${synced.conflicts.join("\n")}`)
    }
    if (mode() === "rollback") {
      const [releaseID, choice] = text.split(/\s+/)
      if (!releaseID) return
      const preview = await api()
        .rollbackPreview({ ...location(), id: releaseID })
        .then((result: { readonly data: EvolutionRollbackPreview }) => result.data)
        .catch(failed("No rollback preview"))
      if (!preview) return
      if (preview.problems.length > 0) {
        toast.show({ message: `Cannot roll back to ${releaseID}: ${preview.problems.join("; ")}`, variant: "error" })
        return
      }
      await act(
        "Not rolled back",
        () =>
          api().rollback(
            { ...location(), releaseID, confirmation: releaseID, restoreConfig: choice === "restore-config" },
            TRUSTED,
          ),
        (release) =>
          `Rolling back to ${releaseID} through release ${release.id}${preview.configConflicts.length > 0 ? `; ${preview.configConflicts.length} configuration file(s) ${choice === "restore-config" ? "will be restored from the release" : "kept as they are"}` : ""}`,
      )
      setPanel("history")
    }
    if (mode() === "approve") {
      const mission = current()
      const preview = approvalPreview()
      if (!mission) return
      // Approve exactly what the confirmation showed: if the candidate or the stable base moved since, show it again.
      const fresh = await api()
        .releasePreview({ ...location(), id: mission.id })
        .then((result: { readonly data: EvolutionReleasePreview }) => result.data)
        .catch(() => undefined)
      if (
        preview &&
        fresh &&
        (fresh.candidateCommit !== preview.candidateCommit || fresh.expectedBase !== preview.expectedBase)
      ) {
        toast.show({
          message: "The candidate or the stable branch changed since this confirmation was shown; review it again",
          variant: "error",
        })
        refreshNow()
        return
      }
      if (!preview || preview.refusals.length > 0) {
        toast.show({
          message: preview
            ? `Not approvable yet: ${preview.refusals.join("; ")}`
            : "The release preview has not loaded; see 8",
          variant: "error",
        })
        return
      }
      await act(
        "Not approved",
        () =>
          api().approve(
            {
              ...location(),
              id: mission.id,
              confirmation: text,
              candidateCommit: preview.candidateCommit,
              expectedBase: preview.expectedBase,
            },
            TRUSTED,
          ),
        (release) =>
          `Approved: release ${release.id} merges, rebuilds and re-verifies ${mission.branch}, then activates at a safe point`,
      )
      setPanel("release")
    }
    if (mode() === "restore") {
      const mission = current()
      const newest = detail()?.checkpoints?.[0]
      const [first, second] = text.split(/\s+/)
      const checkpoint = second ? first : newest?.id
      const confirmation = second ?? first
      if (!mission) return
      if (!checkpoint || !confirmation) {
        toast.show({ message: "No checkpoint to restore yet; press c to save one", variant: "error" })
        return
      }
      await act(
        "Not restored",
        () => api().restore({ ...location(), id: mission.id, checkpoint, confirmation }, TRUSTED),
        () => `Restored ${checkpoint}; the earlier state was checkpointed first`,
      )
    }
    if (mode() === "discard") {
      const mission = current()
      if (!mission) return
      if (text !== mission.branch) {
        toast.show({ message: `Type ${mission.branch} exactly to discard it; nothing changed`, variant: "error" })
        return
      }
      await act(
        "Not discarded",
        () => api().cancel({ ...location(), id: mission.id }, TRUSTED),
        (value) =>
          value.status === "cancelled"
            ? `Discarded ${mission.branch}; its authority is revoked and the stable installation is untouched`
            : `${mission.branch} is ${value.status.replaceAll("_", " ")}: it was not discarded`,
      )
    }
    if (mode() === "abandon") {
      const target = abandonTarget()
      if (!target) return
      if (text !== target.id) {
        toast.show({ message: `Type ${target.id} exactly to abandon it; nothing changed`, variant: "error" })
        return
      }
      await act(
        "Not abandoned",
        () => api().abandonRelease({ ...location(), id: target.id }, TRUSTED),
        (release) => `Release ${release.id} is ${release.status.replaceAll("_", " ")}`,
      )
      setAbandonTarget(undefined)
    }
    if (mode() === "launch") {
      const mission = current()
      const sessionID = props.sessionID
      if (!mission || !sessionID) return
      const credentials = text === "-" ? [] : text.split(/[\s,]+/).filter(Boolean)
      setOutput("")
      const launched = await act(
        "The candidate did not start",
        () => api().launch({ ...location(), id: mission.id, sessionID, credentials }, TRUSTED),
        () => `Candidate ${mission.branch} is running in a terminal of this session`,
      )
      const ptyID = launched?.runtime?.ptyID
      if (ptyID) {
        // The candidate's terminal opens focused in the session; the terminal pane owns its keys while focused.
        await terminals.refresh(sessionID).catch(() => undefined)
        await terminals.selectTerminal(sessionID, ptyID, { focus: true })
        props.context.ui.router.navigate({ type: "session", sessionID })
      }
    }
    setDraft("")
    setMode("browse")
    refreshNow()
  }
  const startInput = (next: Mode) => {
    setDraft("")
    setMode(next)
  }
  if (props.initial?.request) {
    setDraft(props.initial.request)
    setMode("request")
  }
  // `/evolve rollback` and `/evolve abort` open their confirmation once the missions have loaded; nothing is sent yet.
  let applied = !props.initial?.mode
  createEffect(() => {
    if (applied || missions.loading) return
    applied = true
    if (props.initial?.mode === "rollback") return startInput("rollback")
    const mission = current()
    if (!mission) return toast.show({ message: "No evolution mission to abort", variant: "info" })
    if (!DISCARDABLE.has(mission.status))
      return toast.show({
        message:
          mission.status === "promoting"
            ? "Its release is under way: abandon the release with z instead"
            : `A ${mission.status.replaceAll("_", " ")} mission cannot be aborted`,
        variant: "info",
      })
    startInput("discard")
  })

  Keymap.createLayer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Close evolution studio",
        group: "Evolution",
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
            { bind: "up", title: "Previous", group: "Evolution", run: () => move(-1) },
            { bind: "k", title: "Previous", group: "Evolution", run: () => move(-1) },
            { bind: "down", title: "Next", group: "Evolution", run: () => move(1) },
            { bind: "j", title: "Next", group: "Evolution", run: () => move(1) },
            { bind: "r", title: "Refresh", group: "Evolution", run: () => setTick((v) => v + 1) },
            { bind: "tab", title: "Next studio section", group: "Evolution", run: () => goSection(1) },
            { bind: "shift+tab", title: "Previous studio section", group: "Evolution", run: () => goSection(-1) },
            {
              bind: "i",
              title: "Attach to the candidate terminal",
              group: "Evolution",
              run: async () => {
                const mission = current()
                const ptyID = runtime()?.runtime?.ptyID ?? mission?.runtime?.ptyID
                const sessionID = runtime()?.runtime?.sessionID ?? mission?.runtime?.sessionID
                if (!ptyID || !sessionID || runtime()?.state !== "running") {
                  toast.show({ message: "The candidate is not running; press l to launch it", variant: "info" })
                  return
                }
                await terminals.refresh(sessionID).catch(() => undefined)
                if (!terminals.get(sessionID).terminals.some((terminal) => terminal.id === ptyID)) {
                  toast.show({
                    message: "The candidate's terminal is no longer open; press m to restart it",
                    variant: "error",
                  })
                  refreshNow()
                  return
                }
                await terminals.selectTerminal(sessionID, ptyID, { focus: true })
                props.context.ui.router.navigate({ type: "session", sessionID })
              },
            },
            {
              bind: "h",
              title: "Detach the candidate terminal (the candidate keeps running)",
              group: "Evolution",
              run: async () => {
                const mission = current()
                const ptyID = runtime()?.runtime?.ptyID ?? mission?.runtime?.ptyID
                const sessionID = runtime()?.runtime?.sessionID ?? mission?.runtime?.sessionID
                if (!ptyID || !sessionID || terminals.get(sessionID).selectedTerminalID !== ptyID) {
                  toast.show({ message: "The candidate terminal is not attached in its session", variant: "info" })
                  return
                }
                await terminals.selectTerminal(sessionID, null)
                toast.show({
                  message: `Detached: ${mission?.branch ?? "the candidate"} keeps running in its terminal; press i to attach again`,
                  variant: "info",
                })
              },
            },
            {
              bind: "m",
              title: "Restart the candidate runtime (stop it, then launch again)",
              group: "Evolution",
              run: async () => {
                const mission = prepared()
                if (!mission) return
                if (!props.sessionID) {
                  toast.show({
                    message: "Open /evolve from a session to launch the candidate in one of its terminals",
                    variant: "info",
                  })
                  return
                }
                // Read the runtime now rather than trusting the last refresh.
                const now = await api()
                  .runtimeStatus({ ...location(), id: mission.id })
                  .then((result: { readonly data: EvolutionRuntimeStatus }) => result.data)
                  .catch(() => undefined)
                if (now?.state === "running") {
                  const stopped = await act(
                    "Not stopped",
                    () => api().stopRuntime({ ...location(), id: mission.id }, TRUSTED),
                    () => `Stopped ${mission.branch}; choose what to share with the new run`,
                  )
                  if (!stopped) return
                }
                setPanel("runtime")
                startInput("launch")
                // Offer the same environment variable names as the last run (names only; the values stay with you).
                setDraft((now?.runtime ?? mission.runtime)?.credentials.join(", ") ?? "")
              },
            },
            { bind: "n", title: "New mission from a request", group: "Evolution", run: () => setMode("request") },
            {
              bind: "a",
              title: "Authorize a drafted mission, or approve a verified candidate for release (type its branch name)",
              group: "Evolution",
              run() {
                if (current()?.status === "draft") setMode("confirm")
                if (current()?.status === "awaiting_approval") {
                  setPanel("release")
                  startInput("approve")
                }
                if (current()?.status !== "draft" && current()?.status !== "awaiting_approval") explain()
              },
            },
            {
              bind: "s",
              title: "Start or resume development of the selected mission",
              group: "Evolution",
              run: async () => {
                const mission = current()
                if (
                  !mission ||
                  (mission.status !== "candidate_ready" && mission.status !== "blocked" && mission.status !== "paused")
                )
                  return explain()
                const result = await api()
                  .start({ ...location(), id: mission.id }, TRUSTED)
                  .catch((error: unknown) => ({ error }))
                if ("error" in result) {
                  toast.show({
                    message: `Not started: ${String((result.error as { message?: string }).message ?? result.error)}`,
                    variant: "error",
                  })
                  return
                }
                toast.show({ message: `Developing ${mission.branch} in its candidate`, variant: "info" })
                refreshNow()
              },
            },
            {
              bind: "e",
              title: "Steer the selected mission: add a requirement",
              group: "Evolution",
              run() {
                const status = current()?.status
                if (status && !["draft", "cancelled", "quarantined", "failed"].includes(status)) return setMode("steer")
                explain()
              },
            },
            {
              bind: "p",
              title: "Pause development of the selected mission",
              group: "Evolution",
              run: async () => {
                const mission = current()
                if (mission?.status !== "developing") return explain()
                await act(
                  "Not paused",
                  () => api().pause({ ...location(), id: mission.id }, TRUSTED),
                  () => `Paused ${mission.branch}; press s to resume`,
                )
              },
            },
            {
              bind: "g",
              title: "Grant the selected mission its authority again (type its branch name)",
              group: "Evolution",
              run: () => prepared() && startInput("reauthorize"),
            },
            {
              bind: "f",
              title: "Repair a candidate an interrupted sync left mid-merge or off its branch",
              group: "Evolution",
              run: async () => {
                const mission = prepared()
                if (!mission) return
                await act(
                  "Not repaired",
                  () => api().repair({ ...location(), id: mission.id }, TRUSTED),
                  () => `${mission.branch} is back on its branch`,
                )
                setPanel("diagnostics")
              },
            },
            {
              bind: "l",
              title: "Launch & test the candidate in a terminal of this session",
              group: "Evolution",
              run() {
                if (!prepared()) return
                if (!props.sessionID) {
                  toast.show({
                    message:
                      "Open /evolve from a session to launch the candidate in one of its terminals; u runs a single candidate command instead",
                    variant: "info",
                  })
                  return
                }
                startInput("launch")
              },
            },
            {
              bind: "t",
              title: "Stop the candidate runtime",
              group: "Evolution",
              run: async () => {
                const mission = current()
                if (!mission?.runtime) return
                await act(
                  "Not stopped",
                  () => api().stopRuntime({ ...location(), id: mission.id }, TRUSTED),
                  () => `Stopped candidate ${mission.branch}`,
                )
              },
            },
            {
              bind: "u",
              title: "Run one candidate command (accessible alternative to the terminal)",
              group: "Evolution",
              run: () => prepared() && startInput("run"),
            },
            {
              bind: "b",
              title: "Build the candidate (install and typecheck)",
              group: "Evolution",
              run: async () => {
                const mission = prepared()
                if (!mission) return
                toast.show({ message: `Building ${mission.branch}…`, variant: "info" })
                const evidence = await act(
                  "Build failed to run",
                  () => api().build({ ...location(), id: mission.id }, TRUSTED),
                  (value) => `${value.filter((item) => item.exit === 0).length}/${value.length} build checks pass`,
                )
                if (evidence) {
                  setOutput(
                    evidence
                      .map((item) => `$ ${item.command} (exit ${item.exit})\n${item.output.slice(-1500)}`)
                      .join("\n\n"),
                  )
                  setPanel("runtime")
                }
              },
            },
            {
              bind: "y",
              title: "Reset & Pull Latest: preview, then merge, rebase or reset",
              group: "Evolution",
              run() {
                if (!prepared()) return
                setPanel("sync")
                startInput("sync")
              },
            },
            {
              bind: "c",
              title: "Save a candidate checkpoint",
              group: "Evolution",
              run: async () => {
                const mission = prepared()
                if (!mission) return
                await act(
                  "No checkpoint",
                  () => api().checkpoint({ ...location(), id: mission.id }, TRUSTED),
                  (value) => `Checkpoint ${value.id} saved`,
                )
                setPanel("checkpoints")
              },
            },
            {
              bind: "o",
              title: "Restore a checkpoint (type the branch name)",
              group: "Evolution",
              run() {
                if (!prepared()) return
                setPanel("checkpoints")
                startInput("restore")
              },
            },
            { bind: "1", title: "Show development steps", group: "Evolution", run: () => setPanel("steps") },
            { bind: "2", title: "Show changed files and diff", group: "Evolution", run: () => setPanel("changes") },
            { bind: "3", title: "Show Reset & Pull Latest preview", group: "Evolution", run: () => setPanel("sync") },
            { bind: "4", title: "Show checkpoints", group: "Evolution", run: () => setPanel("checkpoints") },
            { bind: "5", title: "Show recovery diagnostics", group: "Evolution", run: () => setPanel("diagnostics") },
            { bind: "6", title: "Show candidate runtime and logs", group: "Evolution", run: () => setPanel("runtime") },
            {
              bind: "7",
              title: "Show the latest verification report",
              group: "Evolution",
              run: () => setPanel("verification"),
            },
            {
              bind: "8",
              title: "Show the release preview and releases",
              group: "Evolution",
              run: () => setPanel("release"),
            },
            {
              bind: "9",
              title: "Show the release history (/evolve history)",
              group: "Evolution",
              run: () => setPanel("history"),
            },
            {
              bind: "d",
              title: "Roll back to a retained release (/evolve rollback: type its id)",
              group: "Evolution",
              run() {
                setPanel("history")
                startInput("rollback")
              },
            },
            {
              bind: "z",
              title: "Abandon a waiting release, or roll back an activated one",
              group: "Evolution",
              run: async () => {
                const mission = current()
                if (!mission) return
                const target = detail()?.releases?.find((release) =>
                  ["approved", "blocked", "pending_restart", "activated"].includes(release.status),
                )
                setPanel("release")
                if (!target) {
                  toast.show({ message: "No waiting or activated release for this mission; see 8", variant: "info" })
                  return
                }
                setAbandonTarget(target)
                startInput("abandon")
              },
            },
            {
              bind: "w",
              title: "Resume a blocked release (after finishing the work it waited for)",
              group: "Evolution",
              run: async () => {
                const mission = current()
                if (!mission) return
                const blocked = detail()?.releases?.find((release) => release.status === "blocked")
                if (!blocked) {
                  setPanel("release")
                  toast.show({ message: "No blocked release for this mission; see 8", variant: "info" })
                  return
                }
                await act(
                  "Not resumed",
                  () => api().resumeRelease({ ...location(), id: blocked.id }, TRUSTED),
                  () => `Release ${blocked.id} resumed`,
                )
              },
            },
            {
              bind: "v",
              title: "Verify the candidate (tests, regression, security, migration rehearsal, review…)",
              group: "Evolution",
              run: async () => {
                const mission = prepared()
                if (!mission) return
                await act(
                  "Not verified",
                  () => api().verify({ ...location(), id: mission.id }, TRUSTED),
                  () => `Verifying ${mission.branch}; results appear under 7`,
                )
                setPanel("verification")
              },
            },
            {
              bind: "return",
              title: "Watch the development session: every command with its full output",
              group: "Evolution",
              run() {
                const sessionID = work()?.sessionID
                if (sessionID) {
                  toast.show({
                    message: "Esc here stops the agent. To leave it working, type /evolve to come back",
                    variant: "warning",
                  })
                  return props.context.ui.router.navigate({ type: "session", sessionID })
                }
                explain()
              },
            },
            {
              bind: "x,delete,backspace",
              title: "Discard the selected mission (a draft: press twice; a candidate: type its branch name)",
              group: "Evolution",
              run: async () => {
                const mission = current()
                if (!mission) return
                if (!DISCARDABLE.has(mission.status)) {
                  toast.show({
                    message:
                      mission.status === "promoting"
                        ? "Its release is under way: abandon the release with z instead"
                        : `A ${mission.status.replaceAll("_", " ")} mission cannot be discarded`,
                    variant: "info",
                  })
                  return
                }
                // A draft has no candidate to lose: a second press is enough.
                if (mission.status === "draft") {
                  if (armed() !== mission.id) {
                    setArmed(mission.id)
                    toast.show({ message: `Press Delete again to discard ${mission.branch}`, variant: "warning" })
                    return
                  }
                  setArmed(undefined)
                  await act(
                    "Not discarded",
                    () => api().cancel({ ...location(), id: mission.id }, TRUSTED),
                    () => `Discarded ${mission.branch}`,
                  )
                  return
                }
                startInput("discard")
              },
            },
          ]),
    ],
  }))

  const promptText = () => {
    const branch = current()?.branch ?? "the branch name"
    if (mode() === "request")
      return "Describe the upgrade (a fix, a feature, a better command…). It becomes a contract you can review; it grants nothing."
    if (mode() === "steer")
      return "Add a requirement. The contract is revised and the tests, implementation and checks it affects are redone."
    if (mode() === "reauthorize")
      return `Type ${branch} to give this mission its authority back (it ended with a restart or expiry).`
    if (mode() === "launch")
      return "Environment variables to share with the candidate (for example a model provider key), comma-separated; type - for none. Nothing else of yours reaches it."
    if (mode() === "run")
      return 'Arguments for one candidate command, for example: run "hello" or --version. Its output appears in the Terminal section.'
    if (mode() === "sync")
      return `Type merge or rebase to keep the candidate's work, or reset ${branch} to discard it (a checkpoint is saved first either way).`
    if (mode() === "rollback")
      return "Type the id of the retained release to return to; add restore-config to also restore its configuration (today's is kept beside it). The database is never replaced: a release that cannot read today's data is refused with the reason."
    if (mode() === "approve")
      return `Type ${branch} to approve this exact candidate commit for release onto ${approvalPreview()?.targetBranch ?? "the stable branch"}. It is merged, rebuilt and re-verified before anything is activated.`
    if (mode() === "restore")
      return `Type ${branch} to restore the newest checkpoint, or a checkpoint id then the branch name.`
    if (mode() === "discard") return `Type ${branch} to discard this candidate.`
    if (mode() === "abandon") return `Type ${abandonTarget()?.id ?? "the release id"} to abandon this release.`
    return `Type ${branch} to give this mission candidate-write authority. The stable installation is snapshotted first. To ask for something else, press Esc, then n.`
  }
  /** `§12.6`: what a destructive or trusted step will do, from the previews the backend returned, shown before it runs. */
  const confirmation = createMemo((): { readonly title: string; readonly lines: ReadonlyArray<string> } | undefined => {
    const mission = current()
    if (mode() === "sync") {
      const sync = detail()?.sync
      if (!sync)
        return { title: "CONFIRM RESET & PULL", lines: ["The preview has not loaded; nothing runs until it does."] }
      return {
        title: "CONFIRM RESET & PULL",
        lines: [
          `${sync.branch} at ${sync.current.slice(0, 10)} → ${sync.source} at ${sync.proposed.slice(0, 10)}: ${sync.upToDate ? "already up to date" : `${sync.behind} new commit(s)`}, ${sync.ahead} candidate commit(s)`,
          `merge: ${sync.effects.merge}`,
          `rebase: ${sync.effects.rebase}`,
          `reset (discards candidate work): ${sync.effects.reset}`,
          ...(sync.conflicting.length > 0 ? [`conflicting files: ${sync.conflicting.join(", ")}`] : []),
        ],
      }
    }
    if (mode() === "discard" && mission)
      return {
        title: "CONFIRM DISCARD CANDIDATE",
        lines: [
          `${mission.branch} stops developing and its authority is revoked.`,
          "Its worktree is kept for inspection; the stable installation, its sessions and its database are not touched.",
          ...(runtime()?.state === "running"
            ? ["Its running terminal is still open: stop it with t first if you want it closed."]
            : []),
        ],
      }
    if (mode() === "approve") {
      const preview = approvalPreview()
      if (!preview)
        return {
          title: "CONFIRM MERGE AND ACTIVATION",
          lines: ["The release preview has not loaded; approval waits for it."],
        }
      return {
        title: "CONFIRM MERGE AND ACTIVATION",
        lines:
          preview.refusals.length > 0
            ? [`Not approvable: ${preview.refusals.join("; ")}`]
            : [
                `candidate ${preview.candidateCommit.slice(0, 10)} onto ${preview.targetBranch} at ${preview.expectedBase.slice(0, 10)}`,
                `${preview.changedFiles.length} changed file(s) · ${preview.migrationPlan.length > 0 ? `migrations ${preview.migrationPlan.join(", ")}` : "no new migrations"}`,
                "The merge is rebuilt and re-verified, then activated at a safe point; a failed gate restores the previous version.",
              ],
      }
    }
    if (mode() === "rollback")
      return {
        title: "CONFIRM ROLLBACK",
        lines: [
          `${(detail()?.history ?? []).filter((entry) => entry.intact && entry.manifest.status !== "pruned").length} retained release(s) are listed above.`,
          "The release is checked against today's data first; configuration is kept unless you add restore-config.",
        ],
      }
    if (mode() === "restore") {
      const newest = detail()?.checkpoints?.[0]
      return {
        title: "CONFIRM CHECKPOINT RESTORE",
        lines: [
          newest
            ? `newest checkpoint ${newest.id} · ${newest.label} · head ${newest.head.slice(0, 10)}`
            : "No checkpoint has loaded yet.",
          "The current candidate state is checkpointed first.",
        ],
      }
    }
    if (mode() === "abandon") {
      const target = abandonTarget()
      if (!target) return undefined
      return {
        title: target.status === "activated" ? "CONFIRM ROLLBACK OF ACTIVATED RELEASE" : "CONFIRM ABANDON RELEASE",
        lines: [
          `release ${target.id} is ${target.status.replaceAll("_", " ")}`,
          target.status === "activated"
            ? "The previous version is restored."
            : "It stops waiting; nothing is activated.",
        ],
      }
    }
    return undefined
  })
  const sectionHint = () => {
    if (mode() !== "browse") return "Enter Submit · Esc Cancel (command keys work again after Esc)"
    const common = "Tab Sections · j/k Mission · Esc Stable work"
    if (section() === "overview") return `Enter Watch full session · n New · a Auth/Approve · s Start · p Pause · e Steer · x/Del Discard · ${common}`
    if (section() === "develop")
      return `Enter Watch full session · s Start/Resume · p Pause · e Edit requirements · c Checkpoint · o Restore · y Reset & Pull · b Build · f Repair · 3/4/5 · ${common}`
    if (section() === "terminal")
      return `l Launch · i Attach · h Detach · m Restart · t Stop · u Run one command · ${common}`
    if (section() === "diff") return `r Refresh · ${common}`
    if (section() === "tests") return `v Run verification · b Build · ${common}`
    if (section() === "compare") return `v Re-verify · ${common}`
    return `a Approve · w Resume · z Abandon · d Roll back · 9 History · ${common}`
  }
  /** The title of the session the candidate's terminal belongs to, not its id. */
  const terminalSession = () => {
    const id = runtime()?.runtime?.sessionID ?? current()?.runtime?.sessionID
    if (!id) return "a session"
    return props.context.data.session.get(id)?.title?.trim() || "an untitled session"
  }
  const stateColor = (value?: string) =>
    value === "failed" || value === "quarantined" || value === "blocked"
      ? outcomeColor(theme, "warning")
      : value === "awaiting approval" || value === "running" || value === "released"
        ? outcomeColor(theme, "success")
        : theme.text.base

  return (
    <box
      flexDirection="column"
      width="100%"
      height="100%"
      backgroundColor={theme.background.base}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
      gap={1}
    >
      <box flexDirection="row" justifyContent="space-between" width="100%" flexShrink={0}>
        <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
          OPENCODE / EVOLVE
        </text>
        <text
          fg={
            summary()?.stable
              ? stable().safeBoot
                ? outcomeColor(theme, "warning")
                : outcomeColor(theme, "success")
              : theme.text.muted
          }
        >
          {summary()?.stable
            ? stable().safeBoot
              ? `Stable protected · ${stable().safeBoot}`
              : `Stable protected${current()?.pins ? ` · pinned ${current()!.pins!.commit.slice(0, 10)}` : ""}`
            : "Stable status loading"}
        </text>
      </box>
      <box flexDirection="row" width="100%" flexShrink={0} gap={1}>
        <box
          flexDirection="column"
          flexGrow={1}
          flexBasis={0}
          border
          borderColor={theme.border.base}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
            STABLE
          </text>
          <text fg={theme.text.base} wrapMode="none" truncate>
            {stable().version} · {summary()?.stable ? "Running" : "status not read"}
          </text>
          <text fg={theme.text.base} wrapMode="none" truncate>
            User sessions: {sessions().open} open · {sessions().busy} working
          </text>
          <text fg={theme.text.muted} wrapMode="none" truncate>
            Production database{stable().knownGood ? ` · known good ${stable().knownGood}` : ""}
          </text>
        </box>
        <box
          flexDirection="column"
          flexGrow={1}
          flexBasis={0}
          border
          borderColor={theme.border.base}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
            CANDIDATE
          </text>
          <text fg={theme.text.base} wrapMode="none" truncate>
            {current()?.branch ?? "No mission yet: press n"}
          </text>
          <text fg={theme.text.muted} wrapMode="none" truncate>
            {current()?.candidate ? "Isolated worktree, process and database" : "No candidate created yet"}
          </text>
          <text
            fg={build() === "build failed" ? outcomeColor(theme, "warning") : theme.text.muted}
            wrapMode="none"
            truncate
          >
            Candidate build: {build()}
          </text>
          <text fg={stateColor(state())} wrapMode="none" truncate>
            Candidate: {state() ?? "none"}
            {current()?.status === "cancelled" && runtime()?.state === "running" ? " · terminal still running" : ""}
            {runtime()?.state === "exited" && typeof runtime()?.exitCode === "number"
              ? ` · last run exited ${runtime()!.exitCode}`
              : ""}
          </text>
        </box>
      </box>
      <box flexDirection="row" flexShrink={0} flexWrap="wrap" columnGap={2} paddingLeft={1}>
        <For each={SECTIONS}>
          {(item) => (
            <text
              flexShrink={0}
              fg={item.id === section() ? theme.text.identity.base : theme.text.muted}
              attributes={item.id === section() ? TextAttributes.BOLD | TextAttributes.UNDERLINE : undefined}
              onMouseUp={() => {
                if (mode() !== "browse") return
                setSection(item.id)
                setPanelSignal(SECTION_PANEL[item.id])
              }}
            >
              {item.label}
            </text>
          )}
        </For>
        <text flexShrink={0} fg={theme.text.muted}>· {list().length} mission(s)</text>
      </box>
      <scrollbox flexGrow={1} minHeight={0}>
        <Show
          when={list().length > 0}
          fallback={
            <box flexDirection="column">
              <text fg={theme.text.muted}>
                No evolution missions. Press n to describe an upgrade; nothing is authorized until you confirm it.
              </text>
              <Show when={panel() === "history"}>
                <box flexDirection="column" paddingTop={1}>
                  <DetailPanel theme={theme} panel="history" detail={detail()} output="" />
                </box>
              </Show>
            </box>
          }
        >
          <Show when={section() === "overview"}>
            <box flexDirection="column">
              <For each={list()}>
                {(mission, idx) => (
                  <box
                    flexDirection="column"
                    backgroundColor={idx() === selected() ? theme.background.raised.base : theme.background.base}
                    paddingLeft={1}
                    onMouseUp={() => mode() === "browse" && move(idx() - selected())}
                  >
                    <text
                      fg={
                        mission.status === "failed" || mission.status === "quarantined" || mission.status === "blocked"
                          ? outcomeColor(theme, "warning")
                          : mission.status === "awaiting_approval"
                            ? outcomeColor(theme, "success")
                            : theme.text.base
                      }
                      wrapMode="none"
                      truncate
                    >
                      {idx() === selected() ? "▸ " : "  "}
                      {mission.branch} · {STATUS_LABEL[mission.status] ?? mission.status}
                    </text>
                  </box>
                )}
              </For>
              <Show when={current()}>
                {(mission) => (
                  <box flexDirection="column" paddingTop={1} paddingLeft={1}>
                    <text fg={theme.text.base} wrapMode="word">
                      {mission().contract.objective}
                    </text>
                    <text fg={theme.text.muted} wrapMode="word">
                      kind {mission().contract.kind.replaceAll("_", " ")} · affects{" "}
                      {mission().contract.affectedComponents.join(", ") || "found during inspection"}
                    </text>
                    <Show when={mission().snapshot}>
                      {(snapshot) => (
                        <text
                          fg={snapshot().restorable ? theme.text.muted : outcomeColor(theme, "warning")}
                          wrapMode="word"
                        >
                          snapshot {snapshot().id} · commit {snapshot().commit.slice(0, 10)} · {snapshot().dirtyFiles}{" "}
                          uncommitted · {snapshot().untrackedFiles} untracked ·{" "}
                          {snapshot().restorable ? "restorable" : `not restorable: ${snapshot().problems.join("; ")}`}
                        </text>
                      )}
                    </Show>
                    <Show when={mission().pins}>
                      {(pins) => (
                        <text fg={theme.text.muted}>
                          pinned stable {pins().commit.slice(0, 10)} · executable {pins().executableHash.slice(0, 12)}
                        </text>
                      )}
                    </Show>
                    <Show when={mission().candidate}>
                      {(candidate) => (
                        <text fg={theme.text.muted} wrapMode="word">
                          candidate {candidate().source}
                        </text>
                      )}
                    </Show>
                    <Show when={mission().reason}>
                      {(reason) => (
                        <text fg={outcomeColor(theme, "warning")} wrapMode="word">
                          {reason()}
                        </text>
                      )}
                    </Show>
                    <box flexDirection="row" gap={1} paddingTop={1}>
                      <box
                        flexDirection="column"
                        width={30}
                        flexShrink={0}
                        border
                        borderColor={theme.border.base}
                        paddingLeft={1}
                        paddingRight={1}
                      >
                        <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
                          Development stages
                        </text>
                        <For each={stages()}>
                          {(stage) => (
                            <text
                              fg={
                                stage.mark === "failed"
                                  ? outcomeColor(theme, "warning")
                                  : stage.mark === "done"
                                    ? theme.text.base
                                    : theme.text.muted
                              }
                              wrapMode="none"
                              truncate
                            >
                              {STAGE_GLYPH[stage.mark]} {stage.name}
                              {stage.note ? ` · ${stage.note}` : ""}
                            </text>
                          )}
                        </For>
                      </box>
                      <box
                        flexDirection="column"
                        flexGrow={1}
                        border
                        borderColor={theme.border.base}
                        paddingLeft={1}
                        paddingRight={1}
                      >
                        <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
                          Live candidate output
                        </text>
                        <text fg={theme.text.base} wrapMode={developing() ? "none" : "word"} truncate={developing()}>
                          {liveOutput()
                            ? liveOutput().split("\n").slice(-20).join("\n")
                            : mission().candidate
                              ? developing()
                                ? "Development is starting; its commands appear here"
                                : "No output yet: launch (l), run a command (u) or build (b) the candidate."
                              : nextStep(mission())}
                        </text>
                      </box>
                    </box>
                  </box>
                )}
              </Show>
            </box>
          </Show>
          <Show when={section() === "develop" ? current() : undefined}>
            {(mission) => (
              <box flexDirection="column" paddingLeft={1}>
                <text fg={theme.text.base} wrapMode="word">
                  {mission().branch} · {STATUS_LABEL[mission().status] ?? mission().status}
                </text>
                <text fg={theme.text.muted}>
                  requirements{mission().contractRevision ? ` · contract revision ${mission().contractRevision}` : ""}
                </text>
                <For each={mission().contract.requirements}>
                  {(line) => (
                    <text fg={theme.text.base} wrapMode="word">
                      • {line}
                    </text>
                  )}
                </For>
                <For each={mission().contract.acceptanceCriteria}>
                  {(line) => (
                    <text fg={theme.text.muted} wrapMode="word">
                      ✓ {line}
                    </text>
                  )}
                </For>
                <For each={mission().contract.clarifications}>
                  {(line) => (
                    <text fg={outcomeColor(theme, "warning")} wrapMode="word">
                      ? {line}
                    </text>
                  )}
                </For>
                <For
                  each={[
                    { label: "preserve", lines: mission().contract.preserve },
                    { label: "security boundaries", lines: mission().contract.securityBoundaries },
                    { label: "migration compatibility", lines: mission().contract.migration },
                    { label: "verification", lines: mission().contract.verification },
                  ].filter((group) => group.lines.length > 0)}
                >
                  {(group) => (
                    <text fg={theme.text.muted} wrapMode="word">
                      {group.label}: {group.lines.join("; ")}
                    </text>
                  )}
                </For>
                <Show when={(steps() ?? []).length > 0}>
                  <box flexDirection="column" paddingTop={1}>
                    <text fg={theme.text.muted}>task workflow</text>
                    <For each={steps() ?? []}>
                      {(step) => (
                        <text
                          fg={
                            step.status === "failed"
                              ? outcomeColor(theme, "warning")
                              : step.status === "passed"
                                ? theme.text.base
                                : theme.text.muted
                          }
                          wrapMode="none"
                          truncate
                        >
                          {STEP_MARK[step.status] ?? "·"} {step.name.replaceAll("_", " ")}
                          {step.attempts > 1 ? ` ×${step.attempts}` : ""}
                          {step.summary ? ` · ${step.summary.split("\n")[0]}` : ""}
                        </text>
                      )}
                    </For>
                  </box>
                </Show>
                <Show when={panel() !== "steps"}>
                  <box flexDirection="column" paddingTop={1}>
                    <DetailPanel theme={theme} panel={panel()} detail={detail()} output={output()} />
                  </box>
                </Show>
              </box>
            )}
          </Show>
          <Show when={section() !== "overview" && section() !== "develop" && current()}>
            <box flexDirection="column" paddingLeft={1}>
              <text fg={theme.text.muted} wrapMode="none" truncate>
                {current()!.branch} · {STATUS_LABEL[current()!.status] ?? current()!.status}
              </text>
              <Show when={section() === "terminal"}>
                <text fg={theme.text.muted} wrapMode="word">
                  {runtime()?.state === "running"
                    ? `The candidate is running in a persistent terminal of "${terminalSession()}": i attaches it there, h detaches it while it keeps running, m restarts it.`
                    : "The candidate is not running. l launches it in a persistent terminal of this session; u runs one command instead."}
                </text>
              </Show>
              <box flexDirection="column" paddingTop={1}>
                <DetailPanel theme={theme} panel={panel()} detail={detail()} output={output()} />
              </box>
            </box>
          </Show>
        </Show>
      </scrollbox>
      {/* Outside the scroll area, so the box the person types in is visible however short the window is. */}
      <Show when={mode() !== "browse"}>
        <box flexDirection="column" flexShrink={0}>
          <Show when={confirmation()}>
            {(view) => (
              <box
                flexDirection="column"
                border
                borderColor={outcomeColor(theme, "warning")}
                paddingLeft={1}
                paddingRight={1}
              >
                <text fg={outcomeColor(theme, "warning")} attributes={TextAttributes.BOLD}>
                  {view().title}
                </text>
                <For each={view().lines}>
                  {(line) => (
                    <text fg={theme.text.base} wrapMode="word">
                      {line}
                    </text>
                  )}
                </For>
              </box>
            )}
          </Show>
          <text fg={theme.text.base} wrapMode="word">
            {promptText()}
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
      <box
        flexDirection="column"
        flexShrink={0}
        backgroundColor={theme.background.raised.base}
        paddingLeft={1}
        paddingRight={1}
      >
        <HintBar
          theme={theme}
          text={sectionHint()}
        />
        <text fg={merge().ready ? outcomeColor(theme, "success") : theme.text.muted} wrapMode="word">
          {merge().text}
        </text>
      </box>
    </box>
  )
}

/** The reads every section shares, for one mission; `loading` marks a placeholder kept while its own reads land. */
type Summary = {
  readonly id?: string
  readonly at: number
  readonly stable?: VersionsStatus
  readonly runtime?: EvolutionRuntimeStatus
  readonly verification?: EvolutionVerificationReport | null
  readonly preview?: EvolutionReleasePreview
  readonly releases?: ReadonlyArray<EvolutionRelease>
  readonly loading?: boolean
}

type Detail = {
  readonly changes?: EvolutionChanges
  readonly sync?: EvolutionSyncPreview
  readonly checkpoints?: ReadonlyArray<EvolutionCheckpoint>
  readonly diagnostics?: ReadonlyArray<EvolutionDiagnostic>
  readonly runtime?: EvolutionRuntimeStatus
  readonly verification?: EvolutionVerificationReport | null
  readonly releasePreview?: EvolutionReleasePreview
  readonly releases?: ReadonlyArray<EvolutionRelease>
  readonly history?: ReadonlyArray<EvolutionHistoryEntry>
  readonly versions?: ReadonlyArray<VersionsEntry>
  readonly comparison?: { readonly other: EvolutionMission; readonly result?: EvolutionCandidateComparison }
}

/** The selected mission's detail panel: each section shows what the backend returned, nothing simulated. */
function DetailPanel(props: {
  theme: Plugin.Context["theme"]
  panel: Panel
  detail: Detail | undefined
  output: string
}) {
  const muted = () => props.theme.text.muted
  const warn = () => outcomeColor(props.theme, "warning")
  return (
    <box flexDirection="column">
      <Show when={props.panel === "changes"}>
        <Show
          when={props.detail?.changes}
          fallback={<text fg={muted()}>No changes to show (the candidate may be missing; see diagnostics).</text>}
        >
          {(changes) => (
            <box flexDirection="column">
              <text fg={muted()}>
                changes against {changes().base.slice(0, 10)} · head {changes().head.slice(0, 10)}
              </text>
              <For each={changes().files}>
                {(file) => (
                  <text fg={props.theme.text.base}>
                    {file.status} {file.file}
                  </text>
                )}
              </For>
              <text fg={muted()} wrapMode="word">
                {changes().stat}
              </text>
              <For each={changes().diff.split("\n").slice(0, DIFF_LINES)}>
                {(line) => (
                  <text
                    fg={
                      line.startsWith("+") && !line.startsWith("+++")
                        ? outcomeColor(props.theme, "success")
                        : line.startsWith("-") && !line.startsWith("---")
                          ? warn()
                          : line.startsWith("@@") || line.startsWith("diff ")
                            ? props.theme.text.identity.base
                            : props.theme.text.base
                    }
                    wrapMode="none"
                    truncate
                  >
                    {line || " "}
                  </text>
                )}
              </For>
              <Show when={changes().truncated || changes().diff.split("\n").length > DIFF_LINES}>
                <text fg={muted()}>
                  diff truncated: the first {DIFF_LINES} lines are shown; the full diff is in the candidate worktree
                  (git diff)
                </text>
              </Show>
            </box>
          )}
        </Show>
      </Show>
      <Show when={props.panel === "sync"}>
        <Show when={props.detail?.sync} fallback={<text fg={muted()}>No preview (see diagnostics).</text>}>
          {(sync) => (
            <box flexDirection="column">
              <text fg={props.theme.text.base}>
                {sync().branch} at {sync().current.slice(0, 10)} → {sync().source} at {sync().proposed.slice(0, 10)} ·{" "}
                {sync().upToDate ? "up to date" : `${sync().behind} new commit(s)`} · {sync().ahead} candidate commit(s)
              </text>
              <text fg={muted()} wrapMode="word">
                modified: {sync().modified.join(", ") || "none"} · untracked: {sync().untracked.join(", ") || "none"}
              </text>
              <Show when={sync().conflicting.length > 0}>
                <text fg={warn()} wrapMode="word">
                  conflicting: {sync().conflicting.join(", ")}
                </text>
              </Show>
              <text fg={muted()} wrapMode="word">
                incoming: {sync().incoming.slice(0, 12).join(", ") || "nothing"}
              </text>
              <text fg={props.theme.text.base} wrapMode="word">
                merge: {sync().effects.merge}
              </text>
              <text fg={props.theme.text.base} wrapMode="word">
                rebase: {sync().effects.rebase}
              </text>
              <text fg={warn()} wrapMode="word">
                reset: {sync().effects.reset}
              </text>
            </box>
          )}
        </Show>
      </Show>
      <Show when={props.panel === "checkpoints"}>
        <Show
          when={(props.detail?.checkpoints ?? []).length > 0}
          fallback={<text fg={muted()}>No checkpoints yet. Press c to save one.</text>}
        >
          <For each={props.detail?.checkpoints ?? []}>
            {(checkpoint) => (
              <text fg={props.theme.text.base} wrapMode="none" truncate>
                {checkpoint.id} · {checkpoint.label} · head {checkpoint.head.slice(0, 10)} ·{" "}
                {checkpoint.modified.length} modified · {checkpoint.untracked.length} untracked
              </text>
            )}
          </For>
        </Show>
      </Show>
      <Show when={props.panel === "diagnostics"}>
        <For each={props.detail?.diagnostics ?? []}>
          {(item) => (
            <text fg={item.ok ? props.theme.text.base : warn()} wrapMode="word">
              {item.ok ? "✓" : "✗"} {item.check}: {item.detail}
              {item.remedy ? ` → ${item.remedy}` : ""}
            </text>
          )}
        </For>
      </Show>
      <Show when={props.panel === "verification"}>
        <Show
          when={props.detail?.verification}
          fallback={<text fg={muted()}>No verification yet. Press v to verify the candidate.</text>}
        >
          {(report) => (
            <box flexDirection="column">
              <text
                fg={
                  report().status === "passed"
                    ? outcomeColor(props.theme, "success")
                    : report().status === "failed"
                      ? warn()
                      : muted()
                }
              >
                verification {report().status} · commit {report().commit.slice(0, 10)} · tree{" "}
                {report().tree.slice(0, 10)} ·{" "}
                {report().fresh === false ? "stale: the candidate changed since" : "current"}
              </text>
              <For each={report().checks}>
                {(check) => (
                  <text
                    fg={
                      check.status === "failed" ? warn() : check.status === "passed" ? props.theme.text.base : muted()
                    }
                    wrapMode="word"
                  >
                    {check.status === "passed"
                      ? "✓"
                      : check.status === "failed"
                        ? "✗"
                        : check.status === "warning"
                          ? "!"
                          : "–"}{" "}
                    {check.category.replaceAll("_", " ")}: {check.summary}
                    {check.details.length > 0 ? ` · ${check.details.slice(0, 3).join("; ")}` : ""}
                  </text>
                )}
              </For>
              <For each={report().checks.filter((check) => check.status === "failed")}>
                {(check) => (
                  <box flexDirection="column" paddingTop={1}>
                    <text fg={warn()}>failed gate: {check.category.replaceAll("_", " ")}</text>
                    <For each={check.details}>
                      {(line) => (
                        <text fg={props.theme.text.base} wrapMode="word">
                          {" "}
                          {line}
                        </text>
                      )}
                    </For>
                    <For each={check.evidence.filter((item) => item.exit !== 0).slice(0, 3)}>
                      {(item) => (
                        <text fg={muted()} wrapMode="word">
                          {"  $ "}
                          {item.command} (exit {item.exit}, {item.durationMs} ms){"\n"}
                          {item.output.trimEnd().split("\n").slice(-8).join("\n")}
                        </text>
                      )}
                    </For>
                  </box>
                )}
              </For>
            </box>
          )}
        </Show>
      </Show>
      <Show when={props.panel === "history"}>
        <Show
          when={(props.detail?.history ?? []).length > 0}
          fallback={<text fg={muted()}>No release yet. Released versions appear here, newest first.</text>}
        >
          <For each={props.detail?.history ?? []}>
            {(entry) => (
              <text
                fg={
                  !entry.intact
                    ? warn()
                    : entry.manifest.status === "current"
                      ? outcomeColor(props.theme, "success")
                      : entry.manifest.status === "pruned"
                        ? muted()
                        : props.theme.text.base
                }
                wrapMode="word"
              >
                {entry.manifest.id} · {entry.manifest.status}
                {entry.intact ? "" : " · seal broken: not trusted"} · commit {entry.manifest.sourceCommit.slice(0, 10)}{" "}
                · schema {entry.manifest.schemaVersion.slice(0, 14)} · {entry.manifest.activations.at(-1)?.detail ?? ""}
              </text>
            )}
          </For>
          <text fg={muted()}>
            d rolls back to a retained release. Without the primary OpenCode: bun ~/.opencode-harness/recover.ts list
          </text>
        </Show>
      </Show>
      <Show when={props.panel === "release"}>
        <Show when={props.detail?.releasePreview}>
          {(preview) => (
            <box flexDirection="column">
              <text
                fg={preview().refusals.length === 0 ? outcomeColor(props.theme, "success") : muted()}
                wrapMode="word"
              >
                {preview().refusals.length === 0
                  ? `ready to approve: ${preview().candidateCommit.slice(0, 10)} onto ${preview().targetBranch} at ${preview().expectedBase.slice(0, 10)} · press a`
                  : `not approvable yet: ${preview().refusals.join("; ")}`}
              </text>
              <Show when={preview().changedFiles.length > 0}>
                <text fg={muted()} wrapMode="word">
                  {preview().changedFiles.length} changed file(s)
                  {preview().migrationPlan.length > 0
                    ? ` · migrations ${preview().migrationPlan.join(", ")}`
                    : " · no new migrations"}
                </text>
              </Show>
            </box>
          )}
        </Show>
        <For each={props.detail?.releases ?? []}>
          {(release) => (
            <box flexDirection="column" paddingTop={1}>
              <text
                fg={
                  release.status === "healthy"
                    ? outcomeColor(props.theme, "success")
                    : ["failed", "invalidated", "blocked", "restoring", "restored"].includes(release.status)
                      ? warn()
                      : props.theme.text.base
                }
                wrapMode="word"
              >
                release {release.id} · {release.status.replaceAll("_", " ")}
                {release.mergedCommit ? ` · merged ${release.mergedCommit.slice(0, 10)}` : ""}
                {release.mode ? ` · ${release.mode}` : ""}
                {release.reason ? ` · ${release.reason}` : ""}
              </text>
              <For each={release.blockers}>
                {(blocker) => (
                  <text fg={warn()} wrapMode="word">
                    {" "}
                    waiting: {blocker}
                  </text>
                )}
              </For>
              <For each={[...release.gates, ...release.health].filter((check) => check.status !== "passed")}>
                {(check) => (
                  <text fg={check.status === "failed" ? warn() : muted()} wrapMode="word">
                    {"  "}
                    {check.status === "failed" ? "✗" : "–"} {check.category}: {check.summary}
                  </text>
                )}
              </For>
              <text fg={muted()} wrapMode="word">
                {" "}
                {release.progress.at(-1)?.detail ?? ""}
              </text>
            </box>
          )}
        </For>
        <Show when={(props.detail?.versions ?? []).length > 0}>
          <box flexDirection="column" paddingTop={1}>
            <text fg={muted()}>installed versions (newest first; /versions to inspect or roll back)</text>
            <For each={props.detail?.versions ?? []}>
              {(entry) => (
                <text
                  fg={entry.status === "quarantined" || entry.status === "rolled_back" ? warn() : props.theme.text.base}
                  wrapMode="none"
                  truncate
                >
                  {entry.id} · {entry.kind} · {entry.status.replaceAll("_", " ")} · {entry.what}
                </text>
              )}
            </For>
          </box>
        </Show>
      </Show>
      <Show when={props.panel === "compare"}>
        <ComparePanel theme={props.theme} detail={props.detail} />
      </Show>
      <Show when={props.panel === "runtime"}>
        <Show when={props.detail?.runtime}>
          {(runtime) => (
            <text fg={runtime().state === "running" ? outcomeColor(props.theme, "success") : muted()} wrapMode="word">
              runtime {runtime().state.replaceAll("_", " ")}
              {runtime().runtime ? ` · terminal ${runtime().runtime!.ptyID}` : ""}
              {typeof runtime().exitCode === "number" ? ` · exit ${runtime().exitCode}` : ""}
            </text>
          )}
        </Show>
        <Show when={props.output}>
          <text fg={props.theme.text.base} wrapMode="word">
            {props.output}
          </text>
        </Show>
        <Show when={props.detail?.runtime?.log}>
          {(log) => (
            <text fg={muted()} wrapMode="word">
              {log()}
            </text>
          )}
        </Show>
      </Show>
    </box>
  )
}

/** `§8.6` Compare Stable and Candidate: the verification's checks that measure the candidate against stable, and a second candidate when one exists. */
function ComparePanel(props: { theme: Plugin.Context["theme"]; detail: Detail | undefined }) {
  const muted = () => props.theme.text.muted
  const warn = () => outcomeColor(props.theme, "warning")
  const checks = () =>
    (props.detail?.verification?.checks ?? []).filter((check) =>
      (COMPARE_CATEGORIES as ReadonlyArray<string>).includes(check.category),
    )
  return (
    <box flexDirection="column">
      <text fg={muted()}>stable against candidate</text>
      <Show when={props.detail?.changes}>
        {(changes) => (
          <text fg={props.theme.text.base} wrapMode="word">
            {changes().files.length} file(s) differ from stable {changes().base.slice(0, 10)} ·{" "}
            {changes().stat.split("\n").at(-1)?.trim() ?? ""}
          </text>
        )}
      </Show>
      <Show
        when={props.detail?.verification}
        fallback={
          <text fg={muted()}>
            No verification yet: press v. Performance, regression, migration, protocol and session checks compare the
            candidate with stable.
          </text>
        }
      >
        {(report) => (
          <box flexDirection="column">
            <text fg={report().fresh === false ? warn() : muted()}>
              from verification of {report().commit.slice(0, 10)}
              {report().fresh === false ? " · stale: the candidate changed since" : ""}
            </text>
            <For each={checks()}>
              {(check) => (
                <text
                  fg={check.status === "failed" ? warn() : check.status === "passed" ? props.theme.text.base : muted()}
                  wrapMode="word"
                >
                  {check.status === "passed"
                    ? "✓"
                    : check.status === "failed"
                      ? "✗"
                      : check.status === "warning"
                        ? "!"
                        : "–"}{" "}
                  {check.category.replaceAll("_", " ")}: {check.summary}
                  {check.details.length > 0 ? ` · ${check.details.slice(0, 2).join("; ")}` : ""}
                </text>
              )}
            </For>
          </box>
        )}
      </Show>
      <Show when={props.detail?.comparison}>
        {(comparison) => (
          <box flexDirection="column" paddingTop={1}>
            <text fg={muted()}>against candidate {comparison().other.branch}</text>
            <Show when={comparison().result} fallback={<text fg={muted()}>The comparison could not be read.</text>}>
              {(result) => (
                <box flexDirection="column">
                  <For each={result().categories}>
                    {(row) => (
                      <text fg={props.theme.text.base} wrapMode="none" truncate>
                        {row.category.replaceAll("_", " ")}: {row.first} · {row.second}
                      </text>
                    )}
                  </For>
                  <text fg={muted()} wrapMode="word">
                    only this candidate: {result().onlyFirst.length} file(s) · only {comparison().other.branch}:{" "}
                    {result().onlySecond.length} · both: {result().both.join(", ") || "none"}
                  </text>
                </box>
              )}
            </Show>
          </box>
        )}
      </Show>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "evolution",
      render(route) {
        const data = (route.data ?? {}) as { readonly sessionID?: string; readonly initial?: EvolveArgument }
        return (
          <EvolutionPage
            context={context}
            sessionID={data.sessionID}
            initial={data.initial}
            onClose={() => {
              if (data.sessionID) {
                context.ui.router.navigate({ type: "session", sessionID: data.sessionID })
                return
              }
              context.ui.router.navigate({ type: "home" })
            }}
          />
        )
      },
    })
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "evolution.studio",
          title:
            "Evolution Studio: describe, authorize and follow harness upgrades (/evolve [description|status|test|history|rollback|abort])",
          group: "Orchestration",
          palette: true,
          slash: { name: "evolve", arguments: true },
          run: (input?: string) => {
            const initial = evolveArgument(input)
            if (initial.unknown) {
              context.ui.toast.show({
                message: `Unknown /evolve option "${initial.unknown}": describe the upgrade in a few words, or use status, test, history, rollback or abort`,
                variant: "error",
              })
              return
            }
            const current = context.ui.router.current()
            const sessionID =
              current.type === "session"
                ? current.sessionID
                : current.type === "plugin"
                  ? (current.data as { readonly sessionID?: string } | undefined)?.sessionID
                  : undefined
            context.ui.router.navigate({
              type: "plugin",
              name: "evolution",
              id,
              data: { ...(sessionID ? { sessionID } : {}), ...(initial.panel || initial.mode || initial.request ? { initial } : {}) },
            })
          },
        },
      ],
    }))
  },
})
