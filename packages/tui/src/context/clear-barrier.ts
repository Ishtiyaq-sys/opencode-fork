import type { OpenCodeEvent } from "@opencode/client"

export type ClearBarrier = {
  generation(): number
  clear(sessionIDs: Iterable<string>): number
  adopt(sessionID: string): void
  isCleared(sessionID: string): boolean
  shouldDrop(event: OpenCodeEvent): boolean
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  return typeof value === "string" && value.length > 0 ? value : undefined
}

export function eventSessionScope(event: OpenCodeEvent): {
  sessionID?: string
  parentSessionID?: string
} {
  if (!("data" in event) || !event.data || typeof event.data !== "object") return {}
  const data = event.data as Record<string, unknown>
  const directSession = readString(data, "sessionID")
  const directParent = readString(data, "parentSessionID") ?? readString(data, "parentID")
  if (directSession || directParent) return { sessionID: directSession, parentSessionID: directParent }

  if (data.info && typeof data.info === "object") {
    const info = data.info as Record<string, unknown>
    return {
      sessionID: readString(info, "sessionID"),
      parentSessionID: readString(info, "parentSessionID") ?? readString(info, "parentID"),
    }
  }

  if (data.identity && typeof data.identity === "object") {
    const identity = data.identity as Record<string, unknown>
    return {
      sessionID: readString(identity, "sessionID"),
      parentSessionID: readString(identity, "parentSessionID"),
    }
  }

  return {}
}

/**
 * Tracks cleared conversations by both session identity and a monotonic generation token.
 * Events belonging to a cleared session (or any child spawned under it) are rejected until
 * that session is explicitly adopted again in a newer generation.
 */
export function createClearBarrier(): ClearBarrier {
  let currentGeneration = 0
  const cleared = new Map<string, number>()

  return {
    generation() {
      return currentGeneration
    },
    clear(sessionIDs: Iterable<string>) {
      currentGeneration += 1
      for (const id of sessionIDs) {
        if (id) cleared.set(id, currentGeneration)
      }
      return currentGeneration
    },
    adopt(sessionID: string) {
      if (!sessionID) return
      const generation = cleared.get(sessionID)
      if (generation === undefined) return
      for (const [id, clearedGeneration] of cleared) {
        if (clearedGeneration === generation) cleared.delete(id)
      }
    },
    isCleared(sessionID: string) {
      return cleared.has(sessionID)
    },
    shouldDrop(event: OpenCodeEvent) {
      if (event.type === "server.connected" || event.type === "session.deleted") return false
      const scope = eventSessionScope(event)
      if (scope.parentSessionID && cleared.has(scope.parentSessionID)) {
        if (scope.sessionID) cleared.set(scope.sessionID, cleared.get(scope.parentSessionID)!)
        return true
      }
      if (scope.sessionID && cleared.has(scope.sessionID)) return true
      return false
    },
  }
}
