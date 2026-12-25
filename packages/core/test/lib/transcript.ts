import { Agent } from "@opencode/core/agent"
import type { Database } from "@opencode/core/database/database"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { SessionMessage } from "@opencode/core/session/message"
import type { SessionSchema } from "@opencode/core/session/schema"
import { SessionMessageTable } from "@opencode/core/session/sql"
import { DateTime, Effect, Schema } from "effect"

export interface Call {
  readonly tool: string
  readonly input?: Readonly<Record<string, unknown>>
  readonly metadata?: Readonly<Record<string, Schema.Json>>
}

const encode = Schema.encodeSync(SessionMessage.Info)
const time = { created: DateTime.makeUnsafe(0), completed: DateTime.makeUnsafe(1) }
let next = 10_000

const insert = (db: Database.Service["Service"]["db"], sessionID: SessionSchema.ID, message: SessionMessage.Info) => {
  const { id, type, ...data } = encode(message)
  return db
    .insert(SessionMessageTable)
    .values({ id: message.id, session_id: sessionID, type, seq: next++, time_created: 0, data: data as never })
    .run()
    .pipe(Effect.orDie)
}

export const step = (db: Database.Service["Service"]["db"], sessionID: SessionSchema.ID, text: string, calls: ReadonlyArray<Call> = []) =>
  insert(
    db,
    sessionID,
    SessionMessage.Assistant.make({
      id: SessionMessage.ID.create(),
      type: "assistant",
      agent: Agent.ID.make("build"),
      model: { id: Model.ID.make("model"), providerID: Provider.ID.make("provider") },
      content: [
        ...calls.map((call, index) =>
          SessionMessage.AssistantTool.make({
            type: "tool",
            id: `call_${next}_${index}` as never,
            name: call.tool,
            state: { status: "completed", input: call.input ?? {}, content: [{ type: "text", text: "ok" }], ...(call.metadata ? { metadata: call.metadata } : {}) },
            time,
          }),
        ),
        SessionMessage.AssistantText.make({ type: "text", text }),
      ],
      time,
    }),
  )

export const note = (db: Database.Service["Service"]["db"], sessionID: SessionSchema.ID, metadata: Readonly<Record<string, Schema.Json>>) =>
  insert(db, sessionID, SessionMessage.Synthetic.make({ id: SessionMessage.ID.create(), type: "synthetic", text: "note", metadata, time: { created: time.created } }))

export const check = (command: string, exit: number): Call => ({ tool: "shell", input: { command }, metadata: { exit } })
export const asked = (sessionID: string, name: string): Call => ({ tool: "agent_message", metadata: { status: "delivered", sessionID, name, question: true } })
