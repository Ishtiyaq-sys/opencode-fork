import { createRoot, createSignal } from "solid-js"

/**
 * `§12.3`: focus mode hides the session list and the inspector so the conversation gets the whole width; nothing else
 * changes (every command and panel still works). It is kept per session, saved with the session's view state, and read by
 * both the app frame (session tabs) and the session frame (inspector).
 */
const state = createRoot(() => {
  const [sessions, setSessions] = createSignal<ReadonlySet<string>>(new Set())
  return { sessions, setSessions }
})

export const isFocused = (sessionID: string | undefined) => (sessionID ? state.sessions().has(sessionID) : false)

export const setFocused = (sessionID: string, focused: boolean) =>
  state.setSessions((current) => {
    if (current.has(sessionID) === focused) return current
    const next = new Set(current)
    if (focused) next.add(sessionID)
    if (!focused) next.delete(sessionID)
    return next
  })

export const toggleFocused = (sessionID: string) => setFocused(sessionID, !isFocused(sessionID))
