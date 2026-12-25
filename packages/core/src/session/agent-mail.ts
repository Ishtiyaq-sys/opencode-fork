export * as AgentMail from "./agent-mail.js"

import { Predicate } from "effect"
import type { SessionMessage } from "./message.js"

export const TOOL = "agent_message"
export const SOURCE = "agent"
export const HISTORY = 200

/** shortcut: helpers that ended a turn on an open question, known until a restart; store it when it must outlast one. */
export const paused = new Map<string, { readonly parent: string; readonly asked: string }>()

type Message = SessionMessage.Info
type Peer = { readonly sessionID: string; readonly name: string }

const incoming = (message: Message) =>
  message.type === "synthetic" && message.metadata?.source === SOURCE && typeof message.metadata.sessionID === "string"
    ? { sessionID: message.metadata.sessionID, question: message.metadata.question === true, answer: message.metadata.answer === true }
    : undefined

const outgoing = (message: Message) =>
  message.type !== "assistant"
    ? []
    : message.content.flatMap((part) => {
        if (part.type !== "tool" || part.name !== TOOL || part.state.status !== "completed") return []
        const metadata = "metadata" in part.state ? part.state.metadata : undefined
        if (!Predicate.isObject(metadata)) return []
        const sent = metadata as Readonly<Record<string, unknown>>
        if (sent.status !== "delivered" || typeof sent.sessionID !== "string") return []
        return [{ sessionID: sent.sessionID, name: typeof sent.name === "string" ? sent.name : sent.sessionID, question: sent.question === true }]
      })

/** The agent this session asked something in its latest turn and has no answer from yet. */
export const waiting = (messages: ReadonlyArray<Message>): Peer | undefined => {
  const open = new Map<string, Peer>()
  for (const message of messages.slice(messages.findLastIndex((item) => item.type === "user") + 1)) {
    for (const sent of outgoing(message)) if (sent.question) open.set(sent.sessionID, sent)
    const got = incoming(message)
    if (got?.answer) open.delete(got.sessionID)
  }
  return [...open.values()].at(-1)
}

/** The teammate whose question is the only thing this finished session was woken for. */
export const woken = (messages: ReadonlyArray<Message>): string | undefined => {
  const last = messages.findLast((message) => message.type === "user" || message.type === "synthetic")
  return last?.type === "synthetic" && last.metadata?.woken === true ? incoming(last)?.sessionID : undefined
}

/** The agents whose question reached this session and that it has not written back to. */
export const owed = (messages: ReadonlyArray<Message>): ReadonlyArray<string> => {
  const open = new Set<string>()
  for (const message of messages) {
    for (const sent of outgoing(message)) open.delete(sent.sessionID)
    const got = incoming(message)
    if (got?.question) open.add(got.sessionID)
  }
  return [...open]
}
