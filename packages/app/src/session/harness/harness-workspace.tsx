import { Badge } from "@opencode/ui/badge"
import { useQuery } from "@tanstack/solid-query"
import { For, Match, Show, Switch } from "solid-js"
import type { ServerSDK } from "@/runtime/server/client"
import { loadWorkspace, type HarnessWorkspace, type WorkspaceTone, type WorkspaceView } from "./workspaces"

const BADGE = { good: "subtle", warn: "accent", bad: "danger", plain: "subtle" } as const satisfies Record<
  WorkspaceTone,
  string
>

export function HarnessWorkspaceView(props: { workspace: HarnessWorkspace; view?: WorkspaceView; failed?: boolean }) {
  return (
    <section
      aria-label={props.workspace.title}
      data-component="harness-workspace"
      class="flex min-h-0 flex-col gap-3 overflow-y-auto p-3 text-12-regular text-v2-text-text-base"
    >
      <p class="text-v2-text-text-muted">{props.workspace.description}</p>
      <Switch fallback={<p role="status">Loading…</p>}>
        <Match when={props.failed}>
          <p role="alert">Could not read this from the server. It may be an older version.</p>
        </Match>
        <Match when={props.view?.rows.length === 0}>
          <p role="status">{props.workspace.empty}</p>
        </Match>
        <Match when={props.view}>
          {(view) => (
            <>
              <Show when={view().graph}>
                {(graph) => (
                  // An image, not inline markup: node names in the drawing cannot run as script.
                  <img
                    alt="Graph of the run's agents. The list below has the same agents."
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(graph())}`}
                    class="max-w-full rounded-md border border-v2-border-border-muted"
                  />
                )}
              </Show>
              <ul class="flex flex-col gap-2">
                <For each={view().rows}>
                  {(row) => (
                    <li class="flex flex-col gap-1 rounded-md border border-v2-border-border-muted p-2">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-12-medium min-w-0 break-words">{row.title}</span>
                        <Badge variant={BADGE[row.tone]}>{row.status}</Badge>
                      </div>
                      <For each={row.details}>
                        {(detail) => <span class="text-11-regular break-words text-v2-text-text-muted">{detail}</span>}
                      </For>
                    </li>
                  )}
                </For>
              </ul>
            </>
          )}
        </Match>
      </Switch>
    </section>
  )
}

export function ConnectedHarnessWorkspace(props: {
  workspace: HarnessWorkspace
  sessionID: string
  directory?: string
  server: Pick<ServerSDK, "api" | "scope">
}) {
  const query = useQuery(() => ({
    queryKey: [props.server.scope, null, "harness-workspace", props.workspace.id, props.sessionID] as const,
    queryFn: () => loadWorkspace(props.server.api, props.workspace.id, props.sessionID, props.directory),
    refetchOnMount: "always",
    refetchInterval: 5_000,
    retry: false,
  }))

  return (
    <HarnessWorkspaceView
      workspace={props.workspace}
      view={query.isSuccess ? query.data : undefined}
      failed={query.isError}
    />
  )
}
