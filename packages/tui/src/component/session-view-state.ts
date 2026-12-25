import { createEffect, on, onCleanup } from "solid-js"

/** The presentational state a session restores (`§10`); never execution state. */
export type ViewState = {
  readonly selectedTab?: string
  readonly panel?: { readonly plugin: string; readonly name: string; readonly presentation?: "panel" | "fullscreen" }
  readonly sidebar?: boolean
  readonly scroll?: number
  readonly inspector?: string
  readonly contextFile?: string
  readonly search?: string
  readonly selected?: { readonly kind: string; readonly id: string }
  readonly layout?: string
  readonly focus?: "session" | "right"
  readonly expanded?: readonly string[]
}

type Record = { readonly sessionID: string; readonly state: ViewState; readonly revision: number }

export type ViewStateApi = {
  readonly viewState: (input: { sessionID: string }) => Promise<Record>
  readonly saveViewState: (input: { sessionID: string; state: ViewState; revision: number }) => Promise<{ readonly saved: boolean; readonly record: Record }>
}

const same = (a: ViewState, b: ViewState) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Loads a session's saved view state when the session is opened and saves changes (debounced) with optimistic
 * revisions. When another terminal saved first, the write is refused and this terminal adopts that newer state rather
 * than overwriting it. Nothing is saved until the load has settled, so opening a session never clobbers its state.
 */
export function createSessionViewState(input: {
  readonly sessionID: () => string
  readonly api: () => ViewStateApi
  readonly current: () => ViewState
  /** `adopted` is true when the state is another terminal's newer choice, replacing what this terminal shows. */
  readonly restore: (state: ViewState, sessionID: string, adopted: boolean) => void
  readonly debounceMs?: number
  /** Another terminal's saves, as `runtime.view.changed` events; each returns its unsubscribe. */
  readonly changes?: (handler: (change: { readonly sessionID: string; readonly revision: number }) => void) => () => void
}) {
  let loaded: string | undefined
  let revision = 0
  let last: ViewState = {}
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: { readonly sessionID: string; readonly state: ViewState } | undefined
  let generation = 0
  const clear = () => {
    if (timer) clearTimeout(timer)
    timer = undefined
  }
  /** A change still waiting on its debounce is saved now, to its own session, rather than lost. */
  const flush = () => {
    clear()
    const waiting = pending
    pending = undefined
    if (waiting) void input.api().saveViewState({ sessionID: waiting.sessionID, state: waiting.state, revision }).catch(() => {})
  }
  onCleanup(() => {
    flush()
    generation++
  })

  createEffect(
    on(input.sessionID, (sessionID) => {
      flush()
      loaded = undefined
      const attempt = ++generation
      void input
        .api()
        .viewState({ sessionID })
        .then((record) => {
          if (attempt !== generation) return
          revision = record.revision
          last = record.state
          input.restore(record.state, sessionID, false)
          loaded = sessionID
        })
        .catch(() => {
          // An older server without view state, or a session that vanished: keep the defaults and save nothing.
        })
    }),
  )

  // Another terminal saved a newer state for the open session: adopt it, unless this terminal has a change of its own
  // waiting (that save will then be refused and adopt the newer state the same way).
  if (input.changes)
    onCleanup(
      input.changes((change) => {
        if (change.sessionID !== loaded || change.revision <= revision || pending) return
        const attempt = generation
        void input
          .api()
          .viewState({ sessionID: change.sessionID })
          .then((record) => {
            if (attempt !== generation || loaded !== change.sessionID || pending || record.revision <= revision) return
            revision = record.revision
            last = record.state
            input.restore(record.state, change.sessionID, true)
          })
          .catch(() => {})
      }),
    )

  const save = (sessionID: string, state: ViewState) => {
    pending = undefined
    const attempt = generation
    void input
      .api()
      .saveViewState({ sessionID, state, revision })
      .then((result) => {
        if (attempt !== generation || loaded !== sessionID) return
        revision = result.record.revision
        last = result.record.state
        if (!result.saved) input.restore(result.record.state, sessionID, true)
      })
      .catch(() => {})
  }

  createEffect(
    on(input.current, (state) => {
      const sessionID = input.sessionID()
      if (loaded !== sessionID || same(state, last)) return
      clear()
      pending = { sessionID, state }
      timer = setTimeout(() => {
        timer = undefined
        save(sessionID, state)
      }, input.debounceMs ?? 400)
    }),
  )
}
