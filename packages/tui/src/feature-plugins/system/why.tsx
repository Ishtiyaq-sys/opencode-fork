import type { OrchestrationExecutiveWhyView } from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import type { ResolvedTheme } from "@opencode/theme/tui"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { ButtonBar } from "../../ui/button"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"

/** Steering changes the person's contract; the server accepts it only from the person's interface. */
const TRUSTED = { headers: { "x-opencode-client": "tui" } }

const id = "opencode.why"

type TabID = "decision" | "context" | "allocation" | "evidence" | "history"
type ModeOption = "keep" | "direct" | "specialized" | "orchestrated" | "quality_first"

const TABS: ReadonlyArray<{ readonly id: TabID; readonly label: string }> = [
  { id: "decision", label: "Decision" },
  { id: "context", label: "Context" },
  { id: "allocation", label: "Allocation" },
  { id: "evidence", label: "Evidence" },
  { id: "history", label: "History" },
]

const MODE_OPTIONS: ReadonlyArray<ModeOption> = ["keep", "direct", "specialized", "orchestrated", "quality_first"]

function modeColor(theme: ResolvedTheme, mode: OrchestrationExecutiveWhyView["decision"]["mode"]) {
  switch (mode) {
    case "direct":
      return theme.text.base
    case "specialized":
      return theme.text.formfield.selected
    case "orchestrated":
      return theme.text.identity.base
    case "quality_first":
      return theme.text.identity.base
  }
}

function assumptionColor(theme: ResolvedTheme, status: string) {
  if (status === "confirmed") return outcomeColor(theme, "success")
  if (status === "falsified") return outcomeColor(theme, "error")
  return outcomeColor(theme, "warning")
}

function formatPct(value: number): string {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`
}

export function WhyPage(props: { context: Plugin.Context; sessionID?: string; prompt?: string; onClose: () => void }) {
  const theme = props.context.theme
  const toast = useToast()

  const [tab, setTab] = createSignal<TabID>("decision")
  const [tick, setTick] = createSignal(0)
  const [steering, setSteering] = createSignal(false)
  const [amendmentText, setAmendmentText] = createSignal("")
  const [modeOverride, setModeOverride] = createSignal<ModeOption>("keep")
  const [falsifiedIDs, setFalsifiedIDs] = createSignal<ReadonlyArray<string>>([])
  const [confirmedIDs, setConfirmedIDs] = createSignal<ReadonlyArray<string>>([])
  const [submitting, setSubmitting] = createSignal(false)
  const [steerError, setSteerError] = createSignal<string | undefined>()
  const [selectedAssumption, setSelectedAssumption] = createSignal(0)

  const activeLocation = () =>
    (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined) ?? props.context.location

  const [loaded, { refetch }] = createResource(
    () => ({
      sessionID: props.sessionID,
      prompt: props.prompt,
      tick: tick(),
      dir: activeLocation()?.directory,
    }),
    async ({ sessionID, prompt, dir }) => {
      const response = await props.context.client.experimental.orchestration
        .why({
          ...(dir ? { location: { directory: dir } } : {}),
          ...(sessionID ? { sessionID } : {}),
          ...(prompt ? { prompt } : {}),
        })
        .catch(() => undefined)
      return response?.data ?? null
    },
  )

  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (
      type === "executive.decided" ||
      type === "executive.contract.revised" ||
      type === "context.assembled" ||
      type === "context.compacted" ||
      type === "server.connected"
    ) {
      setTick((v) => v + 1)
    }
  })
  onCleanup(() => unsubscribe())

  const view = createMemo(() => loaded() ?? undefined)

  createEffect(() => {
    const count = view()?.explanation.assumptions.length ?? 0
    if (selectedAssumption() >= count) {
      setSelectedAssumption(Math.max(0, count - 1))
    }
  })

  const openSteer = () => {
    if (!view()) {
      toast.show({ message: "No active executive decision to steer yet", variant: "warning" })
      return
    }
    setSteerError(undefined)
    setAmendmentText("")
    setModeOverride("keep")
    setFalsifiedIDs([])
    setConfirmedIDs([])
    setSteering(true)
  }

  const toggleAssumptionAction = (kind: "confirm" | "falsify") => {
    const item = view()?.explanation.assumptions[selectedAssumption()]
    if (!item) return
    if (kind === "confirm") {
      setFalsifiedIDs((prev) => prev.filter((idVal) => idVal !== item.id))
      setConfirmedIDs((prev) =>
        prev.includes(item.id) ? prev.filter((idVal) => idVal !== item.id) : [...prev, item.id],
      )
      return
    }
    setConfirmedIDs((prev) => prev.filter((idVal) => idVal !== item.id))
    setFalsifiedIDs((prev) => (prev.includes(item.id) ? prev.filter((idVal) => idVal !== item.id) : [...prev, item.id]))
  }

  const submitSteer = async () => {
    if (submitting()) return
    const current = view()
    const text = amendmentText().trim()
    if (!current || !text) {
      setSteerError("Enter a concise amendment or requirement update before submitting.")
      return
    }
    setSubmitting(true)
    setSteerError(undefined)
    const dir = activeLocation()?.directory
    const nextMode = modeOverride()
    const response = await props.context.client.experimental.orchestration
      .steer(
        {
          ...(dir ? { location: { directory: dir } } : {}),
          ...(current.sessionID ? { sessionID: current.sessionID } : {}),
          ...(current.runID ? { runID: current.runID } : {}),
          expectedRevision: current.revision,
          amendment: text,
          ...(nextMode === "keep" ? {} : { modeOverride: nextMode }),
          ...(confirmedIDs().length > 0 ? { confirmedAssumptions: [...confirmedIDs()] } : {}),
          ...(falsifiedIDs().length > 0 ? { falsifiedAssumptions: [...falsifiedIDs()] } : {}),
        },
        TRUSTED,
      )
      .catch(() => undefined)
    setSubmitting(false)
    const result = response?.data
    if (!result) {
      setSteerError("Could not reach server to validate contract steering.")
      return
    }
    if (!result.ok) {
      setSteerError(result.conflictReason ?? "Contract revision rejected by Deterministic Kernel.")
      return
    }
    setSteering(false)
    setTick((v) => v + 1)
    toast.show({
      message: `Contract revised to rev ${result.revision} (${result.decision.mode}) · preserved ${result.impact.preservedTasks.length} task(s)`,
      variant: "success",
    })
  }

  Keymap.createLayer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Close executive inspector",
        group: "Executive",
        run() {
          if (steering()) {
            setSteering(false)
            setSteerError(undefined)
            return
          }
          props.onClose()
        },
      },
      {
        bind: "tab",
        title: "Next tab",
        group: "Executive",
        run() {
          if (steering()) {
            const idx = MODE_OPTIONS.indexOf(modeOverride())
            setModeOverride(MODE_OPTIONS[(idx + 1) % MODE_OPTIONS.length]!)
            return
          }
          const idx = TABS.findIndex((t) => t.id === tab())
          setTab(TABS[(idx + 1) % TABS.length]!.id)
        },
      },
      ...(steering()
        ? []
        : [
            { bind: "1", title: "Decision tab", group: "Executive", run: () => setTab("decision") },
            { bind: "2", title: "Context tab", group: "Executive", run: () => setTab("context") },
            { bind: "3", title: "Allocation tab", group: "Executive", run: () => setTab("allocation") },
            { bind: "4", title: "Evidence tab", group: "Executive", run: () => setTab("evidence") },
            { bind: "5", title: "History tab", group: "Executive", run: () => setTab("history") },
            { bind: "s", title: "Steer contract", group: "Executive", run: openSteer },
            { bind: "r", title: "Refresh executive inspector", group: "Executive", run: () => void refetch() },
            {
              bind: "up",
              title: "Previous assumption",
              group: "Executive",
              run: () => setSelectedAssumption((n) => Math.max(0, n - 1)),
            },
            {
              bind: "k",
              title: "Previous assumption",
              group: "Executive",
              run: () => setSelectedAssumption((n) => Math.max(0, n - 1)),
            },
            {
              bind: "down",
              title: "Next assumption",
              group: "Executive",
              run: () => {
                const max = Math.max(0, (view()?.explanation.assumptions.length ?? 1) - 1)
                setSelectedAssumption((n) => Math.min(max, n + 1))
              },
            },
            {
              bind: "j",
              title: "Next assumption",
              group: "Executive",
              run: () => {
                const max = Math.max(0, (view()?.explanation.assumptions.length ?? 1) - 1)
                setSelectedAssumption((n) => Math.min(max, n + 1))
              },
            },
            {
              bind: "c",
              title: "Open /context",
              group: "Executive",
              run: () => props.context.keymap.dispatch("orchestration.context"),
            },
            {
              bind: "l",
              title: "Open /learning",
              group: "Executive",
              run: () => props.context.keymap.dispatch("learning.studio"),
            },
            {
              bind: "m",
              title: "Open /memory",
              group: "Executive",
              run: () => props.context.keymap.dispatch("orchestration.memory"),
            },
            {
              bind: "b",
              title: "Open /blackboard",
              group: "Executive",
              run: () => props.context.keymap.dispatch("orchestration.blackboard"),
            },
            {
              bind: "a",
              title: "Open /artifacts",
              group: "Executive",
              run: () => props.context.keymap.dispatch("orchestration.artifacts"),
            },
          ]),
    ],
  }))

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
      {/* Header */}
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <box flexDirection="row" gap={2}>
          <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
            EXECUTIVE INTELLIGENCE
          </text>
          <Show when={view()}>
            {(v) => (
              <text fg={modeColor(theme, v().decision.mode)} attributes={TextAttributes.BOLD}>
                ● {v().modeLabel} · REV {String(v().revision).padStart(2, "0")}
              </text>
            )}
          </Show>
        </box>
        <Show when={view()}>
          {(v) => (
            <text fg={theme.text.muted}>
              Conf {formatPct(v().explanation.confidence)} · Ambig {formatPct(v().explanation.ambiguity)}
            </text>
          )}
        </Show>
      </box>

      {/* Tabs */}
      <box
        flexDirection="row"
        flexShrink={0}
        gap={2}
        backgroundColor={theme.background.raised.base}
        paddingLeft={1}
        paddingRight={1}
      >
        <For each={TABS}>
          {(item, index) => (
            <text
              fg={tab() === item.id ? theme.text.formfield.selected : theme.text.muted}
              attributes={tab() === item.id ? TextAttributes.BOLD : undefined}
              onMouseUp={() => setTab(item.id)}
            >
              {index() + 1}:{item.label}
            </text>
          )}
        </For>
      </box>

      {/* Main Content */}
      <scrollbox flexGrow={1} width="100%">
        <Show
          when={!loaded.loading}
          fallback={<text fg={theme.text.muted}>Loading authoritative executive decision…</text>}
        >
          <Show
            when={view()}
            fallback={
              <box flexDirection="column" gap={1} paddingTop={1}>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  No executive decision recorded yet for this session.
                </text>
                <text fg={theme.text.muted}>
                  Send a prompt in the main conversation (or run /why &lt;prompt&gt;) to inspect how the Cognitive
                  Executive classifies Mode 1–4, assumptions, skills, and verification checks.
                </text>
              </box>
            }
          >
            {(v) => (
              <box flexDirection="column" gap={1}>
                {/* Inline Live Steering Panel */}
                <Show when={steering()}>
                  <box
                    flexDirection="column"
                    borderStyle="single"
                    borderColor={theme.text.identity.base}
                    backgroundColor={theme.background.raised.base}
                    padding={1}
                    gap={1}
                  >
                    <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                      LIVE CONTRACT STEERING (Deterministic Kernel · rev {v().revision})
                    </text>
                    <text fg={theme.text.muted}>
                      Mode override (Tab to cycle): {modeOverride()} · Confirmed: {confirmedIDs().length} · Falsified:{" "}
                      {falsifiedIDs().length}
                    </text>
                    <input
                      focused
                      placeholder="Describe requirement change or assumption correction (Enter to submit)..."
                      value={amendmentText()}
                      onInput={(val: string) => setAmendmentText(val)}
                      onSubmit={() => void submitSteer()}
                    />
                    <Show when={steerError()}>{(err) => <text fg={outcomeColor(theme, "error")}>{err()}</text>}</Show>
                    <Show when={submitting()}>
                      <text fg={theme.text.muted}>Validating revision through Deterministic Kernel…</text>
                    </Show>
                    <ButtonBar
                      buttons={[
                        {
                          id: "steer-submit",
                          label: "Submit revision",
                          variant: "primary",
                          onPress: () => void submitSteer(),
                        },
                        {
                          id: "steer-confirm",
                          label: "Confirm selected assumption",
                          onPress: () => toggleAssumptionAction("confirm"),
                        },
                        {
                          id: "steer-falsify",
                          label: "Falsify selected assumption",
                          variant: "destructive",
                          onPress: () => toggleAssumptionAction("falsify"),
                        },
                        { id: "steer-cancel", label: "Cancel (Esc)", onPress: () => setSteering(false) },
                      ]}
                    />
                  </box>
                </Show>

                {/* Tab 1: Decision */}
                <Show when={tab() === "decision"}>
                  <box flexDirection="column" gap={1}>
                    <box flexDirection="column" backgroundColor={theme.background.raised.base} padding={1} gap={1}>
                      <text fg={theme.text.muted}>MISSION OBJECTIVE · REV {v().revision}</text>
                      <text fg={theme.text.base} attributes={TextAttributes.BOLD} wrapMode="word">
                        {v().explanation.objective}
                      </text>
                      <text fg={modeColor(theme, v().decision.mode)}>
                        {v().modeLabel} — {v().explanation.summary}
                      </text>
                    </box>

                    <Show when={v().explanation.clarifyingQuestion}>
                      {(q) => (
                        <box
                          flexDirection="column"
                          borderStyle="single"
                          borderColor={outcomeColor(theme, "warning")}
                          padding={1}
                        >
                          <text fg={outcomeColor(theme, "warning")} attributes={TextAttributes.BOLD}>
                            CLARIFYING QUESTION (High-Stakes Gate)
                          </text>
                          <text fg={theme.text.base} wrapMode="word">
                            {q()}
                          </text>
                        </box>
                      )}
                    </Show>

                    <box flexDirection="column" gap={0}>
                      <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                        EXPLICIT ASSUMPTIONS ({v().explanation.assumptions.length})
                      </text>
                      <Show
                        when={v().explanation.assumptions.length > 0}
                        fallback={<text fg={theme.text.muted}>None recorded.</text>}
                      >
                        <For each={v().explanation.assumptions}>
                          {(asm, idx) => (
                            <text
                              fg={idx() === selectedAssumption() ? theme.text.formfield.selected : theme.text.base}
                              wrapMode="word"
                            >
                              {idx() === selectedAssumption() ? "▸ " : "  "}
                              {String(idx() + 1).padStart(2, "0")} ·{" "}
                              <span style={{ fg: assumptionColor(theme, asm.status) }}>[{asm.status}]</span>{" "}
                              {asm.statement} ({formatPct(asm.confidence)}, {asm.impact})
                            </text>
                          )}
                        </For>
                      </Show>
                    </box>

                    <box flexDirection="column" gap={0}>
                      <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                        CONFIRMED REQUIREMENTS & DELIVERABLES
                      </text>
                      <For each={v().explanation.deliverables}>
                        {(del) => (
                          <text fg={theme.text.base} wrapMode="word">
                            {" "}
                            ◆ {del}
                          </text>
                        )}
                      </For>
                      <For each={v().explanation.confirmedRequirements}>
                        {(req) => (
                          <text fg={theme.text.muted} wrapMode="word">
                            {" "}
                            ✓ {req}
                          </text>
                        )}
                      </For>
                    </box>
                  </box>
                </Show>

                {/* Tab 2: Context */}
                <Show when={tab() === "context"}>
                  <Show
                    when={v().context}
                    fallback={
                      <text fg={theme.text.muted}>
                        No context diagnostics assembled yet for this session. Press c for /context.
                      </text>
                    }
                  >
                    {(ctxDiag) => (
                      <box flexDirection="column" gap={1}>
                        <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                          Context: {ctxDiag().totalTokens.toLocaleString()} /{" "}
                          {ctxDiag().modelContextWindow.toLocaleString()} tokens
                        </text>
                        <text fg={theme.text.muted}>
                          Room in the window:{" "}
                          {ctxDiag().effectiveBudgetTokens.toLocaleString()} · Deduplicated:{" "}
                          {ctxDiag().deduplicatedCount} · Masked obs: {ctxDiag().maskedObservationsCount} · Conflicts:{" "}
                          {ctxDiag().conflicts.length}
                        </text>
                        <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                          RETRIEVED KNOWLEDGE ({ctxDiag().retrieved.length})
                        </text>
                        <Show
                          when={ctxDiag().retrieved.length > 0}
                          fallback={
                            <text fg={theme.text.muted}>
                              No external memory or lessons injected (lightweight path).
                            </text>
                          }
                        >
                          <For each={ctxDiag().retrieved}>
                            {(item) => (
                              <text fg={theme.text.base} wrapMode="word">
                                • [{item.category}] {item.title} ({item.tokenCost}t) — {item.reason}
                              </text>
                            )}
                          </For>
                        </Show>
                        {/* `§7.6`: learned knowledge the model was given, with its trust and evidence, never implied to be authority. */}
                        <Show when={ctxDiag().retrieved.some(isLearnedItem)}>
                          <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                            LEARNED KNOWLEDGE IN USE ({ctxDiag().retrieved.filter(isLearnedItem).length}) · advisory · l
                            /learning
                          </text>
                          <For each={ctxDiag().retrieved.filter(isLearnedItem)}>
                            {(item) => (
                              <text fg={theme.text.muted} wrapMode="word">
                                ◆ {learnedLabel(item)} · {item.provenance}
                              </text>
                            )}
                          </For>
                        </Show>
                      </box>
                    )}
                  </Show>
                </Show>

                {/* Tab 3: Allocation */}
                <Show when={tab() === "allocation"}>
                  <box flexDirection="column" gap={1}>
                    <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                      KEEL SKILL ALLOCATION & TOPOLOGY
                    </text>
                    <text fg={theme.text.base}>
                      Topology: {v().explanation.topology} · Skills:{" "}
                      {v().explanation.skills.length > 0 ? v().explanation.skills.join(", ") : "none required"}
                    </text>
                    <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                      MODEL PROFILES & ROLES ({v().explanation.models.length})
                    </text>
                    <Show
                      when={v().explanation.models.length > 0}
                      fallback={<text fg={theme.text.muted}>Using active session default model.</text>}
                    >
                      <For each={v().explanation.models}>
                        {(m) => (
                          <text fg={theme.text.base}>
                            • {m.role}: {m.providerID ? `${m.providerID}/` : ""}
                            {m.modelID}
                            {m.tier ? ` (${m.tier})` : ""}
                          </text>
                        )}
                      </For>
                    </Show>
                    <Show when={v().explanation.fallbackStrategy}>
                      {(fb) => (
                        <box flexDirection="column">
                          <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                            FALLBACK STRATEGY
                          </text>
                          <text fg={theme.text.muted} wrapMode="word">
                            {fb()}
                          </text>
                        </box>
                      )}
                    </Show>
                  </box>
                </Show>

                {/* Tab 4: Evidence */}
                <Show when={tab() === "evidence"}>
                  <box flexDirection="column" gap={1}>
                    <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                      VERIFICATION CHECKS ({v().verificationProgress.passed}/{v().verificationProgress.planned} passed ·{" "}
                      {v().verificationProgress.failed} failed · {v().verificationProgress.pending} pending)
                    </text>
                    <For each={v().explanation.checks}>
                      {(chk) => (
                        <text fg={theme.text.base} wrapMode="word">
                          {" "}
                          □ {chk}
                        </text>
                      )}
                    </For>
                    <Show when={v().verificationProgress.evidence.length > 0}>
                      <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                        RECORDED EVIDENCE ({v().verificationProgress.evidence.length})
                      </text>
                      <For each={v().verificationProgress.evidence}>
                        {(ev) => (
                          <text
                            fg={ev.passed ? outcomeColor(theme, "success") : outcomeColor(theme, "error")}
                            wrapMode="word"
                          >
                            {ev.passed ? "✓" : "✗"} [{ev.verifierKind}] {ev.summary}
                          </text>
                        )}
                      </For>
                    </Show>
                  </box>
                </Show>

                {/* Tab 5: History */}
                <Show when={tab() === "history"}>
                  <box flexDirection="column" gap={1}>
                    <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                      CONTRACT REVISIONS ({v().revisions.length})
                    </text>
                    <Show
                      when={v().revisions.length > 0}
                      fallback={<text fg={theme.text.muted}>No contract revisions yet. Press s to steer.</text>}
                    >
                      <For each={v().revisions}>
                        {(rev) => (
                          <text fg={theme.text.base} wrapMode="word">
                            rev {rev.revision} [{rev.mode}] ({rev.actor}): {rev.amendment} · affected=
                            {rev.affectedTasks.length} preserved={rev.preservedTasks.length}
                          </text>
                        )}
                      </For>
                    </Show>
                    <text fg={theme.text.identity.base} attributes={TextAttributes.BOLD}>
                      MODE ESCALATIONS & SWITCHES ({v().escalations.length})
                    </text>
                    <Show
                      when={v().escalations.length > 0}
                      fallback={<text fg={theme.text.muted}>No mode switches recorded yet.</text>}
                    >
                      <For each={v().escalations}>
                        {(esc) => (
                          <text fg={theme.text.muted} wrapMode="word">
                            {esc.fromMode} → {esc.toMode}: {esc.reason}
                          </text>
                        )}
                      </For>
                    </Show>
                  </box>
                </Show>
              </box>
            )}
          </Show>
        </Show>
      </scrollbox>

      {/* Footer */}
      <box
        flexDirection="row"
        flexShrink={0}
        justifyContent="space-between"
        backgroundColor={theme.background.raised.base}
        paddingLeft={1}
        paddingRight={1}
      >
        <HintBar theme={theme} text="s Steer · Tab/1-5 Switch · c /context · m /memory · b /blackboard · a /artifacts · r Refresh · Esc Back" />
      </box>
    </box>
  )
}

/**
 * Compact, expandable 3-line contract preview mounted on `session.composer.top`.
 * Stays invisible on clean Mode 1 Direct requests so the main terminal remains minimal.
 */
export function ContractPreviewStrip(props: { context: Plugin.Context; sessionID: string }) {
  const theme = props.context.theme
  const [expanded, setExpanded] = createSignal(false)
  const [tick, setTick] = createSignal(0)

  const [why] = createResource(
    () => ({
      sessionID: props.sessionID,
      tick: tick(),
      dir: props.context.data.session.get(props.sessionID)?.location?.directory ?? props.context.location?.directory,
    }),
    async ({ sessionID, dir }) => {
      const response = await props.context.client.experimental.orchestration
        .why({ ...(dir ? { location: { directory: dir } } : {}), sessionID })
        .catch(() => undefined)
      return response?.data ?? null
    },
  )

  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (type === "executive.decided" || type === "executive.contract.revised" || type === "context.assembled") {
      setTick((v) => v + 1)
    }
  })
  onCleanup(() => unsubscribe())

  const visible = createMemo(() => {
    const v = why()
    if (!v) return undefined
    // Keep Mode 1 Direct completely unobtrusive unless user steered the contract or conflicts exist.
    if (v.decision.mode === "direct" && v.revisions.length === 0 && (v.context?.conflicts.length ?? 0) === 0) {
      return undefined
    }
    return v
  })

  return (
    <Show when={visible()}>
      {(v) => (
        <box
          flexDirection="column"
          backgroundColor={theme.background.raised.base}
          paddingLeft={1}
          paddingRight={1}
          onMouseUp={() => setExpanded((prev) => !prev)}
        >
          <text fg={theme.text.muted} wrapMode="none" truncate>
            <span style={{ fg: modeColor(theme, v().decision.mode) }}>● {v().modeLabel}</span>
            {" · "}rev {v().revision}
            {" · "}
            {v().explanation.objective.slice(0, 64)}
            {v().context ? ` · ${v().context!.totalTokens.toLocaleString()}t` : ""}
            {" · /why"}
          </text>
          <Show when={expanded()}>
            <text fg={theme.text.muted} wrapMode="word">
              {v().preview}
            </text>
          </Show>
        </box>
      )}
    </Show>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "why",
      render(route) {
        const data = (route.data ?? {}) as { readonly sessionID?: string; readonly prompt?: string }
        return (
          <WhyPage
            context={context}
            sessionID={data.sessionID}
            prompt={data.prompt}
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

    context.ui.slot({
      append: "session.composer.top",
      render: (props) => <ContractPreviewStrip context={context} sessionID={props.sessionID} />,
    })

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "orchestration.why",
          title: "Executive inspector: inspect Mode 1–4 decision, assumptions & live steer (/why)",
          group: "Orchestration",
          palette: true,
          slash: { name: "why" },
          run(input) {
            const current = context.ui.router.current()
            const sessionID =
              current.type === "session"
                ? current.sessionID
                : current.type === "plugin"
                  ? (current.data as { readonly sessionID?: string } | undefined)?.sessionID
                  : undefined
            const prompt = typeof input === "string" && input.trim().length > 0 ? input.trim() : undefined
            context.ui.router.navigate({
              type: "plugin",
              name: "why",
              id,
              data: {
                ...(sessionID ? { sessionID } : {}),
                ...(prompt ? { prompt } : {}),
              },
            })
          },
        },
      ],
    }))
  },
})

/** A learned entry (`learning:<trust>`) or a Keel learned procedure (`procedure:<status>`) among retrieved items. */
export const isLearnedItem = (item: { readonly source: string }) =>
  item.source.startsWith("learning:") || item.source.startsWith("procedure:")

export const learnedLabel = (item: { readonly source: string; readonly title: string; readonly summary: string }) =>
  item.source.startsWith("procedure:")
    ? `${item.title} [${item.source.slice("procedure:".length)}]`
    : `${item.title.split(":")[1]?.replaceAll("_", " ") ?? "learned"} [${item.source.slice("learning:".length)}]: ${item.summary.slice(0, 120)}`
