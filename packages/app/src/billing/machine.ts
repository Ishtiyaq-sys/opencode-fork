export type EditorState = { status: "editing" } | { status: "invalid" } | { status: "saved" }

export type EditorEvent = { type: "edited" } | { type: "submitted"; valid: boolean }

export function transition(state: EditorState, event: EditorEvent): EditorState {
  const status = event.type === "edited" ? "editing" : event.valid ? "saved" : "invalid"

  return state.status === status ? state : { status }
}
