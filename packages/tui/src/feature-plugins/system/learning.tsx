import type {
  LearningEntry,
  LearningJob,
  LearningProcedure,
  LearningProcedureDetail,
  LearningStatus,
} from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"

const id = "opencode.learning"

/** Learning changes are stored as the person's own; the server accepts them only from the person's interface. */
const TRUSTED = { headers: { "x-opencode-client": "tui" } }

type TabID = "overview" | "learned" | "procedures" | "queue" | "teach" | "correct"

const TABS: ReadonlyArray<{ readonly id: TabID; readonly label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "learned", label: "Learned" },
  { id: "procedures", label: "Procedures" },
  { id: "queue", label: "Queue" },
  { id: "teach", label: "Teach" },
  { id: "correct", label: "Correct" },
]

/** `§7.6` Learning Studio: what was learned, from what, how it was evaluated, and the person's controls. */
export function LearningPage(props: { context: Plugin.Context; sessionID?: string; tab?: TabID; onClose: () => void }) {
  const theme = props.context.theme
  const toast = useToast()
  const [tab, setTab] = createSignal<TabID>(props.tab ?? "overview")
  const [selected, setSelected] = createSignal(0)
  const [everywhere, setEverywhere] = createSignal(false)
  const [editing, setEditing] = createSignal(props.tab === "teach" || props.tab === "correct")
  const [draft, setDraft] = createSignal("")
  const [armed, setArmed] = createSignal<string | undefined>(undefined)
  const [tick, setTick] = createSignal(0)

  const location = () => {
    const dir = (
      (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined) ??
      props.context.location
    )?.directory
    return dir ? { location: { directory: dir } } : {}
  }
  const learning = () => props.context.client.experimental.learning

  const [status, { refetch: refetchStatus }] = createResource(
    () => ({ tick: tick(), loc: location() }),
    async ({ loc }) =>
      (
        await learning()
          .status(loc)
          .catch(() => undefined)
      )?.data as LearningStatus | undefined,
  )
  const [entries, { refetch: refetchEntries }] = createResource(
    () => ({ tick: tick(), loc: location() }),
    async ({ loc }) =>
      ((
        await learning()
          .entries(loc)
          .catch(() => undefined)
      )?.data ?? []) as ReadonlyArray<LearningEntry>,
  )
  const [procedures, { refetch: refetchProcedures }] = createResource(
    () => ({ tick: tick(), loc: location() }),
    async ({ loc }) =>
      ((
        await learning()
          .procedures(loc)
          .catch(() => undefined)
      )?.data ?? []) as ReadonlyArray<LearningProcedure>,
  )
  const refresh = () => {
    void refetchStatus()
    void refetchEntries()
    void refetchProcedures()
  }

  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (type.startsWith("learning.") || type === "orchestration.run.ended" || type === "server.connected")
      setTick((v) => v + 1)
  })
  onCleanup(() => unsubscribe())

  const jobs = createMemo(() => status()?.jobs ?? [])
  const rows = createMemo<ReadonlyArray<unknown>>(() =>
    tab() === "learned"
      ? (entries() ?? [])
      : tab() === "procedures"
        ? (procedures() ?? [])
        : tab() === "queue"
          ? jobs()
          : [],
  )
  createEffect(() => {
    if (selected() >= rows().length) setSelected(Math.max(0, rows().length - 1))
  })
  // A half-done retire confirmation never survives moving to another item or section.
  createEffect(() => {
    tab()
    selected()
    setArmed(undefined)
  })
  const currentProcedure = () => (tab() === "procedures" ? procedures()?.[selected()] : undefined)
  const [detail] = createResource(
    () => ({ procedure: currentProcedure(), loc: location(), tick: tick() }),
    async ({ procedure, loc }) =>
      procedure
        ? ((
            await learning()
              .procedure({ ...loc, id: procedure.id })
              .catch(() => undefined)
          )?.data as LearningProcedureDetail | undefined)
        : undefined,
  )

  const act = async (action: "approve" | "quarantine" | "restore" | "retire" | "rollback") => {
    const procedure = currentProcedure()
    if (tab() !== "procedures" || !procedure) return
    // Retiring is final: it takes a second press of the same key.
    if (action === "retire" && armed() !== `${procedure.id}:retire`) {
      setArmed(`${procedure.id}:retire`)
      toast.show({ message: `Press x again to retire "${procedure.name}" for good`, variant: "warning" })
      return
    }
    setArmed(undefined)
    if (action === "rollback" && procedure.parentVersion === undefined) {
      toast.show({ message: "This procedure has no earlier version to roll back to", variant: "info" })
      return
    }
    const result = await learning()
      .procedureAction(
        {
          ...location(),
          id: procedure.id,
          action,
          ...(action === "rollback" ? { version: procedure.parentVersion } : {}),
        },
        TRUSTED,
      )
      .catch((error: unknown) => ({ error }))
    if ("error" in result && result.error) {
      toast.show({
        message: `Could not ${action}: ${String((result.error as { message?: string }).message ?? result.error)}`,
        variant: "error",
      })
      return
    }
    toast.show({ message: `${procedure.name}: ${action} done`, variant: "success" })
    refresh()
  }

  const jobAction = async (action: "pause" | "resume" | "cancel") => {
    const job = jobs()[selected()]
    if (tab() !== "queue" || !job) return
    await learning()
      .control({ ...location(), id: job.id, action }, TRUSTED)
      .catch(() => undefined)
    refresh()
  }

  const submit = async () => {
    const text = draft().trim()
    if (!text) return
    if (tab() === "procedures") {
      const procedure = currentProcedure()
      if (!procedure) return
      const result = await learning()
        .procedureAction(
          {
            ...location(),
            id: procedure.id,
            action: "correct",
            changes: { steps: [text] },
            reason: "edited in the learning studio",
          },
          TRUSTED,
        )
        .catch((error: unknown) => ({ error }))
      setEditing(false)
      setDraft("")
      if ("error" in result && result.error) {
        toast.show({
          message: `Could not correct: ${String((result.error as { message?: string }).message ?? result.error)}`,
          variant: "error",
        })
        return
      }
      toast.show({
        message: `${procedure.name}: new version made; it is evaluated again before it counts as verified`,
        variant: "success",
      })
      refresh()
      return
    }
    const body = { ...location(), text, ...(everywhere() ? { everywhere: true } : {}), ...(props.sessionID ? { sessionID: props.sessionID } : {}) }
    const result = await (
      tab() === "teach" ? learning().teach(body, TRUSTED) : learning().correct(body, TRUSTED)
    ).catch(() => undefined)
    if (!result?.data) {
      toast.show({
        message: "Could not queue it; is advisory learning on (experimental.advisory_learning)?",
        variant: "error",
      })
      return
    }
    setDraft("")
    setEditing(false)
    toast.show({
      message:
        tab() === "teach"
          ? "Queued: the harness will learn it as confirmed knowledge"
          : "Queued: the correction is stored as confirmed",
      variant: "success",
    })
    refresh()
  }

  const move = (delta: number) => setSelected((n) => Math.min(Math.max(0, rows().length - 1), Math.max(0, n + delta)))

  Keymap.createLayer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Close learning studio",
        group: "Learning",
        run() {
          if (editing()) {
            setEditing(false)
            return
          }
          props.onClose()
        },
      },
      ...(editing()
        ? []
        : [
            {
              bind: "tab",
              title: "Next section",
              group: "Learning",
              run() {
                const idx = TABS.findIndex((t) => t.id === tab())
                setTab(TABS[(idx + 1) % TABS.length]!.id)
                setSelected(0)
              },
            },
            ...TABS.map((t, i) => ({
              bind: String(i + 1),
              title: `${t.label} section`,
              group: "Learning",
              run() {
                setTab(t.id)
                setSelected(0)
              },
            })),
            { bind: "up", title: "Previous", group: "Learning", run: () => move(-1) },
            { bind: "k", title: "Previous", group: "Learning", run: () => move(-1) },
            { bind: "down", title: "Next", group: "Learning", run: () => move(1) },
            { bind: "j", title: "Next", group: "Learning", run: () => move(1) },
            { bind: "r", title: "Refresh", group: "Learning", run: refresh },
            { bind: "o", title: "Teach for this project or for every project", group: "Learning", run: () => setEverywhere((on) => !on) },
            {
              bind: "i",
              title: "Type to teach or correct",
              group: "Learning",
              run() {
                if (tab() === "teach" || tab() === "correct") setEditing(true)
              },
            },
            {
              bind: "e",
              title: "Correct the selected procedure's steps (new version)",
              group: "Learning",
              run() {
                const procedure = currentProcedure()
                if (!procedure) return
                setDraft(procedure.steps.join(" "))
                setEditing(true)
              },
            },
            { bind: "a", title: "Approve procedure", group: "Learning", run: () => void act("approve") },
            { bind: "q", title: "Quarantine procedure", group: "Learning", run: () => void act("quarantine") },
            { bind: "u", title: "Restore procedure", group: "Learning", run: () => void act("restore") },
            { bind: "x", title: "Retire procedure", group: "Learning", run: () => void act("retire") },
            { bind: "b", title: "Roll back procedure", group: "Learning", run: () => void act("rollback") },
            {
              bind: "p",
              title: "Pause or resume background learning",
              group: "Learning",
              run: async () => {
                await learning()
                  .pause({ ...location(), paused: !status()?.paused }, TRUSTED)
                  .catch(() => undefined)
                refresh()
              },
            },
            { bind: "c", title: "Cancel selected job", group: "Learning", run: () => void jobAction("cancel") },
            {
              bind: "z",
              title: "Pause or resume selected job",
              group: "Learning",
              run: () => void jobAction(jobs()[selected()]?.status === "paused" ? "resume" : "pause"),
            },
            {
              bind: "g",
              title: "Consolidate learned items into procedures",
              group: "Learning",
              run: async () => {
                await learning()
                  .consolidate(location(), TRUSTED)
                  .catch(() => undefined)
                toast.show({ message: "Consolidation queued", variant: "info" })
              },
            },
            {
              bind: "w",
              title: "Open /why",
              group: "Learning",
              run: () => props.context.keymap.dispatch("orchestration.why"),
            },
          ]),
    ],
  }))

  const trustColor = (trust: string) =>
    trust === "confirmed" || trust === "verified"
      ? outcomeColor(theme, "success")
      : trust === "untrusted" || trust === "quarantined" || trust === "retired"
        ? outcomeColor(theme, "warning")
        : theme.text.muted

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
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
          LEARNING STUDIO
        </text>
        <text fg={theme.text.muted}>
          {status()?.enabled ? "learning on" : "learning off"}
          {status()?.paused ? " · paused" : status()?.yielding ? ` · yielding (${status()!.yielding})` : ""} ·{" "}
          {status()?.entries ?? 0} learned · {(procedures() ?? []).length} procedure(s)
        </text>
      </box>

      <box
        flexDirection="row"
        flexShrink={0}
        gap={2}
        backgroundColor={theme.background.raised.base}
        paddingLeft={1}
        paddingRight={1}
      >
        <For each={TABS}>
          {(t, i) => (
            <text
              fg={tab() === t.id ? theme.text.formfield.selected : theme.text.muted}
              attributes={tab() === t.id ? TextAttributes.BOLD : undefined}
              onMouseUp={() => (setTab(t.id), setSelected(0))}
            >
              {i() + 1} {t.label}
            </text>
          )}
        </For>
      </box>

      <scrollbox flexGrow={1} width="100%">
        <Show when={tab() === "overview"}>
          <box flexDirection="column" gap={1}>
            <Show when={!status()?.enabled}>
              <text fg={outcomeColor(theme, "warning")} wrapMode="word">
                Advisory learning is off for this folder. Turn it on with experimental.advisory_learning: true (or
                OPENCODE_FLAGS=advisory_learning).
              </text>
            </Show>
            <text fg={theme.text.base}>
              Queue: {status()?.counts.queued ?? 0} queued · {status()?.counts.running ?? 0} running ·{" "}
              {status()?.counts.paused ?? 0} paused · {status()?.counts.done ?? 0} done · {status()?.counts.failed ?? 0}{" "}
              failed · {status()?.counts.cancelled ?? 0} cancelled
            </text>
            <text fg={theme.text.base}>
              Learned by trust: {status()?.byTrust.confirmed ?? 0} confirmed by you · {status()?.byTrust.verified ?? 0}{" "}
              verified by evidence · {status()?.byTrust.observed ?? 0} observed · {status()?.byTrust.untrusted ?? 0}{" "}
              untrusted
            </text>
            <text fg={theme.text.base}>
              Reuse evidence: {status()?.reuse.uses ?? 0} uses in runs · {status()?.reuse.successes ?? 0} passed ·{" "}
              {status()?.reuse.failures ?? 0} did not
            </text>
            <text fg={theme.text.base}>
              Procedures: {(procedures() ?? []).filter((p) => p.status === "verified").length} verified ·{" "}
              {(procedures() ?? []).filter((p) => p.status === "candidate").length} candidate ·{" "}
              {(procedures() ?? []).filter((p) => p.status === "quarantined").length} quarantined ·{" "}
              {(procedures() ?? []).filter((p) => p.polarity === "avoid").length} negative knowledge
            </text>
            <text fg={theme.text.muted} wrapMode="word">
              Learned knowledge is advisory background: it never outranks your current request, the project's
              requirements or security policy, and never grants a permission or adds a tool.
            </text>
          </box>
        </Show>

        <Show when={tab() === "learned"}>
          <Show
            when={(entries() ?? []).length > 0}
            fallback={
              <text fg={theme.text.muted}>
                Nothing learned yet. Runs that end with learning on are captured in the background; what two projects prove is shared with all.
              </text>
            }
          >
            <box flexDirection="column">
              <For each={entries() ?? []}>
                {(entry, idx) => (
                  <box
                    flexDirection="column"
                    backgroundColor={idx() === selected() ? theme.background.raised.base : theme.background.base} onMouseUp={() => setSelected(idx())}
                    paddingLeft={1}
                  >
                    <text fg={trustColor(entry.trust)} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
                      {idx() === selected() ? "▸ " : "  "}
                      {entry.scope === "global" ? "every project · " : ""}
                      {entry.kind.replaceAll("_", " ")} · {entry.trust} · {entry.tier.replaceAll("_", " ")}
                    </text>
                    <text fg={theme.text.base} wrapMode="word">
                      {"  "}
                      {entry.text}
                    </text>
                    <Show when={idx() === selected()}>
                      <text fg={theme.text.muted} wrapMode="word">
                        {"  "}from {entry.provenance.context} · evidence {entry.provenance.evidence.length} · reuse{" "}
                        {entry.provenance.successes}/{entry.provenance.uses} passed · {entry.handle}
                      </text>
                    </Show>
                  </box>
                )}
              </For>
            </box>
          </Show>
        </Show>

        <Show when={tab() === "procedures"}>
          <Show
            when={(procedures() ?? []).length > 0}
            fallback={
              <text fg={theme.text.muted}>
                No learned procedures yet. Verified and confirmed learned items consolidate into candidates (g to
                consolidate now).
              </text>
            }
          >
            <box flexDirection="column">
              <For each={procedures() ?? []}>
                {(procedure, idx) => (
                  <box
                    flexDirection="column"
                    backgroundColor={idx() === selected() ? theme.background.raised.base : theme.background.base} onMouseUp={() => setSelected(idx())}
                    paddingLeft={1}
                  >
                    <text fg={trustColor(procedure.status)} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
                      {idx() === selected() ? "▸ " : "  "}
                      {procedure.name} · v{procedure.version} · {procedure.status}
                      {procedure.polarity === "avoid" ? " · avoid" : ""} · confidence {procedure.confidence}
                    </text>
                    <text fg={theme.text.base} wrapMode="word">
                      {"  "}
                      {procedure.steps.join(" ")}
                    </text>
                  </box>
                )}
              </For>
              <Show when={editing()}>
                <box backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
                  <input
                    focused={editing()}
                    value={draft()}
                    onInput={(value: string) => setDraft(value)}
                    onSubmit={() => void submit()}
                  />
                </box>
              </Show>
              <Show when={detail()}>
                {(d) => (
                  <box flexDirection="column" paddingTop={1}>
                    <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                      VERSIONS ({d().versions.length}) · EVALUATIONS ({d().evaluations.length})
                    </text>
                    <For each={d().versions}>
                      {(version) => (
                        <text fg={theme.text.muted} wrapMode="word">
                          v{version.version} {version.status}
                          {version.reason ? ` — ${version.reason}` : ""}
                          {version.applicability.excludedWorkloads?.length
                            ? ` · not for ${version.applicability.excludedWorkloads.join(", ")}`
                            : ""}
                        </text>
                      )}
                    </For>
                    <For each={d().evaluations.slice(-8)}>
                      {(evaluation) => (
                        <text
                          fg={evaluation.passed === false ? outcomeColor(theme, "warning") : theme.text.base}
                          wrapMode="word"
                        >
                          • v{evaluation.version} {evaluation.kind}: {evaluation.detail}
                          {evaluation.evidence.length > 0 ? ` (evidence ${evaluation.evidence.length})` : ""}
                        </text>
                      )}
                    </For>
                  </box>
                )}
              </Show>
            </box>
          </Show>
        </Show>

        <Show when={tab() === "queue"}>
          <Show when={jobs().length > 0} fallback={<text fg={theme.text.muted}>No background learning jobs.</text>}>
            <box flexDirection="column">
              <For each={jobs()}>
                {(job: LearningJob, idx) => (
                  <box
                    backgroundColor={idx() === selected() ? theme.background.raised.base : theme.background.base} onMouseUp={() => setSelected(idx())}
                    paddingLeft={1}
                  >
                    <text
                      fg={job.status === "failed" ? outcomeColor(theme, "warning") : theme.text.base}
                      wrapMode="none"
                      truncate
                    >
                      {idx() === selected() ? "▸ " : "  "}
                      {job.kind.replaceAll("_", " ")} · {job.status} · {job.captured} captured · attempt {job.attempts}
                      {job.payload.runID ? ` · ${job.payload.runID}` : ""}
                      {job.error ? ` · ${job.error.split("\n")[0]}` : ""}
                    </text>
                  </box>
                )}
              </For>
            </box>
          </Show>
        </Show>

        <Show when={tab() === "teach" || tab() === "correct"}>
          <box flexDirection="column" gap={1}>
            <text fg={theme.text.base} wrapMode="word">
              {tab() === "teach"
                ? "Teach the harness: an explanation, a procedure or an example from your work. It is stored as knowledge you confirmed, used as advisory background and consolidated into a candidate procedure."
                : "Correct the harness: what it got wrong and what is right. Your correction is stored as confirmed and ranks above anything learned from runs."}
            </text>
            <text fg={theme.text.muted} onMouseUp={() => setEverywhere((on) => !on)}>
              Applies to: <span style={{ fg: theme.text.base }}>{everywhere() ? "every project" : "this project only"}</span> (o to change)
            </text>
            <box backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1}>
              <input
                focused={editing()}
                placeholder={editing() ? "Type, then Enter to submit" : "Press i to type"}
                value={draft()}
                onInput={(value: string) => setDraft(value)}
                onSubmit={() => void submit()}
              />
            </box>
          </box>
        </Show>
      </scrollbox>

      <box
        flexDirection="row"
        flexShrink={0}
        backgroundColor={theme.background.raised.base}
        paddingLeft={1}
        paddingRight={1}
      >
        <HintBar theme={theme} text={tab() === "procedures"
            ? editing()
              ? "Enter Save as a new version · Esc Cancel"
              : "a Approve · e Correct · q Quarantine · u Restore · b Roll back · x Retire · g Consolidate · j/k Move · 1-6/Tab Section · Esc Back"
            : tab() === "queue"
              ? "p Pause/resume learning · z Pause/resume job · c Cancel job · j/k Move · 1-6/Tab Section · Esc Back"
              : tab() === "teach" || tab() === "correct"
                ? "i Type · o This or every project · Enter Submit · Esc Stop typing / Back · 1-6/Tab Section"
                : "j/k Move · p Pause/resume learning · w /why · r Refresh · 1-6/Tab Section · Esc Back"} />
      </box>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    const open = (tab: TabID) => {
      const current = context.ui.router.current()
      const sessionID =
        current.type === "session"
          ? current.sessionID
          : current.type === "plugin"
            ? (current.data as { readonly sessionID?: string } | undefined)?.sessionID
            : undefined
      context.ui.router.navigate({
        type: "plugin",
        name: "learning",
        id,
        data: { tab, ...(sessionID ? { sessionID } : {}) },
      })
    }
    context.ui.router.register({
      name: "learning",
      render(route) {
        const data = (route.data ?? {}) as { readonly sessionID?: string; readonly tab?: TabID }
        return (
          <LearningPage
            context={context}
            sessionID={data.sessionID}
            tab={data.tab}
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
          id: "learning.studio",
          title: "Learning studio: learned knowledge, procedures, evaluations and background learning (/learning)",
          group: "Orchestration",
          palette: true,
          slash: { name: "learning" },
          run: () => open("overview"),
        },
        {
          id: "learning.teach",
          title: "Teach the harness from an explanation, procedure or example (/learn)",
          group: "Orchestration",
          palette: true,
          slash: { name: "learn" },
          run: () => open("teach"),
        },
      ],
    }))
  },
})
