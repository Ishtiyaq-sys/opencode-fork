# Ethereal V5.1 — integration-ready companion package

**Start with `CLAUDE.md` and `PRODUCTION-HANDOFF.md`.** The unchanged V5 visuals are now accompanied by a ready-to-wire production adapter, optional experimental animations, role effects, settings and lifecycle tests. Open `production-preview.html` for the new adapter laboratory.

This is the implementation handoff for the approved Ethereal V5 companion laboratory for an OpenCode fork. Preserve V5, not earlier V1–V4 designs. No external network, image assets, fonts, or runtime dependencies are required by the core, preview, or terminal demo.

## Start here

1. Unzip this folder. Open `preview.html` in a normal browser to see the interactive V5 studio and the complete design gallery. It is self-contained. If local-file navigation is restricted, serve the folder locally (`python3 -m http.server 8080` from the package, then open `http://localhost:8080/preview.html`).
2. From this directory run `node terminal-demo.mjs` (Node 18+; tested on Node 22). Or use `bun terminal-demo.mjs` if Bun is installed. Run `node terminal-demo.mjs --help` for options. `node terminal-demo.mjs --once --skin Seraph --level 10 --activity Evolving` prints one frame; `--ascii` enables a plain ASCII sprite fallback.
3. Run `npm test` (no npm install required). If TypeScript is available, run `tsc -p tsconfig.json`. The optional browser and terminal PTY checks are `python tests/browser-smoke.py` and `python tests/terminal-smoke.py` (the former requires Playwright and Chromium).
4. Give this entire folder to Claude Code. Read `CLAUDE.md` first, then `INTEGRATION.md` and `reference/V5-DESIGN-SPEC.md`. Do not ask Claude to redesign the visuals from prose. Import the actual renderer and reference assets.

## Contents

| Path | Purpose |
|---|---|
| `src/animation-engine.mjs` | Canonical V5 procedural parent geometry, animation, compaction, morphs |
| `src/entities.mjs` | Six skins, twenty activities, base colors, descriptions |
| `src/evolution.mjs` | Ten stage names and exact scale values |
| `src/themes.mjs` | Twelve themes, twenty task colors, palette math, theme swatches |
| `src/child-agents.mjs` | Child sprites, twelve roles, default children, ten-phase workflow |
| `src/renderers.mjs` | Exact HTML half-block method, cell data, ANSI and ASCII adapters |
| `src/studio.mjs` | V5 state and time controller, shared by preview and terminal |
| `src/index.mjs`, `src/*.ts`, `src/*.d.mts` | API exports, TypeScript entrypoints and declarations; the MJS modules are the one source of truth |
| `preview.html` | Self-contained interactive lab and visual reference gallery |
| `preview-template.html`, `src/preview-controller.mjs` | Editable source of the standalone HTML; rebuild using `npm run preview:build` |
| `terminal-demo.mjs`, `terminal-demo.ts` | Standalone ANSI terminal demo and Bun/TypeScript entrypoint |
| `reference/sprites.json` | Literal Unicode design art (including whitespace), names, colors, concept descriptions |
| `reference/V5-DESIGN-SPEC.md` | Visual and behavioral transfer specification, including proposed extensions |
| `reference/frame-hashes.json` | Frozen renderer and palette regression baselines |
| `reference/*.png` | Browser screenshots and deterministic render contact sheets |
| `reference/test-results.txt` | Actual recorded automated test results |
| `tests/`, `scripts/` | Tests and reproduction tools |
| `CLAUDE.md`, `INTEGRATION.md` | Instructions and integration contract for your OpenCode fork |
| `SHA256SUMS` | File integrity manifest |

## Fidelity and limits

The procedural source is a manual transcription/refactor of the V5 laboratory shown in chat. Geometry, shade indices, palette formulas, scale factors, timing, action names, defaults and workflow sequence were retained. The stand-alone browser controls replace ChatGPT host controls with native HTML controls; visual references are preserved, but their browser cards and surrounding layout are not a pixel-identical capture of ChatGPT's UI. The terminal demo uses the same frame and palette engine. Terminal fonts, character-cell aspect ratios, theme backgrounds and display color support can affect appearance. The hand-drawn concept art was not identical to the procedural frames in the original V5, and remains a separate reference gallery here. Some experimental concepts and extra child-role animations were only proposals in V5, not distinct runtime animations. Their original concepts remain in the gallery. Eight new optional procedural interpretations and expanded child effects are implemented in `src/extensions.mjs`; they are not identical to independently animated original concepts.

Frozen hashes were generated from this transferred implementation; they prevent future drift, but are not independently captured from the original chat runtime. The original chat is the authority for any discrepancy. The package does not modify your repository, connect to real agents, use a model, or implement actual context compaction. Browser and terminal demonstrations are simulated. Live OpenTUI integration, real event mapping, performance under actual workloads, and visual comparison on your own terminal remain to be verified. Bun was not installed in the validation container; Node was tested.
