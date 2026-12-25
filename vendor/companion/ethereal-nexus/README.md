# Ethereal Nexus 2.1 — complete selected workflow and physical-motion handoff

A terminal-first visual workflow layer for an existing agentic harness. Includes Colony, Neural universe, Living graph (editor), physical animation laboratory, and the **unchanged approved Ethereal V5.1 package**. No model calls, network services or dependency installation are required for the supplied renderer and demos.

## Offline visual references (V2.1.1 repair)
Open `visual-gallery.html` in a browser. All 17 PNGs are embedded losslessly, so the gallery can be opened on its own even when a chat image viewer or relative image path fails. The individual PNGs remain in their original folders. The gallery is static; `preview.html` is the interactive simulator. Regenerate the gallery with `node scripts/build-gallery.mjs`.

## Start
```sh
node terminal-demo.mjs --failure
node terminal-demo.mjs --nodes 2 --view 'Neural universe'
node terminal-demo.mjs --nodes 20 --view 'Living graph'
node terminal-demo.mjs --nodes 1 --once --ascii
npm test
```
Open `preview.html` with a modern browser supporting ES modules/import maps; it includes a bundled data-URL module map and does not need an external service. If local file policy blocks it, run `npm run preview`, then open http://127.0.0.1:8765/. That server binds only to loopback. `npm run build` regenerates the bundled HTML. The preview is an executable simulation, not actual agent execution.

Terminal keys: `q` quit, Space pause simulation, `v` switch views, `l` physical laboratory, `n` next behavior, `c` next skin, `+/-` level, `t` theme, `r` reset, `f` fit, `:` enter typed command (Enter submit, Escape cancel). Terminal has the same renderer and graph edits; graphical drag and pointer-based interactions are in the browser and should be mapped to real OpenTUI input. Commands:
```
:add extra Memory plan verify Extra knowledge
:connect extra verify
:disconnect extra verify
:rename extra Gather documents
:remove extra
:inspect extra
:select agent-task0
:follow agent-task0
:move extra 35 -20
:zoom 0.8
:pan 10 -10
:fit
:view Neural universe
:replay 0
:live
```
`-` means no prerequisite/downstream in add. `connect/disconnect/remove` are validated, not arbitrary writes. Example disconnection may correctly fail if it orphans required work. The current snapshot's real task IDs are used; the demo defaults to `plan`, `task0`, `task1`, `verify`, `output`. A one-node or two-node graph has different IDs. Runtime view redraws must not govern execution.

## Files
- `CLAUDE.md`: authoritative bot/workflow-only integration instructions.
- `INTEGRATION.md`: schema, event mapping, exact API contracts, host lifecycle, permissions, acceptance checklist.
- `DESIGN-SPEC.md`: physical animation details, station grammar, dynamic graph rules, themes and layout/UI requirements.
- `src/`: pure modules + declarations. `model` projection/validation; `layout` graph geometry; `motion` canonical sprite + physical scenes; `scene` terminal cell compositor, motion tracker and diffs; `host` adapter; `commands` typed intents; `simulation` isolated deterministic demo; `browser` preview controller.
- `reference/`: screenshots, atlas, feature matrix, benchmark, test logs and integrity manifests.
- `vendor/ethereal-v5/`: the complete original V5.1 files. Its internal `CLAUDE.md` is historical companion-only handoff, not a request to redo integration.
- `tests/`: Node unit/integration tests, TypeScript declaration consumer, Playwright browser and PTY smoke tests. `scripts/`: preview build, loopback server, benchmark, atlas exporter.

## Limits and evidence
The graph validator supports 0–2,000 nodes and up to 2,000 agents/transfers per snapshot. This is a deliberate safety bound, not a fixed graph template. For larger jobs use host-defined subgraphs/aggregation and pagination; do not truncate required dependencies without representing boundaries. Browser generator limits to 200 nodes; programmatic validator and layouts tested through 2,000. Large fit views use tiny marks; zoom to see medium-sized pixels. Graph layout is deterministic and responsive, with basic visual actor separation; not a full collision-free pathfinding engine. The snapshot adapter does not execute a real task or persist host data. Replay is bounded in-memory snapshot history, not full persistent time-travel. All real host controls, permissions and OpenTUI rendering remain to be connected and verified against your repository. No claim of zero bugs or completed host integration is made.

Tests: `npm test`, `tsc --noEmit` (requires TypeScript), `python tests/terminal.py`, `python tests/browser.py` (requires Python Playwright and Chromium; use `CHROMIUM=/path/to/chromium`), `(cd vendor/ethereal-v5 && npm test)`. Browser testing used the bundled HTML injected into Chromium because this execution environment blocks direct file/loopback browser navigation. The HTML itself ran in that browser. Direct file navigation and actual OpenTUI are not verified here. CPU benchmarks are separate from end-to-end rendering. See `reference/` for measured results.
