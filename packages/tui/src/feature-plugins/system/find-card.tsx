import { Plugin } from "@opencode/plugin/tui"
import { openUrl } from "@opencode/util/open"
import { createResource, onMount, Show } from "solid-js"
import { Answer } from "../prompt/btw"
import { useDialog } from "../../ui/dialog"
import { DialogPrompt } from "../../ui/dialog-prompt"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useToast } from "../../ui/toast"

type Client = Plugin.Context["client"]["experimental"]["find"]
export type Candidate = Parameters<Client["prepare"]>[0]["candidate"]
export type Card = Awaited<ReturnType<Client["prepare"]>>

/** What `/skill <address>` names: a GitHub repository or folder, or a full path on this machine. */
export const skillCandidate = (address: string): Candidate | undefined => {
  const target = address.trim().replace(/\/+$/, "")
  const local = target.startsWith("/")
  if (!local && !target.startsWith("https://github.com/")) return undefined
  const name = target.split("/").at(-1)?.replace(/\.git$/, "")
  if (!name) return undefined
  return { kind: "skill", name, description: "", source: local ? "local" : "github", sourceUrl: target, archived: false, installSpec: "" }
}

const ASK = { title: "Ask a question about it", category: "Action", value: "ask" as const, description: "Answered from its own text; nothing is installed" }

/** Asks what the person wants to know, shows the answer, and returns to where they were. */
const useAsk = (props: { readonly context: Plugin.Context; readonly candidate: Candidate; readonly back: () => void }) => {
  const dialog = useDialog()
  const toast = useToast()
  return () =>
    dialog.replace(() => (
      <DialogPrompt
        title={`Ask about ${props.candidate.name}`}
        placeholder="What does it do? What does it need? Is it right for...?"
        onCancel={props.back}
        onConfirm={(value) => {
          const question = value.trim()
          if (!question) return
          let closed = false
          dialog.replace(
            () => <DialogSelect<"cancel"> title="Reading it to answer..." options={[]} onCancel={props.back} />,
            () => (closed = true),
          )
          // The server answers with the models it has loaded, so right after a start the question is asked again.
          const send = (tries: number): ReturnType<Client["ask"]> =>
            props.context.client.experimental.find.ask({ candidate: props.candidate, question }).catch((error: unknown) => {
              if (closed || tries === 0 || !String(error instanceof Error ? error.message : error).includes("no supported model")) throw error
              return new Promise<void>((resolve) => setTimeout(resolve, 1_500)).then(() => send(tries - 1))
            })
          void send(4).then(
            (result) => {
              if (closed) return
              dialog.replace(() => <Answer title={props.candidate.name} question={question} answer={result.answer.trim()} />, () => queueMicrotask(props.back))
              dialog.setSize("large")
            },
            (error: unknown) => {
              if (closed) return
              toast.error(error)
              props.back()
            },
          )
        }}
      />
    ))
}

/** The rows of a card: what will be placed, then each finding. A blocked card offers no way to place it. */
export const cardRows = (card: Card): DialogSelectOption<"place" | "ask" | "open" | "info" | "cancel">[] => {
  const cancel = { title: "Cancel", category: "Action", value: "cancel" as const, description: "Nothing is placed" }
  const place = {
    title: "Download it and set it up",
    category: "Action",
    value: "place" as const,
    description: `${card.kind} ${card.name}`,
  }
  // A folder on this machine has no page to open.
  const open = URL.canParse(card.sourceUrl)
    ? [{ title: "Open its page", category: "Action", value: "open" as const, description: card.sourceUrl }]
    : []
  return [
    // The first row is the one selected when the dialog opens: a card with any finding never opens on "place" (`F11`).
    ...(card.blocked ? [cancel] : card.findings.length > 0 ? [cancel, place] : [place, cancel]),
    ASK,
    ...open,
    {
      title:
        card.plan.type === "skill"
          ? `${card.plan.files.length} file${card.plan.files.length === 1 ? "" : "s"}${card.plan.version ? `, version ${card.plan.version}` : ""}, ${card.plan.commit === "local" ? `from ${card.sourceUrl}` : `at commit ${card.plan.commit.slice(0, 12)}`}`
          : card.plan.type === "plugin"
            ? `npm package ${card.plan.spec}`
            : `config: ${JSON.stringify(card.plan.config)}`,
      category: "What",
      value: "info",
      description: `about ${card.tokens} tokens per session${card.plan.type === "mcp" && card.plan.environment.length ? `; reads ${card.plan.environment.join(", ")}` : ""}`,
    },
    ...card.findings.map((finding) => ({
      title: `${finding.severity === "block" ? "Blocked" : "Warning"}: ${finding.kind}`,
      category: "Findings",
      value: "info" as const,
      // In full, on lines of its own: a warning cut short is not a warning.
      details: finding.detail.match(/.{1,72}(?:\s|$)|\S{72}/g)?.map((line) => line.trim()) ?? [],
    })),
    ...card.notes.map((note) => ({ title: note, category: "Notes", value: "info" as const })),
  ]
}

/** Which variables a card's MCP server reads and a person has to supply; every other kind needs none. */
export const wanted = (card: Card) => (card.plan.type === "mcp" && card.plan.config.type === "local" ? card.plan.environment : [])

/** A result with nothing to install here: its page is one click away. */
export function FindPageDialog(props: { context: Plugin.Context; candidate: Candidate; reason: string }) {
  const dialog = useDialog()
  const toast = useToast()
  const ask = useAsk({ ...props, back: () => dialog.replace(() => <FindPageDialog {...props} />) })
  return (
    <DialogSelect<"ask" | "open" | "info" | "cancel">
      title={`${props.candidate.name} (${props.candidate.kind})`}
      options={[
        { title: "Open its page", category: "Action", value: "open", description: props.candidate.sourceUrl },
        ASK,
        { title: "Cancel", category: "Action", value: "cancel" },
        { title: props.reason, category: "What", value: "info", description: props.candidate.description },
      ]}
      onSelect={(option) => {
        if (option.value === "info") return
        if (option.value === "ask") return ask()
        if (option.value === "open") void openUrl(props.candidate.sourceUrl).catch((error: unknown) => toast.error(error))
        dialog.clear()
      }}
      onCancel={() => dialog.clear()}
    />
  )
}

export function FindCardDialog(props: { context: Plugin.Context; candidate: Candidate }) {
  const dialog = useDialog()
  const toast = useToast()
  const [card] = createResource(() => props.context.client.experimental.find.prepare({ candidate: props.candidate }))
  const question = useAsk({ ...props, back: () => dialog.replace(() => <FindCardDialog {...props} />) })
  let placing = false
  onMount(() => dialog.setSize("large"))
  const install = (current: Card, secrets: Record<string, string>) => {
    placing = true
    toast.show({ variant: "info", message: `Installing ${current.name}...` })
    return props.context.client.experimental.find
      .install({ id: current.id, ...(Object.keys(secrets).length > 0 ? { secrets } : {}) })
      .then((placed) => {
        toast.show({ variant: "success", message: `Installed ${placed.kind} ${placed.name}. It is ready to use.` })
        dialog.clear()
      })
      .catch((error: unknown) => {
        placing = false
        toast.error(error)
      })
  }
  // An MCP server that reads keys does not work without them, so each is asked for before it is placed. Left empty, it is
  // skipped: some are optional. A key goes to its own owner-only file, never into the config or to the model.
  const ask = (current: Card, left: ReadonlyArray<string>, secrets: Record<string, string>): unknown => {
    const variable = left[0]
    if (variable === undefined) return install(current, secrets)
    dialog.replace(() => (
      <DialogPrompt
        title={`${current.name} reads ${variable}`}
        placeholder="Paste the value, or leave empty to skip"
        onConfirm={(value) => ask(current, left.slice(1), value.trim() ? { ...secrets, [variable]: value.trim() } : secrets)}
        onCancel={() => dialog.clear()}
      />
    ))
  }
  return (
    <Show
      when={card.state === "ready" || card.state === "errored"}
      fallback={
        <DialogSelect<"cancel"> title="Reading it into quarantine..." options={[]} onCancel={() => dialog.clear()} />
      }
    >
      <DialogSelect
        title={card.error ? "Cannot install this" : `Review ${props.candidate.name}`}
        options={
          card.error
            ? [{ title: String(card.error.message ?? card.error), value: "cancel" as const }]
            : cardRows(card()!)
        }
        // Placing is one explicit choice on a card the person has read; nothing else on this dialog writes anything.
        onSelect={(option) => {
          if (option.value === "cancel") return dialog.clear()
          if (option.value === "ask") return question()
          if (option.value === "open") return void openUrl(props.candidate.sourceUrl).catch((error: unknown) => toast.error(error))
          if (option.value !== "place" || placing) return
          void ask(card()!, wanted(card()!), {})
        }}
        onCancel={() => dialog.clear()}
      />
    </Show>
  )
}
