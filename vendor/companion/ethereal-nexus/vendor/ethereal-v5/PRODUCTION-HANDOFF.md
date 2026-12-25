# Ethereal V5.1 · ready-to-wire companion

## What is finished
Original V5 pure renderer, color math, all 8,400 frozen parent samples, 840 child samples, 2,880 palettes, gallery, ten-stage/20-state/12-theme studio, and terminal demo are preserved. The production layer adds `LiveCompanion`, `composeView`, `CellDiff`, `mountCompanion`, `openTuiCellSink`, validated settings, stable ID and revision handling, independent child clocks, paging, visibility/resize/disposal, optional experimental animations and child role details. It does not implement or invoke actual agent tasks. No runtime dependencies are needed by the bot.

## Copy safely
```
node scripts/install-companion.mjs --destination /absolute/existing/parent/ethereal-v5
node scripts/install-companion.mjs --destination /absolute/existing/parent/ethereal-v5 --apply
```
Choose the real existing component directory in the fork. The parent must exist; the destination must not. Dry-run verifies the complete manifest; apply copies into a temporary sibling and renames. No host code is patched automatically. Use the actual fork conventions and inspect version compatibility. Import from the copied `src/production.mjs` (types included).

## Adapter example (the host-specific names below are placeholders, NOT OpenCode APIs)
```ts
import { mountCompanion, openTuiCellSink, type Snapshot } from './ethereal-v5/src/production.mjs'
// Supply real host objects discovered in the fork. With a compatible OpenTUI
// FrameBufferRenderable, use its existing frameBuffer and RGBA.fromHex.
const sink = openTuiCellSink({
  getBuffer: () => companionRenderable.frameBuffer,
  getSize: () => ({ width: companionRenderable.width, height: companionRenderable.height }),
  fromHex: color => RGBA.fromHex(color),
  requestRender: () => renderer.requestRender(),
})
const companion = mountCompanion({
  ...sink,
  subscribe: fn => subscribeNormalizedSnapshots(fn), // returns unsubscribe
  saveSettings: prefs => saveExistingCompanionPreferences(prefs),
  onOpenCompanion: sessionId => openExistingCompanionPanel(sessionId),
  onSelectChild: id => showExistingAgentInspector(id),
  askCompanion: req => authorizedReadOnlyCompanionQuestion(req),
  onError: e => reportCompanionError(e),
}, {settings: loadExistingCompanionPreferences()})
// Call on actual host lifecycle events:
companion.selectSession(activeSessionId)
// companion.ingest(snapshot) also accepts direct delivery, if subscription isn't used.
// companion.resize() after the host resizes/replaces the framebuffer.
// companion.setVisible(false) when hidden; true on reveal.
// companion.activate(localCellX, localCellY) for mouse hit-testing.
// companion.selectChild(realAgentId) for keyboard selection.
// companion.configure({theme:'Void',placement:'Network',pixel:'Medium'})
// companion.dispose() on unmount, before buffer destruction.
```
OpenTUI reference: https://opentui.com/docs/components/frame-buffer/ and https://opentui.com/docs/reference/buffer-api/ . These document `FrameBufferRenderable`, `RGBA.fromHex` and `setCell`. Actual pinned version not present in the validation environment. Avoid blindly registering a core renderable as a Solid component; see https://opentui.com/docs/extend/custom-renderables/ . Use existing component lifecycle and layout constraints.

## Snapshot contract
```
const snapshot: Snapshot = {
 sessionId: 'real-session-id', revision: 42, activity: 'Compacting',
 status: 'running', operation: { id: 'real-operation-id', phase: 'running' },
 children: [{id:'real-child-id',role:'Researcher',skin:'Aeon',activity:'Research',status:'running'}],
 model: 'actual model', context: 0.32, cost: 0.042, checkpoint: 'actual-id',
 // progress: actual fraction, optional; omit unknown telemetry
}
```
These values are examples, not runtime facts. Use complete snapshots of the active session. Increment revision for every relevant change; revisions must increase within that session. Call selectSession explicitly on session change. Duplicate child IDs are rejected. Status values are running/waiting/completed/failed/blocked/cancelled. Permission waiting overrides normal work, failure takes precedence after permission. Use `status:'completed',verified:true` to display verified success. Operation phases: running, committed, failed; validated:true only when actual required checks passed. During a pending compaction keep its operation and activity active; after confirmed commit retain `Compacting` for the reconstruction window (~1.91 seconds), or let the host change activities if the next task is ready. Do not delay the real work for cosmetic timing. Use the host operation ID for gates. Repair, switch, merge and evolution are also confirmation-aware. Visual fraction is not actual progress. Parent auto-level is visual complexity only (idle/dormant low, 3–10 for active work and child count); manual setting selects all ten. Real children can exceed four; page size is four, no artificial execution limit. Child state and actual authorization stay in the host. `ask` passes `readOnly:true`, `contextBudget:4096` and an AbortSignal; host must enforce authorization, context budget, cancellation and non-blocking execution. The adapter does not itself enforce access to host data.

## Preferences and rendering
Defaults: Ethereal, medium, Spectral, task-aware, 8 FPS, manual reference level 3, live auto-level on, floating, child display on, reduced motion off, experiments off, ASCII off, idle threshold 30 s. `settings()` sanitizes recognized fields. Persist preferences with existing host storage; no separate database needed. `composeView()` returns a cell grid and hit regions; exact 38×36 logical parent pixels map to 38×18 half-block terminal cells at native size. 16×18 child pixels map to 16×9 cells. Resize and larger font modes use nearest-neighbor fit; compact status at very small dimensions. Host allocates a reserved area; it is responsible for not obscuring user content. The three layouts are ready-to-use cell compositions, not the host's placement logic. `CellDiff` writes only changed cells and caches previous grid. `openTuiCellSink` caches RGB conversions. Scheduler owns one timer, cancels on hide/dispose, and pauses when static. The rendering adapter uses the host's requestRender callback; do not add a second animation loop. No ANSI clearing, keyboard interception, subprocesses, network or model calls in the production module. For actual OpenTUI performance measure native overhead and input latency. 

## Experimental and custom designs
`src/extensions.mjs` implements eight opt-in experimental transformations (Hive consciousness, Neural bloom, Shadow traversal, Celestial shield, Model reconstruction, Memory orbit, Agent fusion, Transcendence burst) and additional child activity/role effects. They are interpretations of the static V5 concepts, not original animated frames. Default V5 geometry and palette fixtures are untouched. No arbitrary executable custom pack loader is provided; original sprite JSON is data reference only. If the host already supports custom skins, keep that capability separate and validate inputs. Do not create a general-purpose plugin execution feature for this bot.

## Verify
Run `npm test`, `tsc -p tsconfig.json`, `python tests/browser-smoke.py`, `python tests/production-browser.py`, `python tests/terminal-smoke.py` (optional Python dependencies are needed for browser/PTY tests). `preview.html` is the original visual baseline; `production-preview.html` exercises the actual adapter with synthetic events. Both self-contained. See `reference/test-results-final.txt` for recorded results. Do not treat fake host/PTY/standalone tests as actual OpenCode integration evidence. Run the host's own build and live tests once the actual fork is available. Keep scope strictly companion-only.
