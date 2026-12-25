import { HarnessWorkspaceView } from "./harness-workspace"
import { asksView, HARNESS_WORKSPACES, healthView, type HarnessWorkspace } from "./workspaces"

const workspace = (id: HarnessWorkspace["id"]) => HARNESS_WORKSPACES.find((item) => item.id === id)!

export default { title: "Session/HarnessWorkspace", id: "session-harness-workspace" }

export const Doctor = {
  render: () => (
    <HarnessWorkspaceView
      workspace={workspace("doctor")}
      view={healthView({
        at: 1,
        items: [
          { area: "database", status: "ok", summary: "Integrity check passed", details: [] },
          { area: "backups", status: "problem", summary: "No verified backup in 8 days", details: ["Last: 14 December"] },
        ],
      })}
    />
  ),
}

export const NeedsYouEmpty = {
  render: () => <HarnessWorkspaceView workspace={workspace("needs-you")} view={asksView([])} />,
}

export const Nexus = {
  render: () => (
    <HarnessWorkspaceView
      workspace={workspace("nexus")}
      view={{
        graph:
          '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="48"><rect width="240" height="48" fill="#2f855a"/></svg>',
        rows: [{ title: "builder-1 (worker)", status: "passed", tone: "good", details: [] }],
      }}
    />
  ),
}

export const Failed = {
  render: () => <HarnessWorkspaceView workspace={workspace("packs")} failed />,
}
