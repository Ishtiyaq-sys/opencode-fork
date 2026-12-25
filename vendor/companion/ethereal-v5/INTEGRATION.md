# OpenCode / OpenTUI integration guide

**V5.1 update:** `PRODUCTION-HANDOFF.md` supersedes the implementation guidance below wherever the new production adapter already provides the feature. Use `src/production.mjs`; do not reimplement its functions. All host wiring must remain companion-only.

This is a host-independent transfer package, not a patch for a specific commit. Discover actual interfaces in the fork before wiring. No dependencies need to be downloaded for the visual engine. The preview is the fidelity authority for runtime art; the static gallery is the authority for concept art. `reference/V5-DESIGN-SPEC.md` contains every approved control, theme and storyboard.

## 1. Import the pure renderer
Copy `src/` to an appropriate companion module location, excluding the browser controller from production TUI. Prefer existing dependency/build conventions. Use `src/index.mjs` or `src/index.ts`; typed interfaces are in `src/index.d.mts`. Preserve the canonical pure functions; do not duplicate them with a second implementation.

```ts
import { transform, palette, cells, type Skin, type Activity } from './ethereal/src/index.mjs'
const skin: Skin = 'Ethereal'
const activity: Activity = 'Working'
const level = 3
const elapsedSeconds = 1.5
const frame = transform(skin, activity, level, elapsedSeconds)
const colors = palette(skin, activity, 'Spectral', 'Task-aware')
const rows = cells(frame.g, 38, 36, colors)
// rows[y][x] = {char, fg, bg}; submit to the pinned renderer's cell/text primitive.
```

Use half-blocks rather than image protocols or Braille. Two vertical logical pixels per cell: the top pixel becomes foreground, bottom pixel background; empty cell is a space with the background color. The palette contains exactly six RGB colors including background. Do not globally clear the terminal from a component. The stand-alone ANSI demo is not the OpenTUI adapter. UI must reserve cells to prevent text overlap; align by display-cell widths, not JS string lengths. Test actual fonts, Unicode width, truecolor and terminal resizing. Medium browser reference 15px, Large 19px, XL 24px; these font sizes cannot be directly imposed on a terminal widget. Use cell dimensions/resampling, preserve canonical underlying frame; allow users to change placement. Parent 38×18 cells; child 16×9 cells. Smaller terminals use a compact, static glyph/status alternative; never clip input.

## 2. Live state adapter (contract, not actual OpenCode event names)
Map the host's actual events into a small normalized snapshot: session ID, real agent ID, role, skin, action, stage, started-at monotonic time, operation ID, status/phase, optional actual progress, verified result flag, permission status, context tokens/limit, model, cost and checkpoint if available. Use the host's existing authoritative event and persistence layers. Keep the normalized store independent of rendering. Event callbacks update the store; render scheduling reads snapshots. Do not serialize entire transcripts or model reasoning into animation state. Never invoke a model merely to choose a frame, color or pose.

| Observable host event/state | V5 activity |
|---|---|
| No task / inactivity threshold | Idle / Sleeping |
| Session/agent started | Materialize |
| Planning or reasoning status (not hidden reasoning content) | Thinking |
| Search/browser research/source retrieval | Research |
| Actual tool, code or general execution | Working |
| Real new child assigned | Spawning |
| Retrieved knowledge being added | Absorbing |
| Context compaction active | Compacting |
| Retry/checkpoint restoration/diagnosis | Repairing |
| Tests/evidence validation running | Scanning |
| Approved isolated capability evaluation or visual level transition | Evolving |
| Companion response / question received | Talking / Listening |
| Permission request waiting | Approval |
| Security/sandbox check | Shielding |
| Real model/provider switch in progress | Switching |
| Accepted child result integration | Merging |
| Verified final success | Success |
| Terminal failure or blocked operation | Error |

On concurrent activity, show selected session's relevant event, independent child events, and a truthful text status. Recommended priority: permission/error > recovery > compaction/model switching > verification > working/research/planning > idle. This priority is a suggested integration policy, not a behavior encoded in V5. Keep explicit states separate from visual appearance. If events are unavailable, report unavailable, do not fake telemetry.

## 3. Lifecycle and compaction
The laboratory loops timed phases; live rendering should not. The pure functions are deliberately deterministic visual samples. Keep the demo `Studio` separate. Live operation adapter holds phase and samples the same formulas at controlled elapsed values:
- Compaction: original 6s loop; p < .45 contraction; .45 ≤ p < .68 core hold; then reconstruct. Sample 0–2.7 s for contraction, hold ~3.2 s while the actual operation remains pending, sample 4.08–6 s only after confirmation. The displayed fraction in the demo measures visual contraction and then decreases as the body reconstructs; do not use it as actual backend progress. If retention validation fails, show Error/Repairing and do not claim success. Reconstruct at the same level unless visual policy explicitly changes it.
- Repairing: 4s visual cycle, use incomplete phase until real recovery succeeds; hold or transition to Error on failure.
- Materialize and Evolving: 4s visual cycle; use controlled transition and stop/repeat only as appropriate. No capability change without verified host event.
- Child spawning and merging: V5 parent geometry illustrates outward/inward motion over ~3s cycles. Real lifecycle uses unique IDs and accepted results. Preserve the preview's 0–4 child count control; production supports more with pagination or compact overflow. Role, stage, skin and activity are orthogonal. Never delete a real agent because a visual control was clicked; expose authorized actions separately.

## 4. Companion interaction and UI
Three approved placements: floating above input (default), advanced intelligence monitor (on demand), distributed child-agent network. Preserve main chat focus, prompt editing, streaming and existing shortcuts. Child click/keyboard selection shows role, actual task and model, authorized activity, progress/cost/context and verification evidence. Parent click opens companion interaction or changes focus, not a fake response. `/companion` can open the interaction panel; `/evolution` and `/ethereal` are proposed commands, reconcile names with existing commands. Settings screen exposes skin, stage automatic/manual, task-aware/fixed palette, 12 themes, size, FPS, reduced motion, disable, placement, child visibility and optional visual demo. Validate settings using existing config schema; persist only user preferences and appropriate lifecycle metadata, not frame-by-frame data. Do not create a separate DB if existing storage is appropriate. Keep companion's Q&A on separate bounded read-only context with authorized session/cross-session retrieval when needed. Avoid interrupting the main model or modifying its context. Never expose secrets or restricted records. Use real cost and context telemetry; unknown values remain unknown.

## 5. Performance and safety
Use one renderer-owned tick at ~8 FPS initially (125ms). Draw only visible changed cells, avoid animation during idle/dormancy or hidden screens, suspend when disabled, clean up timers/subscriptions on session switch/unmount. Keep pure computation and state store decoupled; do not block input. Measure CPU, render time, frame skips, input latency, terminal resize handling and large agent counts on user hardware. Provide reduced motion and stable status text without color-only information. Data-only custom packs should be schema-validated, size-bounded and never evaluated as code. Use truecolor if supported; offer grayscale/ASCII fallback. Keep secrets out of telemetry; respect auth scopes and sandbox. Don't use this UI to authorize actions implicitly.

## 6. Verification matrix
Compare frames and palettes using the package tests, not regenerated hashes. Verify actual OpenTUI cells for each entity/stage/activity/theme and child rendering. Test real user requests for coding, research/RAG, compaction, permission, model switching, multi-agent spawn/merge, recovery, verification and completed task. Intentionally inject safe failures. Verify renderer never falsely signals success; test UI/CLI controls, persistence across restart, resize, large logs, idle CPU, concurrent agents and focus. Compare performance with companion disabled/enabled. Test all three placements and adaptive fallback. Record screenshots plus test logs, actual source files and commits. The browser and terminal smoke tests in this package do not prove the real fork is integrated.
