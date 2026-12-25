import type {
  KnowledgeHit,
  KnowledgeReadResult,
  KnowledgeSearchResult,
  KnowledgeStatus,
  LearningEntry,
  LearningJob,
  LearningProcedure,
  LearningProcedureDetail,
  LearningStatus,
  OrchestrationMemorySearchResponse,
} from "@opencode/client"
import { Plugin } from "@opencode/plugin/tui"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { Keymap } from "../../context/keymap"
import { HintBar } from "../../ui/hint-bar"
import { useToast } from "../../ui/toast"
import { outcomeColor } from "../../ui/visual-language"
import { useTerminalDimensions } from "../../util/terminal-dimensions"

const id = "opencode.intelligence"

/** Changes to the index, to learned procedures and to the session's pins are the person's: the server checks this header. */
const TRUSTED = { headers: { "x-opencode-client": "tui" } }

export const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "search", label: "Knowledge search" },
  { id: "sources", label: "Sources" },
  { id: "memory", label: "Memory" },
  { id: "patterns", label: "Patterns" },
  { id: "skills", label: "Learned skills" },
  { id: "research", label: "Research" },
  { id: "evaluations", label: "Evaluations" },
  { id: "timeline", label: "Timeline" },
  { id: "settings", label: "Settings" },
] as const
export type SectionID = (typeof SECTIONS)[number]["id"]

type Mcp = { readonly name: string; readonly status: { readonly status: string } }

/** The search terms of a query, for highlighting: words of two or more letters, without FTS5 operators. */
export const queryTerms = (query: string) =>
  [...new Set(query.toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu) ?? [])].filter(
    (word) => !["and", "or", "not", "near"].includes(word),
  )

/** A snippet split into plain and matching pieces, so matches can be drawn highlighted without HTML. */
export const highlight = (text: string, terms: ReadonlyArray<string>) => {
  if (terms.length === 0) return [{ text, match: false }]
  const pattern = new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu")
  return text
    .split(pattern)
    .filter((piece) => piece.length > 0)
    .map((piece) => ({ text: piece, match: terms.includes(piece.toLowerCase()) }))
}

const finite = (value: number | string) => (typeof value === "number" && Number.isFinite(value) ? value : 0)

/**
 * `§12.5`: what a pattern exposes — name, applicability, source, version, verification state, evidence, limitations,
 * last validation and reuse history — from the procedure and its evaluations.
 */
export const patternFacts = (procedure: LearningProcedure, detail?: LearningProcedureDetail) => {
  const evaluations = (detail?.evaluations ?? []).filter((item) => item.version === procedure.version)
  const last = evaluations.toSorted((a, b) => b.at - a.at)[0]
  return {
    name: `${procedure.polarity === "avoid" ? "Avoid: " : ""}${procedure.name}`,
    applicability: [
      ...(procedure.applicability.skill ? [`skill ${procedure.applicability.skill}`] : []),
      ...(procedure.applicability.model ? [`model ${procedure.applicability.model}`] : []),
      ...(procedure.applicability.failureKind
        ? [`after a ${procedure.applicability.failureKind.replaceAll("_", " ")} failure`]
        : []),
      ...(procedure.applicability.paths ?? []).map((item) => `files ${item}`),
      ...(procedure.applicability.tools ?? []).map((item) => `tool ${item}`),
      ...(procedure.applicability.excludedWorkloads ?? []).map((item) => `not for ${item} (harmed there)`),
    ],
    source: `${procedure.origin}${procedure.sources.length > 0 ? `, from ${procedure.sources.length} learned item${procedure.sources.length === 1 ? "" : "s"}` : ""}`,
    version: procedure.version,
    verification: procedure.status,
    confidence: Math.round(finite(procedure.confidence) * 100),
    evidence: procedure.evidence,
    limitations: procedure.limitations,
    lastValidation: last ? { at: last.at, passed: last.passed, detail: last.detail } : undefined,
    reuse: { uses: procedure.uses, successes: procedure.successes, failures: procedure.failures },
  }
}

export type TimelineItem = {
  readonly at: number
  readonly kind: "learned" | "job" | "procedure"
  readonly text: string
}

/** One timeline of what was learned, what learning ran and how procedures changed, newest first. */
export const timelineOf = (input: {
  readonly entries: ReadonlyArray<LearningEntry>
  readonly jobs: ReadonlyArray<LearningJob>
  readonly procedures: ReadonlyArray<LearningProcedure>
  readonly limit?: number
}): ReadonlyArray<TimelineItem> =>
  [
    ...input.entries.map((entry) => ({
      at: entry.timeCreated,
      kind: "learned" as const,
      text: `${entry.kind.replaceAll("_", " ")} (${entry.trust}): ${entry.text}`,
    })),
    ...input.jobs.map((job) => ({
      at: job.timeUpdated,
      kind: "job" as const,
      text: `${job.kind.replaceAll("_", " ")} ${job.status}${job.captured > 0 ? `, ${job.captured} captured` : ""}${job.error ? `: ${job.error}` : ""}`,
    })),
    ...input.procedures.map((item) => ({
      at: item.timeUpdated,
      kind: "procedure" as const,
      text: `${item.name} v${item.version} ${item.status}${item.reason ? `: ${item.reason}` : ""}`,
    })),
  ]
    .toSorted((a, b) => b.at - a.at)
    .slice(0, input.limit ?? 100)

/** Graphiti is optional and external: it is a configured MCP server named like it, or nothing. */
export const graphitiState = (servers: ReadonlyArray<Mcp> | undefined) => {
  const server = (servers ?? []).find((item) => item.name.toLowerCase().includes("graphiti"))
  if (!server) return "not added (optional: add it from /apps for a temporal entity graph)"
  return `${server.name}: ${server.status.status.replaceAll("_", " ")}`
}

const ago = (when: number | string, now: number) => {
  const at = finite(when)
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

export function IntelligenceStudio(props: {
  context: Plugin.Context
  sessionID?: string
  section?: SectionID
  onClose: () => void
}) {
  const theme = props.context.theme
  const toast = useToast()
  const dimensions = useTerminalDimensions()
  const [section, setSection] = createSignal<SectionID>(props.section ?? "overview")
  const [selected, setSelected] = createSignal(0)
  const [mode, setMode] = createSignal<"browse" | "search" | "correct">("browse")
  const [query, setQuery] = createSignal("")
  const [submitted, setSubmitted] = createSignal("")
  /** Bumped to read the same search again, after something it showed was forgotten. */
  const [searched, setSearched] = createSignal(0)
  const [draft, setDraft] = createSignal("")
  // A forget, revoke or retire needs the same key twice on the same item: the first press only arms it.
  const [armed, setArmed] = createSignal<string>()
  const [tick, setTick] = createSignal(0)
  const location = () => {
    const dir =
      (props.sessionID ? props.context.data.session.get(props.sessionID)?.location : undefined)?.directory ??
      props.context.location?.directory
    return dir ? { location: { directory: dir } } : {}
  }
  const api = () => props.context.client.experimental
  let pending: ReturnType<typeof setTimeout> | undefined
  const unsubscribe = props.context.data.listen((event) => {
    const type = (event.details as { readonly type?: string }).type ?? ""
    if (!(type.startsWith("learning.") || type.startsWith("blackboard.") || type.startsWith("knowledge.") || type === "server.connected")) return
    if (mode() !== "browse") return
    if (pending) clearTimeout(pending)
    pending = setTimeout(() => {
      pending = undefined
      setTick((value) => value + 1)
    }, 1000)
  })
  onCleanup(() => {
    unsubscribe()
    if (pending) clearTimeout(pending)
  })
  const now = () => Date.now()

  const [knowledge] = createResource(
    () => ({ tick: tick(), loc: location() }),
    async ({ loc }) =>
      (
        await api()
          .knowledge.status(loc)
          .catch(() => undefined)
      )?.data as KnowledgeStatus | undefined,
  )
  const [learning] = createResource(
    () => ({ tick: tick(), loc: location() }),
    async ({ loc }) =>
      (
        await api()
          .learning.status(loc)
          .catch(() => undefined)
      )?.data as LearningStatus | undefined,
  )
  const [procedures] = createResource(
    () => ({ tick: tick(), loc: location() }),
    async ({ loc }) =>
      ((
        await api()
          .learning.procedures(loc)
          .catch(() => undefined)
      )?.data ?? []) as ReadonlyArray<LearningProcedure>,
  )
  const [entries] = createResource(
    () => ({ tick: tick(), loc: location() }),
    async ({ loc }) =>
      ((
        await api()
          .learning.entries(loc)
          .catch(() => undefined)
      )?.data ?? []) as ReadonlyArray<LearningEntry>,
  )
  const [servers] = createResource(
    () => (section() === "overview" || section() === "settings" ? { tick: tick() } : undefined),
    async () => ((await props.context.client.mcp.list(location()).catch(() => undefined))?.data ?? []) as ReadonlyArray<Mcp>,
  )
  const [results] = createResource(
    () => (submitted() ? { query: submitted(), loc: location(), searched: searched() } : undefined),
    async ({ query, loc }) =>
      (
        await api()
          .knowledge.search({ ...loc, query })
          .catch(() => undefined)
      )?.data as KnowledgeSearchResult | undefined,
  )
  const [memory] = createResource(
    () => (section() === "memory" ? { tick: tick(), loc: location(), query: submitted() } : undefined),
    async ({ loc, query }) =>
      (
        await api()
          .orchestration.memory({ ...loc, ...(query ? { query } : {}), limit: 50 })
          .catch(() => undefined)
      )?.data as OrchestrationMemorySearchResponse | undefined,
  )

  const patterns = createMemo(() => procedures() ?? [])
  const skills = createMemo(() => patterns().filter((item) => item.status === "verified" && item.polarity === "do"))
  const research = createMemo(() =>
    (entries() ?? []).filter((item) => item.kind === "research_technique" || item.kind === "dependency_compat"),
  )
  const timeline = createMemo(() =>
    timelineOf({ entries: entries() ?? [], jobs: learning()?.jobs ?? [], procedures: patterns() }),
  )
  // What research and subagents found in this project, from the Blackboard they report to; learned techniques follow.
  const [findings] = createResource(
    () => (section() === "research" ? { tick: tick(), loc: location() } : undefined),
    async ({ loc }) =>
      ((
        await api()
          .orchestration.blackboard({ ...loc, kind: "finding", limit: 100 })
          .catch(() => undefined)
      )?.data?.items ?? []).filter((item) => item.scope === "subagents" || item.scope.startsWith("research")),
  )
  const failures = createMemo(() => knowledge()?.failures ?? [])
  const hits = createMemo(() => results()?.hits ?? [])

  /** The rows of the current section's list; each section's detail reads the selected row. */
  const rows = createMemo(
    (): ReadonlyArray<{
      readonly key: string
      readonly text: string
      readonly tone?: "warning" | "error" | "success"
    }> => {
      const current = section()
      if (current === "search")
        return hits().map((hit) => ({
          key: hit.handle,
          text: `${hit.path} · ${hit.label}`,
          ...(hit.stale ? { tone: "warning" as const } : {}),
        }))
      if (current === "sources")
        return [
          ...(knowledge()?.sources ?? []).map((source) => ({
            key: source.id,
            text: `${source.kind === "records" ? "harness records" : source.root}${source.scanning ? " (scanning)" : ""}${source.active ? "" : " (removed)"}`,
            ...(source.error ? { tone: "error" as const } : {}),
          })),
          ...failures().map((failure) => ({
            key: `failure:${failure.documentID}`,
            text: `failed: ${failure.path} (${failure.kind})`,
            tone: "error" as const,
          })),
        ]
      if (current === "memory")
        return (memory()?.items ?? []).map((item) => ({
          key: item.handle,
          // Lessons of a specialist share one title, and a subagent's or a learned item's is an id: the list shows what they say.
          text: `${item.category} · ${item.source === "lessons" || item.scope === "subagents" || item.title.startsWith("learned:") ? item.summary.replace(/\s+/g, " ") : item.title}`,
          ...(item.superseded ? { tone: "warning" as const } : {}),
        }))
      if (current === "patterns" || current === "evaluations")
        return patterns().map((item) => ({
          key: item.id,
          text: `${item.polarity === "avoid" ? "avoid: " : ""}${item.name} v${item.version}`,
          ...(item.status === "quarantined"
            ? { tone: "error" as const }
            : item.status === "verified"
              ? { tone: "success" as const }
              : {}),
        }))
      if (current === "skills") return skills().map((item) => ({ key: item.id, text: `${item.name} v${item.version}` }))
      if (current === "research")
        return [
          ...(findings() ?? []).map((item) => ({ key: item.handle as string, text: item.summary })),
          ...research().map((item) => ({ key: item.handle as string, text: item.text })),
        ]
      if (current === "timeline")
        return timeline().map((item, index) => ({
          key: `t${index}`,
          text: `${ago(item.at, now())} · ${item.kind} · ${item.text}`,
        }))
      return []
    },
  )
  createEffect(() => {
    if (selected() >= rows().length) setSelected(Math.max(0, rows().length - 1))
  })
  const row = () => rows()[selected()]
  const procedure = () => patterns().find((item) => item.id === row()?.key)
  const hit = () => hits().find((item) => item.handle === row()?.key)
  const source = () => (knowledge()?.sources ?? []).find((item) => item.id === row()?.key)

  const [detail] = createResource(
    () =>
      (section() === "patterns" || section() === "skills" || section() === "evaluations") && procedure()
        ? { id: procedure()!.id, loc: location(), tick: tick() }
        : undefined,
    async ({ id, loc }) =>
      (
        await api()
          .learning.procedure({ ...loc, id })
          .catch(() => undefined)
      )?.data as LearningProcedureDetail | undefined,
  )
  const [preview] = createResource(
    () => (section() === "search" && hit() ? { handle: hit()!.handle, loc: location() } : undefined),
    async ({ handle, loc }) =>
      (
        await api()
          .knowledge.read({ ...loc, handle })
          .catch(() => undefined)
      )?.data as KnowledgeReadResult | undefined,
  )

  const report = (message: string, ok: boolean) => toast.show({ message, variant: ok ? "success" : "error" })
  const failed = (error: unknown) => String((error as { message?: string }).message ?? error)
  const confirm = (key: string, what: string) => {
    if (armed() === key) {
      setArmed(undefined)
      return true
    }
    setArmed(key)
    toast.show({ message: `Press the same key again to ${what}`, variant: "warning" })
    return false
  }
  createEffect(() => {
    void section()
    void selected()
    setArmed(undefined)
  })

  const attach = async (target: KnowledgeHit) => {
    if (!props.sessionID) return report("Open the Intelligence Studio from a session to attach to its context", false)
    await api()
      .context.pin(
        {
          ...location(),
          sessionID: props.sessionID,
          handle: target.handle,
          pinned: true,
          note: `${target.label} — ${target.path}`,
        },
        TRUSTED,
      )
      .then(
        () =>
          report(
            `Attached ${target.path} to this session's context: it stays in the prompt as a pinned reference`,
            true,
          ),
        (error) => report(`Not attached: ${failed(error)}`, false),
      )
  }
  const forgetDocument = async (target: KnowledgeHit) => {
    if (!confirm(`forget:${target.documentID}`, `forget ${target.path} from the index (it is never indexed again)`))
      return
    await api()
      .knowledge.forget(
        { ...location(), documentID: target.documentID, reason: "forgotten in the Intelligence Studio" },
        TRUSTED,
      )
      .then(
        (result) => {
          report(
            `Forgot ${target.path}: ${result.data.removed} indexed piece${result.data.removed === 1 ? "" : "s"} removed`,
            true,
          )
          setSearched((value) => value + 1)
        },
        (error) => report(`Not forgotten: ${failed(error)}`, false),
      )
  }
  const sourceAction = async (action: "reindex" | "pause" | "revoke") => {
    const current = source()
    if (!current) return
    if (
      action === "revoke" &&
      !confirm(`revoke:${current.id}`, `stop indexing ${current.root} and remove everything it added`)
    )
      return
    await api()
      .knowledge.source({ ...location(), sourceID: current.id, action }, TRUSTED)
      .then(
        () => {
          report(
            action === "reindex"
              ? `Reindexing ${current.root} in the background`
              : action === "pause"
                ? `Paused scanning ${current.root}; the checkpoint is kept`
                : `Removed ${current.root} from the index; it comes back the next time this folder is opened with indexing on`,
            true,
          )
          setTick((value) => value + 1)
        },
        (error) => report(`Not changed: ${failed(error)}`, false),
      )
  }
  const procedureAction = async (action: "quarantine" | "restore" | "rollback" | "retire") => {
    const current = procedure()
    if (!current) return
    if (action === "retire" && !confirm(`retire:${current.id}`, `retire ${current.name} so it is no longer used`))
      return
    if (action === "rollback" && current.parentVersion === undefined)
      return report(`${current.name} has no earlier version to roll back to`, false)
    await api()
      .learning.procedureAction(
        {
          ...location(),
          id: current.id,
          action,
          ...(action === "rollback" ? { version: current.parentVersion } : {}),
          reason: "from the Intelligence Studio",
        },
        TRUSTED,
      )
      .then(
        () => {
          report(
            action === "quarantine"
              ? `${current.name} is disabled (quarantined): it is no longer offered to agents`
              : action === "restore"
                ? `${current.name} is offered again`
                : action === "rollback"
                  ? `${current.name} rolled back to version ${current.parentVersion}`
                  : `${current.name} is retired`,
            true,
          )
          setTick((value) => value + 1)
        },
        (error) => report(`Not changed: ${failed(error)}`, false),
      )
  }
  const correct = async () => {
    const current = procedure()
    const text = draft().trim()
    if (!current || !text) return
    await api()
      .learning.procedureAction(
        {
          ...location(),
          id: current.id,
          action: "correct",
          changes: { limitations: [...current.limitations, text] },
          reason: "corrected in the Intelligence Studio",
        },
        TRUSTED,
      )
      .then(
        () => {
          report(
            `${current.name}: a corrected version was made; it is evaluated again before it counts as verified`,
            true,
          )
          setMode("browse")
          setDraft("")
          setTick((value) => value + 1)
        },
        (error) => report(`Not corrected: ${failed(error)}`, false),
      )
  }
  const togglePause = async () => {
    await api()
      .learning.pause({ ...location(), paused: !learning()?.paused }, TRUSTED)
      .then(
        () => {
          report(
            learning()?.paused
              ? "Background learning resumed"
              : "Background learning paused; nothing new is learned until you resume",
            true,
          )
          setTick((value) => value + 1)
        },
        (error) => report(`Not changed: ${failed(error)}`, false),
      )
  }

  const move = (delta: number) =>
    setSelected((value) => Math.min(Math.max(0, rows().length - 1), Math.max(0, value + delta)))
  const go = (delta: number) => {
    const index = SECTIONS.findIndex((item) => item.id === section())
    setSection(SECTIONS[(index + delta + SECTIONS.length) % SECTIONS.length]!.id)
    setSelected(0)
  }

  Keymap.createLayer(() => ({
    commands: [
      {
        bind: "escape",
        title: "Back",
        group: "Intelligence",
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
            { bind: "tab", title: "Next section", group: "Intelligence", run: () => go(1) },
            { bind: "shift+tab", title: "Previous section", group: "Intelligence", run: () => go(-1) },
            { bind: "j", title: "Next", group: "Intelligence", run: () => move(1) },
            { bind: "down", title: "Next", group: "Intelligence", run: () => move(1) },
            { bind: "k", title: "Previous", group: "Intelligence", run: () => move(-1) },
            { bind: "up", title: "Previous", group: "Intelligence", run: () => move(-1) },
            {
              bind: "/",
              title: "Search",
              group: "Intelligence",
              run: () => {
                if (section() !== "search" && section() !== "memory") setSection("search")
                setMode("search")
              },
            },
            {
              bind: "a",
              title: "Attach the result to this session's context",
              group: "Intelligence",
              run: () => (section() === "search" && hit() ? void attach(hit()!) : undefined),
            },
            {
              bind: "f",
              title: "Forget the document",
              group: "Intelligence",
              run: () => (section() === "search" && hit() ? void forgetDocument(hit()!) : undefined),
            },
            {
              bind: "r",
              title: "Reindex the source / refresh",
              group: "Intelligence",
              run: () =>
                section() === "sources" && source() ? void sourceAction("reindex") : setTick((value) => value + 1),
            },
            {
              bind: "p",
              title: "Pause the source / background learning",
              group: "Intelligence",
              run: () =>
                section() === "sources" && source()
                  ? void sourceAction("pause")
                  : section() === "settings"
                    ? void togglePause()
                    : undefined,
            },
            {
              bind: "x",
              title: "Remove the source / retire the pattern",
              group: "Intelligence",
              run: () =>
                section() === "sources"
                  ? void sourceAction("revoke")
                  : procedure()
                    ? void procedureAction("retire")
                    : undefined,
            },
            {
              bind: "q",
              title: "Disable (quarantine) the pattern",
              group: "Intelligence",
              run: () => (procedure() ? void procedureAction("quarantine") : undefined),
            },
            {
              bind: "u",
              title: "Use the pattern again",
              group: "Intelligence",
              run: () => (procedure() ? void procedureAction("restore") : undefined),
            },
            {
              bind: "b",
              title: "Roll the pattern back a version",
              group: "Intelligence",
              run: () => (procedure() ? void procedureAction("rollback") : undefined),
            },
            {
              bind: "c",
              title: "Correct the pattern",
              group: "Intelligence",
              run: () => {
                if (!procedure()) return
                setDraft("")
                setMode("correct")
              },
            },
          ]),
    ],
  }))

  const wide = () => dimensions().width >= 100
  const tone = (value: "warning" | "error" | "success" | undefined) =>
    value ? outcomeColor(theme, value) : theme.text.base
  const status = () => {
    const current = knowledge()
    const docs = current ? Object.entries(current.documents).reduce((sum, [, count]) => sum + finite(count), 0) : 0
    return current?.available === false
      ? `knowledge index unavailable: ${current.reason ?? "FTS5 is not available"}`
      : `${docs} documents · ${current?.chunks ?? 0} pieces · ${failures().length} failed`
  }
  const footer = () => {
    if (mode() === "search") return "Type a search · Enter Search · Esc Stop typing"
    if (mode() === "correct") return "Type a limitation or correction · Enter Save as a new version · Esc Cancel"
    const current = section()
    if (current === "search")
      return "/ Search · j/k Move · a Attach to session · f Forget (twice) · Tab Section · Esc Back"
    if (current === "sources") return "j/k Move · r Reindex · p Pause · x Remove (twice) · Tab Section · Esc Back"
    if (current === "patterns" || current === "skills")
      return "j/k Move · q Disable · u Use again · b Roll back · c Correct · x Retire (twice) · Tab Section · Esc Back"
    if (current === "settings") return "p Pause/resume background learning · Tab Section · Esc Back"
    if (current === "memory") return "/ Search memory · j/k Move · Tab Section · Esc Back"
    return "j/k Move · r Refresh · Tab Section · Esc Back"
  }

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={theme.background.base}>
      <box flexDirection="row" flexShrink={0} paddingLeft={1} paddingRight={1} gap={2}>
        <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
          Intelligence Studio
        </text>
        <text fg={theme.text.muted} wrapMode="none" truncate>
          {status()}
        </text>
      </box>
      <box flexGrow={1} flexDirection="row" minHeight={0}>
        <box width={20} flexShrink={0} border borderColor={theme.border.base} paddingLeft={1}>
          <For each={SECTIONS}>
            {(item) => (
              <text
                fg={item.id === section() ? theme.text.action.primary.selected : theme.text.muted}
                attributes={item.id === section() ? TextAttributes.BOLD : undefined}
                onMouseUp={() => (setSection(item.id), setSelected(0))}
              >
                {item.label}
              </text>
            )}
          </For>
        </box>
        <Show when={section() !== "overview" && section() !== "settings"}>
          <box
            width={wide() && row() ? "45%" : undefined}
            flexGrow={wide() && row() ? 0 : 1}
            border
            borderColor={theme.border.base}
            paddingLeft={1}
            paddingRight={1}
          >
            <Show when={section() === "search" || section() === "memory"}>
              <text fg={theme.text.muted} wrapMode="none" truncate>
                {submitted() ? `"${submitted()}"` : "press / to search"}
                {section() === "search" && results()?.notice ? ` · ${results()!.notice}` : ""}
              </text>
            </Show>
            <scrollbox flexGrow={1}>
              <Show when={rows().length > 0} fallback={<text fg={theme.text.muted}>{emptyText(section())}</text>}>
                <For each={rows()}>
                  {(item, index) => (
                    <text
                      fg={tone(item.tone)}
                      bg={index() === selected() ? theme.background.raised.base : undefined}
                      wrapMode="none"
                      truncate
                      onMouseUp={() => setSelected(index())}
                    >
                      {item.text}
                    </text>
                  )}
                </For>
              </Show>
            </scrollbox>
          </box>
        </Show>
        <Show when={(wide() && row()) || section() === "overview" || section() === "settings"}>
          <box flexGrow={1} border borderColor={theme.border.base} paddingLeft={1} paddingRight={1}>
            <scrollbox flexGrow={1}>
              <Show when={section() === "overview"}>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  Knowledge
                </text>
                <text fg={theme.text.muted}>{status()}</text>
                <text fg={theme.text.muted}>
                  {(knowledge()?.sources ?? []).length} sources,{" "}
                  {(knowledge()?.sources ?? []).filter((item) => item.scanning).length} scanning
                </text>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  Learning
                </text>
                <text fg={theme.text.muted}>
                  {learning()?.enabled
                    ? learning()?.paused
                      ? "on, paused"
                      : "on, running in the background"
                    : "off (turn on experimental.advisory_learning)"}
                </text>
                <text fg={theme.text.muted}>
                  {learning()?.entries ?? 0} learned items · {patterns().length} procedures ({skills().length} verified
                  skills) · reused {learning()?.reuse.uses ?? 0} times, {learning()?.reuse.successes ?? 0} succeeded
                </text>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  Recent useful discoveries
                </text>
                <For
                  each={timeline()
                    .filter((item) => item.kind !== "job")
                    .slice(0, 5)}
                  fallback={
                    <text fg={theme.text.muted}>None yet: a check that passes, or a run, teaches the first ones.</text>
                  }
                >
                  {(item) => <text fg={theme.text.muted}>· {item.text}</text>}
                </For>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  Graphiti
                </text>
                <text fg={theme.text.muted}>{graphitiState(servers())}</text>
                <text fg={theme.text.muted}>
                  Learning is advisory: it suggests, the run's checks decide. Nothing here needs managing unless it is
                  wrong.
                </text>
              </Show>
              <Show when={section() === "settings"}>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  Background learning
                </text>
                <text fg={theme.text.muted}>
                  {learning()?.enabled
                    ? learning()?.paused
                      ? "paused (press p to resume)"
                      : "running (press p to pause)"
                    : "off: enable experimental.advisory_learning"}
                </text>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  Scope and privacy
                </text>
                <text fg={theme.text.muted}>
                  Knowledge and learning are kept per project, on this machine, in the harness database.
                </text>
                <text fg={theme.text.muted}>
                  Only folders you opened, and the harness's own records, are indexed; secrets tables are never
                  exported.
                </text>
                <text fg={theme.text.muted}>
                  Forgetting a document tombstones its path and hash; forgetting a project is in /system.
                </text>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  Graphiti (optional, external)
                </text>
                <text fg={theme.text.muted}>{graphitiState(servers())}</text>
              </Show>
              <Show when={section() === "search" && hit()}>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  {hit()!.path} · {hit()!.label}
                </text>
                <text fg={theme.text.muted}>
                  {hit()!.provenance} · revision {hit()!.revision} · indexed {ago(hit()!.indexedAt, now())}
                  {hit()!.stale ? " · changed since indexing, reindexing" : ""}
                  {hit()!.verified ? " · matches a verified artifact" : " · retrieved, not verified"}
                </text>
                <text fg={theme.text.base}>
                  <For each={highlight(hit()!.snippet, queryTerms(submitted()))}>
                    {(piece) =>
                      piece.match ? (
                        <span style={{ fg: theme.text.action.primary.selected, attributes: TextAttributes.BOLD }}>
                          {piece.text}
                        </span>
                      ) : (
                        <>{piece.text}</>
                      )
                    }
                  </For>
                </text>
                <Show when={(results()?.contradictions ?? []).some((item) => item.handles.includes(hit()!.handle))}>
                  <text fg={outcomeColor(theme, "warning")}>
                    Contradicted by another source: check both before relying on it
                  </text>
                </Show>
                <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
                  Source
                </text>
                <text fg={theme.text.muted}>
                  {preview.loading
                    ? "reading the source…"
                    : preview()
                      ? `the matching region (${preview()!.totalUnits} ${preview()!.unit})${preview()!.changed ? ", changed since indexing" : ""}${preview()!.truncated ? "; more of the source remains past this part" : ""}`
                      : "the source could not be read"}
                </text>
                <text fg={theme.text.base}>{preview()?.content ?? ""}</text>
              </Show>
              <Show when={section() === "sources" && source()}>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  {source()!.root}
                </text>
                <text fg={theme.text.muted}>
                  {source()!.kind} · generation {source()!.generation} ·{" "}
                  {source()!.active
                    ? source()!.scanning
                      ? "scanning now"
                      : "indexed"
                    : "removed (indexed again when this folder is opened with indexing on)"}
                </text>
                <text fg={theme.text.muted}>
                  {source()!.scanFinished
                    ? `last scan finished ${ago(source()!.scanFinished!, now())}`
                    : source()!.scanStarted
                      ? `scan started ${ago(source()!.scanStarted!, now())}`
                      : "not scanned yet"}
                </text>
                <Show when={source()!.error}>
                  <text fg={outcomeColor(theme, "error")}>{source()!.error}</text>
                </Show>
              </Show>
              <Show when={section() === "sources" && row()?.key.startsWith("failure:")}>
                <For each={failures().filter((item) => `failure:${item.documentID}` === row()?.key)}>
                  {(item) => (
                    <>
                      <text fg={outcomeColor(theme, "error")}>{item.path}</text>
                      <text fg={theme.text.muted}>
                        {item.kind}: {item.detail}
                      </text>
                    </>
                  )}
                </For>
              </Show>
              <Show when={section() === "memory" && row()}>
                <For each={(memory()?.items ?? []).filter((item) => item.handle === row()?.key)}>
                  {(item) => (
                    <>
                      <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                        {item.scope === "subagents" ? "Subagent result" : item.title.startsWith("learned:") ? "Learned" : item.title}
                      </text>
                      <text fg={theme.text.muted}>
                        {item.category} · {item.scope} · {item.verified ? "verified" : "unverified"} · {item.provenance}{" "}
                        · {ago(item.observedAt, now())}
                        {item.superseded ? " · superseded" : ""}
                      </text>
                      <text fg={theme.text.base}>{item.summary}</text>
                    </>
                  )}
                </For>
                <Show when={(memory()?.conflicts ?? []).length > 0}>
                  <text fg={outcomeColor(theme, "warning")}>
                    {memory()!.conflicts.length} conflicting memories found
                  </text>
                </Show>
              </Show>
              <Show when={(section() === "patterns" || section() === "skills") && procedure()}>
                <PatternDetail context={props.context} procedure={procedure()!} detail={detail()} now={now()} />
              </Show>
              <Show when={section() === "evaluations" && procedure()}>
                <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
                  {procedure()!.name}
                </text>
                <Show
                  when={(detail()?.evaluations ?? []).length > 0}
                  fallback={<text fg={theme.text.muted}>Not evaluated yet.</text>}
                >
                  <For each={(detail()?.evaluations ?? []).toSorted((a, b) => b.at - a.at)}>
                    {(item) => (
                      <text
                        fg={
                          item.passed === false
                            ? outcomeColor(theme, "error")
                            : item.passed
                              ? outcomeColor(theme, "success")
                              : theme.text.muted
                        }
                      >
                        v{item.version} {item.kind} {item.passed === undefined ? "" : item.passed ? "passed" : "failed"}{" "}
                        · {ago(item.at, now())} · {item.detail}
                      </text>
                    )}
                  </For>
                </Show>
              </Show>
              <Show when={section() === "research" && row()}>
                <For each={(findings() ?? []).filter((item) => item.handle === row()?.key)}>
                  {(item) => (
                    <>
                      <text fg={theme.text.base}>{item.summary}</text>
                      <text fg={theme.text.muted}>
                        {item.scope} · {item.verified ? "verified" : "not verified"} · {ago(item.observedAt, now())}
                      </text>
                      <text fg={theme.text.muted}>Open it whole in /blackboard.</text>
                    </>
                  )}
                </For>
                <For each={research().filter((item) => item.handle === row()?.key)}>
                  {(item) => (
                    <>
                      <text fg={theme.text.base}>{item.text}</text>
                      <text fg={theme.text.muted}>
                        {item.kind.replaceAll("_", " ")} · {item.trust} · {item.provenance.origin}
                        {item.provenance.context ? ` · ${item.provenance.context}` : ""} ·{" "}
                        {ago(item.timeCreated, now())}
                      </text>
                    </>
                  )}
                </For>
              </Show>
            </scrollbox>
          </box>
        </Show>
      </box>
      <Show when={mode() !== "browse"}>
        <box flexShrink={0} paddingLeft={1} paddingRight={1} border borderColor={theme.border.base}>
          <text fg={theme.text.muted}>
            {mode() === "search"
              ? section() === "memory"
                ? "Search memory"
                : "Search knowledge"
              : `Correct ${procedure()?.name ?? ""}`}
          </text>
          <input
            focused
            value={mode() === "search" ? query() : draft()}
            onInput={(value: string) => (mode() === "search" ? setQuery(value) : setDraft(value))}
            onSubmit={() => {
              if (mode() === "correct") return void correct()
              setSubmitted(query().trim())
              setSelected(0)
              setMode("browse")
            }}
          />
        </box>
      </Show>
      <box flexShrink={0} paddingLeft={1}>
        <HintBar theme={theme} text={footer()} />
      </box>
    </box>
  )
}

function emptyText(section: SectionID) {
  if (section === "search")
    return "Press / and type what you are looking for. Results are retrieved from your indexed folders, not verified."
  if (section === "sources")
    return "No sources yet: the folder you open becomes one when knowledge indexing is on (experimental.knowledge_index)."
  if (section === "memory") return "No memories found."
  if (section === "evaluations") return "Nothing evaluated yet: each learned pattern's checks and reuses are listed here."
  if (section === "patterns")
    return "No learned patterns yet: they are consolidated from verified runs and what you teach."
  if (section === "skills") return "No verified learned skills yet: a pattern becomes one once its evidence holds up."
  if (section === "research") return "No research yet. Ask for deep research, or start a subagent: what they find is listed here as they finish."
  return "Nothing learned yet."
}

function PatternDetail(props: {
  context: Plugin.Context
  procedure: LearningProcedure
  detail?: LearningProcedureDetail
  now: number
}) {
  const theme = props.context.theme
  const facts = () => patternFacts(props.procedure, props.detail)
  const line = (label: string, value: string) => (
    <text fg={theme.text.base}>
      <span style={{ fg: theme.text.muted }}>{label} </span>
      {value}
    </text>
  )
  return (
    <>
      <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
        {facts().name}
      </text>
      <text fg={theme.text.muted}>{props.procedure.purpose}</text>
      {line("Applies when", facts().applicability.join("; ") || "no limits recorded")}
      {line("Source", facts().source)}
      {line("Version", `${facts().version}${props.detail ? ` of ${props.detail.versions.length}` : ""}`)}
      {line("Verification", `${facts().verification}, confidence ${facts().confidence}%`)}
      {line(
        "Last validation",
        facts().lastValidation
          ? `${ago(facts().lastValidation!.at, props.now)}: ${facts().lastValidation!.passed === false ? "failed" : "passed"} — ${facts().lastValidation!.detail}`
          : "not validated yet",
      )}
      {line(
        "Reuse",
        `${facts().reuse.uses} uses, ${facts().reuse.successes} succeeded, ${facts().reuse.failures} failed`,
      )}
      <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
        Steps
      </text>
      <For each={props.procedure.steps}>
        {(step, index) => (
          <text fg={theme.text.base}>
            {index() + 1}. {step}
          </text>
        )}
      </For>
      <Show when={facts().limitations.length > 0}>
        <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
          Known limitations
        </text>
        <For each={facts().limitations}>{(item) => <text fg={theme.text.base}>· {item}</text>}</For>
      </Show>
      <Show when={facts().evidence.length > 0}>
        <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
          Evidence
        </text>
        <For each={facts().evidence.slice(0, 6)}>{(item) => <text fg={theme.text.muted}>· {item}</text>}</For>
      </Show>
      <Show when={(props.detail?.versions.length ?? 0) > 1}>
        <text fg={theme.text.muted} attributes={TextAttributes.BOLD}>
          Versions
        </text>
        <For each={props.detail!.versions.toSorted((a, b) => b.version - a.version)}>
          {(item) => (
            <text fg={theme.text.muted}>
              v{item.version} {item.status}
              {item.reason ? `: ${item.reason}` : ""}
            </text>
          )}
        </For>
      </Show>
    </>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.router.register({
      name: "intelligence",
      render: (route) => {
        const data = (route.data ?? {}) as { readonly sessionID?: string; readonly section?: SectionID }
        const back = () =>
          data.sessionID
            ? context.ui.router.navigate({ type: "session", sessionID: data.sessionID })
            : context.ui.router.navigate({ type: "home" })
        return <IntelligenceStudio context={context} sessionID={data.sessionID} section={data.section} onClose={back} />
      },
    })
    const open = (section?: SectionID) => {
      const current = context.ui.router.current()
      const sessionID =
        current.type === "session"
          ? current.sessionID
          : current.type === "plugin"
            ? (current.data as { readonly sessionID?: string } | undefined)?.sessionID
            : undefined
      context.ui.router.navigate({
        type: "plugin",
        name: "intelligence",
        id,
        data: { ...(sessionID ? { sessionID } : {}), ...(section ? { section } : {}) },
      })
    }
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "intelligence.studio",
          title: "Intelligence Studio: knowledge search, sources, memory, learned patterns and skills (/intelligence)",
          group: "System",
          palette: true,
          slash: { name: "intelligence" },
          run: () => open(),
        },
        {
          id: "intelligence.search",
          title: "Search project knowledge (Intelligence Studio, /knowledge)",
          group: "System",
          palette: true,
          slash: { name: "knowledge" },
          run: () => open("search"),
        },
        {
          id: "intelligence.patterns",
          title: "Learned patterns: inspect, disable, correct or roll back (Intelligence Studio, /patterns)",
          group: "System",
          palette: true,
          slash: { name: "patterns" },
          run: () => open("patterns"),
        },
        {
          id: "intelligence.research",
          title: "Research findings and their sources (Intelligence Studio, /research)",
          group: "System",
          palette: true,
          slash: { name: "research" },
          run: () => open("research"),
        },
      ],
    }))
  },
})
