import type { SessionMessageInfo } from "@opencode/client"
import { FindCompare } from "@opencode/core/find/compare"
import { Plugin } from "@opencode/plugin/tui"
import { FindDeep } from "@opencode/schema/find-deep"
import { createEffect, createResource, createSignal, onCleanup, Show } from "solid-js"
import { useDialog } from "../../ui/dialog"
import { FindCardDialog, FindPageDialog, type Candidate } from "./find-card"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"

const id = "opencode.find"

type Found = Awaited<ReturnType<Plugin.Context["client"]["experimental"]["find"]["search"]>>
type ProtocolCandidate = Found["candidates"][number]
type FindCandidate = ProtocolCandidate & { readonly standing?: FindCompare.Standing; readonly fromWeb?: boolean }
type DeepStatus = "idle" | "running" | "done" | "error"
type FindOption = FindCandidate | "deep" | "open-session"

const KIND_ORDER = ["skill", "mcp", "plugin", "agent", "command", "theme", "library"] as const
const VALID_KINDS = new Set<string>(KIND_ORDER)
const GITHUB_SKILL_BLOB = /^https:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)\/blob\/([^/\s]+)\/(?:(.+)\/)?SKILL\.md$/i
const GITHUB_REPO_OR_TREE = /^https:\/\/github\.com\/[^/\s]+\/[^/\s#?]+?(?:\.git)?(?:\/tree\/[^/\s]+\/[^\s#?]+)?\/?$/

/** One result row: what it is, where it came from, and its stars and archived state when the source gave them. */
export const describe = (item: FindCandidate) =>
  [
    item.standing === "installed" ? "installed" : undefined,
    item.fromWeb ? "web" : undefined,
    item.source,
    item.stars === undefined ? undefined : `★${item.stars}`,
    item.archived ? "archived" : undefined,
    item.description.slice(0, 80),
  ]
    .filter((part) => part !== undefined && part !== "")
    .join(" · ")

/** How well an item matches the query: each word in its name counts twice, in its description once. */
export const relevance = (item: Pick<FindCandidate, "name" | "description">, query: string) => {
  const name = item.name.toLowerCase()
  const description = item.description.toLowerCase()
  return query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .reduce((sum, word) => sum + (name.includes(word) ? 2 : description.includes(word) ? 1 : 0), 0)
}

/**
 * The list order (`F5`): grouped by kind, and inside a kind what can be acted on first: not archived, not already installed,
 * then what matches the query best (sources answer by stars, so a popular unrelated item would lead), then the most starred.
 * Ties keep the order the sources answered in.
 */
export const order = <T extends Pick<FindCandidate, "kind" | "archived" | "standing" | "stars" | "name" | "description">>(
  items: ReadonlyArray<T>,
  query = "",
) =>
  items.toSorted(
    (a, b) =>
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      Number(a.archived) - Number(b.archived) ||
      Number(a.standing === "installed") - Number(b.standing === "installed") ||
      relevance(b, query) - relevance(a, query) ||
      (b.stars ?? 0) - (a.stars ?? 0),
  )

/** Sources that did not answer, for the footer note. */
export const unreached = (found: Found) =>
  found.outcomes
    .filter((outcome) => !outcome.ok)
    .map((outcome) => `${outcome.source}${outcome.rateLimited ? " (rate limited)" : ""}`)

function normalizeCandidateUrl(raw: string) {
  const unwrapped = raw
    .trim()
    .replace(/^\[[^\]]*\]\(([^)]+)\)$/, "$1")
    .replace(/^[`<]+|[`>.,;)]+$/g, "")
  if (!URL.canParse(unwrapped)) return undefined
  const parsed = new URL(unwrapped)
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined
  const stripped = unwrapped.replace(/\/+$/, "")
  const blob = GITHUB_SKILL_BLOB.exec(stripped)
  if (blob) {
    const [, owner, repo, ref, folder] = blob
    return folder ? `https://github.com/${owner}/${repo}/tree/${ref}/${folder}` : `https://github.com/${owner}/${repo}`
  }
  return stripped
}

function inferSource(url: string): ProtocolCandidate["source"] {
  const host = new URL(url).hostname.toLowerCase()
  if (host === "github.com" || host.endsWith(".github.com")) return "github"
  if (host === "npmjs.com" || host === "www.npmjs.com") return "npm"
  if (host === "skills.sh" || host.endsWith(".skills.sh")) return "skills-sh"
  if (host === "smithery.ai" || host.endsWith(".smithery.ai")) return "smithery"
  return "awesome-list"
}

/** Parses `name | kind | URL | reason` lines from the `finder` web-search agent into verifiable candidates. */
export function parseDeepCandidates(text: string): FindCandidate[] {
  const seen = new Set<string>()
  return text.split("\n").flatMap((line): FindCandidate[] => {
    const cleaned = line.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, "")
    if (!cleaned.includes("|")) return []
    const parts = cleaned.split("|").map((part) => part.trim())
    if (parts.length < 4) return []
    const name = parts[0]!.replace(/^[*_`]+|[*_`]+$/g, "").trim()
    const rawKind = parts[1]!.toLowerCase().replace(/[^a-z]/g, "")
    const sourceUrl = normalizeCandidateUrl(parts[2]!)
    const description = parts.slice(3).join(" | ").trim()
    if (!name || !VALID_KINDS.has(rawKind) || !sourceUrl) return []
    const key = sourceUrl.toLowerCase()
    if (seen.has(key)) return []
    seen.add(key)
    return [
      {
        kind: rawKind as ProtocolCandidate["kind"],
        name,
        description,
        source: inferSource(sourceUrl),
        sourceUrl,
        archived: false,
        installSpec: sourceUrl,
        fromWeb: true,
      },
    ]
  })
}

function extractAssistantText(messages: ReadonlyArray<SessionMessageInfo>) {
  return messages
    .flatMap((message) => (message.type === "assistant" ? message.content : []))
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
}

function toPrepareCandidate(item: FindCandidate): Candidate {
  const { standing: _standing, fromWeb: _fromWeb, ...candidate } = item
  return candidate
}

export function shouldAutoWebSearch(query: string, candidates: ReadonlyArray<Pick<FindCandidate, "kind">>) {
  if (candidates.length === 0) return true
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (words.length < 4) return false
  return /\bskills?\b/i.test(query) && !candidates.some((item) => item.kind === "skill")
}

function canPrepare(item: FindCandidate) {
  if (item.kind === "skill") return GITHUB_REPO_OR_TREE.test(item.sourceUrl)
  if (item.kind === "mcp") return item.mcp !== undefined
  if (item.kind === "plugin") return item.source === "npm" && item.version !== undefined && !item.fromWeb
  return false
}

export function FindDialog(props: { context: Plugin.Context; query: string }) {
  const dialog = useDialog()
  const toast = useToast()
  const [deepStatus, setDeepStatus] = createSignal<DeepStatus>("idle")
  const [deepSessionID, setDeepSessionID] = createSignal<string>()
  const [deepCandidates, setDeepCandidates] = createSignal<FindCandidate[]>([])
  const [deepError, setDeepError] = createSignal<string>()
  let autoTriggered = false
  let disposed = false
  let stopListening: (() => void) | undefined

  const clearListeners = () => {
    stopListening?.()
    stopListening = undefined
  }
  onCleanup(() => {
    disposed = true
    clearListeners()
  })

  // What is installed here, to mark results the person already has (`F3`); a failed read only means nothing is marked.
  const [found] = createResource(
    () => props.query,
    async (query) => {
      const [result, skills, servers] = await Promise.all([
        props.context.client.experimental.find.search({ query }),
        props.context.client.skill.list().catch(() => undefined),
        props.context.client.mcp.list({ location: props.context.location ?? props.context.data.location.default() }).catch(() => undefined),
      ])
      const installed = {
        skills: skills?.data.map((skill) => skill.name) ?? [],
        mcp: servers?.data.map((server) => server.name) ?? [],
      }
      return {
        ...result,
        installed,
        candidates: result.candidates.map((item) => ({
          ...item,
          standing: FindCompare.standing(item as never, installed),
        })),
      }
    },
  )

  const runDeepSearch = async () => {
    if (deepStatus() === "running") return
    clearListeners()
    setDeepStatus("running")
    setDeepError(undefined)
    const session = await props.context.client.session
      .create({
        agent: FindDeep.AGENT,
        title: `Find: ${props.query.slice(0, 60)}`,
        location: { directory: props.context.data.location.default()?.directory ?? process.cwd() },
      })
      .catch((error: unknown) => {
        setDeepStatus("error")
        setDeepError(error instanceof Error ? error.message : String(error))
        toast.error(error)
        return undefined
      })
    if (!session || disposed) return
    setDeepSessionID(session.id)

    const finish = async () => {
      clearListeners()
      const response = await props.context.client.message
        .list({ sessionID: session.id })
        .catch((error: unknown) => {
          if (disposed) return undefined
          setDeepStatus("error")
          setDeepError(error instanceof Error ? error.message : String(error))
          return undefined
        })
      if (!response || disposed) return
      const installed = found()?.installed ?? { skills: [], mcp: [] }
      const parsed = parseDeepCandidates(extractAssistantText(response.data)).map((item) => ({
        ...item,
        standing: FindCompare.standing(item as never, installed),
      }))
      setDeepCandidates(parsed)
      setDeepStatus("done")
    }

    const offSucceeded = props.context.data.on("session.execution.succeeded", (event) => {
      if (event.data.sessionID === session.id) void finish()
    })
    const offFailed = props.context.data.on("session.execution.failed", (event) => {
      if (event.data.sessionID !== session.id) return
      clearListeners()
      setDeepStatus("error")
      setDeepError("Web search failed")
    })
    const offInterrupted = props.context.data.on("session.execution.interrupted", (event) => {
      if (event.data.sessionID !== session.id) return
      clearListeners()
      setDeepStatus("error")
      setDeepError("Web search interrupted")
    })
    stopListening = () => {
      offSucceeded()
      offFailed()
      offInterrupted()
    }

    await props.context.client.session
      .prompt({ sessionID: session.id, text: FindDeep.prompt(props.query) })
      .catch((error: unknown) => {
        clearListeners()
        setDeepStatus("error")
        setDeepError(error instanceof Error ? error.message : String(error))
        toast.error(error)
      })
  }

  // Automatically fall back to web search when static registries miss what the user asked for.
  createEffect(() => {
    if (autoTriggered || found.state !== "ready") return
    if (!shouldAutoWebSearch(props.query, found()?.candidates ?? [])) return
    autoTriggered = true
    void runDeepSearch()
  })

  const mergedCandidates = () => {
    const registry = found()?.candidates ?? []
    const seen = new Set(registry.map((item) => item.sourceUrl.replace(/\/+$/, "").toLowerCase()))
    const web = deepCandidates().filter((item) => !seen.has(item.sourceUrl.replace(/\/+$/, "").toLowerCase()))
    return order([...registry, ...web], props.query)
  }

  const options = (): DialogSelectOption<FindOption>[] => [
    ...mergedCandidates().map((item) => ({
      title: item.name,
      category: item.kind,
      value: item as FindOption,
      description: describe(item),
    })),
    ...(deepSessionID()
      ? [
          {
            title: "Open web search report",
            category: "More",
            value: "open-session" as const,
            description: `Inspect full web results in session ${deepSessionID()}`,
          },
        ]
      : []),
    // Last, so it is never the row the dialog opens on (`F4`).
    ...(deepStatus() === "idle" || deepStatus() === "error"
      ? [
          {
            title: "Search the web too",
            category: "More",
            value: "deep" as const,
            description: "Search the web and bring back verifiable skills, MCP servers and plugins",
          },
        ]
      : []),
  ]

  const title = () => {
    if (found.error) return "Search failed"
    const notes = [
      ...(found() && unreached(found()!).length ? [`not reached: ${unreached(found()!).join(", ")}`] : []),
      ...(deepError() ? [deepError()!] : []),
    ]
    return `Found for "${props.query}"${notes.length ? ` (${notes.join("; ")})` : ""}`
  }

  const cancel = () => {
    const sessionID = deepSessionID()
    if (deepStatus() === "running" && sessionID) {
      toast.show({
        variant: "info",
        message: `Web search continues in session ${sessionID}.`,
      })
    }
    dialog.clear()
  }

  return (
    <Show
      when={(found.state === "ready" || found.state === "errored") && deepStatus() !== "running"}
      fallback={
        <DialogPrompt
          title={
            deepStatus() === "running"
              ? `Searching the web for "${props.query}"...`
              : `Searching for "${props.query}"...`
          }
          placeholder=""
          onConfirm={() => {}}
          onCancel={cancel}
        />
      }
    >
      <DialogSelect<FindOption>
        title={title()}
        placeholder="Filter results..."
        options={options()}
        // Selecting opens the card (`F6`): the item is quarantined and scanned, and nothing is placed until it is confirmed there.
        onSelect={(option) => {
          const chosen = option.value
          if (chosen === "deep") return void runDeepSearch()
          if (chosen === "open-session") {
            const sessionID = deepSessionID()
            if (sessionID) props.context.ui.router.navigate({ type: "session", sessionID })
            dialog.clear()
            return
          }
          if (canPrepare(chosen))
            return dialog.replace(() => <FindCardDialog context={props.context} candidate={toPrepareCandidate(chosen)} />)
          dialog.replace(() => <FindPageDialog context={props.context} candidate={toPrepareCandidate(chosen)} reason={chosen.kind === "library" ? "A library belongs in a project: ask for it in the prompt and it is added there" : "This one is not installed from here; its page says how"} />)
        }}
        onCancel={cancel}
      />
    </Show>
  )
}

function Commands(props: { context: Plugin.Context }) {
  const open = (query: string) =>
    props.context.ui.dialog.show(() => <FindDialog context={props.context} query={query} />)
  const runFind = (input?: string) => {
    const query = (input ?? "").trim()
    if (query.length >= 2) return open(query)
    props.context.ui.dialog.show(() => (
      <DialogPrompt
        title="Find skills, MCP servers and plugins"
        placeholder="What do you need?"
        onConfirm={(value) => (value.trim().length >= 2 ? open(value.trim()) : undefined)}
        onCancel={() => props.context.ui.dialog.clear()}
      />
    ))
  }
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "find.search",
        title: "Find skills, MCP servers and plugins",
        group: "System",
        slash: { name: "find", arguments: true },
        palette: true,
        run: runFind,
      },
      {
        id: "find.search.home",
        title: "Search registries and web for skills, MCP servers and plugins",
        group: "System",
        enabled: () => props.context.ui.router.current().type !== "session",
        slash: { name: "search", arguments: true },
        run: runFind,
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
