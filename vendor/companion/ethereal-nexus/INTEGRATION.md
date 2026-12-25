# Exact integration contract — Nexus 2.1

## 1. Architecture
Existing host graph/task/agent/artifact events -> host-owned revisioned snapshot -> `Projection.ingest` -> `MotionTracker` + `layout` + canonical Ethereal renderer -> `compose` -> terminal cell diff -> host-owned OpenTUI frame buffer. Editing is reverse direction: typed intent -> local graph validation -> host revision/permission check -> accepted real graph update -> snapshot. There is no execution engine in this path.

`Simulation` exists solely for the preview/demo/tests. It is intentionally never imported by `mountNexus`. Keep the existing harness scheduling and safety guarantees. Do not include raw private tool outputs, credentials, model prompts, or reasoning traces in view payloads; use short safe labels, artifact references and authorized summaries. UI is read-only except explicit validated edit commands. No network calls or model tokens are consumed by the renderer.

## 2. Mount example (host-agnostic; adapt names to actual host API)
```ts
import { mountNexus, openTuiCellSink, type Snapshot, type Host } from './ethereal-nexus/src/index.mjs';
// Obtain the actual host-owned FrameBufferRenderable and color conversion from the installed OpenTUI version.
const surface = openTuiCellSink({
  getBuffer: () => actualFrameBuffer,
  getSize: () => ({width: actualColumns, height: actualRows}),
  fromHex: actualRGBAFactory,
  requestRender: () => actualRequestRender(),
});
const host: Host = {
  ...surface,
  subscribe(listener) {
    // Deliver an initial real snapshot and subscribe to scoped authoritative changes.
    // Return an actual unsubscribe function. Do not create demo records.
    return subscribeActualWorkflowSnapshots(listener);
  },
  async requestEdit(request) {
    // Existing host authority: check user authorization, session, revision,
    // task state, dependency safety and permissions, then commit atomically.
    return existingWorkflowMutationAPI(request);
  },
  onInspect(hit, snapshot) { openExistingInspector(hit.kind, hit.id, snapshot?.sessionId); },
  onError(error) { reportCompanionUIError(error); },
};
const nexus = mountNexus(host, { settings: {view:'Colony',pixel:'Medium',theme:'Spectral',fps:12} });
// on navigation / mount: nexus.setVisible(true)
// on hide: nexus.setVisible(false) (visual only)
// on resize: nexus.resize() (after host buffer resized/cleared)
// on session switch: nexus.selectSession(nextSessionId) THEN send initial snapshot
// on unmount: nexus.dispose()
```
The sample names prefixed `actual` / `existing` are intentionally placeholders; use real host interfaces. The prepared sink calls `setCell(x,y,char,fg,bg,attributes)` after conversion; if the installed OpenTUI API differs, adapt the small sink only, not renderer data. This package does not vendor an OpenTUI release or make assumptions about your fork's event names.

## 3. Exact snapshot schema
`src/index.d.mts` defines `Snapshot`, `NodeInput`, `Agent`, `Transfer`, `Edit`, `Settings`, `Host` and `Handle`. All IDs are nonblank strings ≤120 chars, unique in the appropriate collection, stable across revisions. `revision` is a monotonically increasing nonnegative safe integer scoped to `sessionId`. The host sends complete authoritative snapshots; stale/foreign updates are ignored. Switch explicitly between sessions. `nodes` can be empty or contain any valid DAG within the limit. `deps` points to prerequisite IDs. Do not include a fake plan node for a single task.

```json
{
  "sessionId":"session-17","revision":8,"status":"running","verified":false,
  "nodes":[
    {"id":"research","name":"Retrieve sources","kind":"Research","deps":[],"state":"completed","progress":1,"verified":true,"artifactIds":["report-1"]},
    {"id":"build","name":"Implement changes","kind":"Implementation","deps":["research"],"state":"running","progress":null,"verified":false}
  ],
  "agents":[{"id":"agent-11","taskId":"build","skin":"Wraith","role":"Implementer","activity":"Working","state":"running","level":3,"parent":false,"verified":false,"model":"host model label"}],
  "transfers":[{"id":"transfer-32","from":"research","to":"build","label":"report-1","state":"sending","progress":null}],
  "events":["Retrieved sources","Implementation assigned"]
}
```
Actual states: queued/running/waiting/blocked/failed/completed/cancelled. Unknown progress = null, not guessed. `required` defaults true. `parentId` is optional grouping metadata; nested navigation is host-specific, not a built-in world manager. `verified` is explicit host evidence, not a deduction from task completion. Agent `parent` chooses original full canonical renderer; others use original enhanced-child renderer. Agent `level` is 1–10. All `SKINS` and `ACTS` come from V5.1. A model string is presentation-only. Task kind is a visual role/station mapping; it does not select a model or grant tools.

For compaction: `operation:{id,phase:'running'|'committed'|'failed',validated:boolean}`. In live mode the renderer holds at the dense core until phase=committed AND validated=true; failed phase maps to Error. Reconstruction is bounded to canonical time <6 seconds to avoid wrap. Reduced motion snaps to core/committed state. Success activity without explicit verified flag falls back to Idle. Failed/blocked/cancelled override other activity with Error/Approval/Sleeping. `motion` is optional `{name,id,targetTaskId,artifactId,progress}`. Use an actual event ID and a known behavior from `BEHAVIORS`; artifact overlays require an actual artifact ID. Local gesture layer is a visual cue, not evidence of delivery. Motion progress null uses decorative phase, never labeled real progress.

## 4. Host event mapping (names are semantic, NOT assumed OpenCode APIs)
| Real event or state | Snapshot mapping | Visual outcome |
|---|---|---|
| Workflow created/edited | node IDs, dependencies, revision | auto-layout all real nodes; animate repositioning |
| Agent created/assigned/reassigned | stable agent ID, taskId, role, skin | child appears; eases along route from prior station/hub |
| Agent actually working | activity and state | role-specific canonical sprite and station action |
| Tool/computer/browser/doc/data operation | appropriate kind and actual activity | working animation, props and physical appendages |
| Retrieval/indexing | Research/Absorbing | sensor growth, information cubes only when sourced |
| Artifact handoff started | transfer state sending, real endpoints | moving packet along route |
| Artifact delivered/failed | state delivered/failed | stop packet; show actual result in inspector |
| Explicit collaboration | two real agents assigned same node + motion | spacing and gesture overlay; never create fake collaborators |
| Context compact began | Compacting, op running | contract and hold core |
| Compaction validated | op committed validated | reconstruct |
| Task failed/blocked | state failed/blocked | Error/Approval and status; no success |
| Recovery scheduled | actual new Recovery node and edges | new station, recovery agent travel |
| Recovery finished | real completion state | no verification implied unless host verified |
| Independent verification passed | verified true | verified colors / success allowed |
| Model switch | Switching | canonical reconnection animation; context transfer is host work |
| Checkpoint committed | actual operation confirmation | visual core/reconstruction, no invented save |
| Result merge | agent.activity Merging | child moves toward actual hub, leaves only on removal event |
| Agent ended/removed | agent removed from snapshot | tracker removed |
| Workflow verified completed | status completed + verified true | verified completion label |

Use actual event callbacks from the fork. On high-frequency updates coalesce latest snapshot per session or reduce update rate; never discard required ordering of state-changing events. Host owns reliable delivery and resync. If snapshot cannot be normalized, report error and retain last valid state.

## 5. Workflow generation and edit semantics
`layout()` accepts a dynamic list. Colony places a root centrally and other stations in rows; Neural universe chooses a real Planning root if available, else the first topological root, and distributes other tasks over expanding elliptical rings; Living graph layers by dependency depth. Node count follows real host workload, not visual theme or model. With one node, it is centered; two uses a root and one child/station. Zero displays empty message. For N nodes, layout supports up to 2000 with fit overview and camera zoom. Preserve task IDs on every replan. Changing views does not mutate tasks or start a run. User-drag overrides are visual-only and should be keyed by session and view. `layout` supports overrides. `MotionTracker.arrange` eases geometry over ~0.55 s; explicit drag is immediate. The route is a visual representation, not an execution dependency itself.

`editGraph` is pure and rejects invalid graphs. Add requires actual ID, kind, dependencies and optional queued destination. Connect/disconnect require queued target. Remove only queued unprotected task, rewire its downstream prerequisites, and validate delivery reachability. Rename only queued task. Detect cycles iteratively using Kahn order; reject missing/self links, duplicate IDs. If Output exists, every required task must be reachable from at least one Output's dependencies; optional tasks may be disconnected. Host should apply additional policy, e.g. required verification/security/approval nodes, task-group constraints and mutation permissions. For a graph without Output node, host enforces its own completion semantics.

`handle.edit(edit)` validates against current snapshot, permits only one outstanding edit, and sends `{sessionId,expectedRevision,edit}` to host. Does not optimistically change graph. Host can reject stale revision or permission, require approval, or return accepted new snapshot via subscription. Do not implement direct DB writes from renderer. Dynamic splitting/combining, conditional branches, task reassignment, nested workflows and persistent workflow versioning are host features; represent their authoritative accepted updates in the snapshot. See feature matrix for which demo controls exist.

## 6. UI and input
Use dedicated workspace accessible from existing command palette or `/workflow` if free. Add views `Colony`, `Neural universe`, `Living graph`; toolbar Run/Replay/Inspect/Edit controls must distinguish actual execution commands from animation controls. `setVisible` and `configure({reducedMotion:true})` stop animation scheduling, not work. `setReplay(index)` freezes a stored historical snapshot; return with null. `history()` lists bounded revisions. Persistent replay, multi-session split-screen, ghost alternatives, nested graphs need host history/graph services, not demo state. `inspect(x,y)` returns topmost visible hit and callback. Use `onFrame` frame positions/camera to wire drag/pan; `camera.unmap` converts terminal cell coords to world coordinates. Update `overrides`, `zoom`, `x`,`y`,`follow`,`selected` through `configure`. Handle keyboard focus, prevent conflicts with chat input, and keep all controls accessible without mouse. `parseCommand` supplies terminal editing syntax, no shell evaluation. Use existing preferences service to persist view/theme/pixel/animation settings, scoped layout overrides, not graph data. Original V5.1 companion interaction may remain accessible through its existing read-only Q&A interface; Nexus must not add another LLM call loop.

## 7. Rendering and performance
- Original V5.1 uses W=38, H=36 shade-index grid parent, 16×18 child; palette six colors including background. Terminal compositor maps two vertical pixels per cell with Unicode `▀`, ANSI fg/bg; no Braille. Medium preferred, Large/XL optional; viewport fit scales geometry. Normal detailed mode above zoom 0.34; compact overview uses small markers. Zoom/pan/follow for dense workloads. Max surface 300×160 cells. Narrow <28×12 falls back to text list.
- `Diff` compares char, fg, bg; emits changed cells only and requests redraw once. Host buffer owns screen placement. On resize or new buffer invalidate and clear host surface. Never write to stdout from mounted UI. Default 12 FPS, clamp 1–24. Hidden, reduced motion, replay and idle stop timer; active work may animate. All calculations are deterministic given time and snapshot. No extra LLM tokens, no background agent work, no polling outside host subscription.
- Task transfer animation independent of execution; movement uses eased progress over 1.6s; real host can finish sooner. Small path trails, leg/arm layers and workstation props. Basic spacing for agents sharing a station, viewport culling for sprite drawing. No complete obstacle collision/pathfinding guarantee. Avoid large graph stress with focused subgraph; benchmark actual terminal, not just standalone CPU.
- Security: no eval, no execution, no external services; strip control/bidi chars from labels, cap size. Host still validates all permissions, inputs, event scope, artifact access and mutations. Never let a visual editor bypass approvals.

## 8. Acceptance gates (host integration)
1. One task, two tasks, fan-out/fan-in, arbitrary N, empty graph; view switches preserve exact snapshot.
2. Dynamic valid add/edge change while running; reject cycle, orphan, dangling, protected/active edits; stale revision rejected by host. User drag only changes layout.
3. Actual independent agents have stable IDs and role-specific animations. No synthetic extra bots or invented progress on real mode. Actual artifact references only; no fake data packets.
4. Recovery branch materializes from real host event; failure stays failure until actual validation. Compact pending holds core; only validated commit reconstructs. Verified state only from evidence.
5. Canonical frame hashes and exact palettes unchanged; compare real terminal screenshot at Medium and several themes; six skins, levels 1–10 and child sprites. Test terminal fonts, cell alignment and all rendering fallbacks.
6. Keyboard and mouse, focus, nonblocking companion, hidden screen, resize, reduced motion, cleanup, session isolation, replay read-only, view preferences. Verify no duplicated timers or rendering on hidden tab. Real workflow edits use proper permission gates.
7. Real end-to-end workflow with files and/or tools from host, actual state and output, no unrelated changes. Record what cannot be exercised and why. Only then claim native integration complete.
