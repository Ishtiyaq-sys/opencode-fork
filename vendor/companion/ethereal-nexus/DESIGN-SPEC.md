# Ethereal Nexus visual specification (selected chat concepts, refined terminal implementation)

## Design authority
The user approved all six V5.1 characters and medium solid pixels, all ten stages, the task-aware palette and twelve themes, independent children, and the physical animations. They then selected the interactive living colony, neural universe, dynamic workflow making/editing, physical workflow animation collection and advanced human-like animation laboratory. Nexus is a visual layer around the already approved Ethereal engine, not a new bot. The original V5.1 package, design specification, exact palettes, procedural geometry, source art, tests, frame hashes, original browser preview and production preview are included unchanged in `vendor/ethereal-v5/`.

The older chat Nexus mockups used simplified Canvas sprites and were not identical to V5.1. The delivered version deliberately uses the canonical V5.1 engine, adds motion/props around it, and shares one cell-grid pipeline across browser and terminal. Do not try to recreate the simpler mockup shapes over the approved companion. The screenshots and actual code in this archive are the new implementation reference; do not reinterpret them or redesign the UI during host integration.

## Character family and colors
| Entity | Base accent | Character and suggested role (customizable) |
|---|---|---|
| Ethereal | #a4d4c6 | Organic spirit, orchestrator, planning/memory |
| Wraith | #b3b9d3 | Shadow cloak, implementation |
| Seraph | #e3d8ac | Winged celestial, verification/security |
| Vesper | #c2a8e4 | Crescent organism, documents/creative/support |
| Relic | #d0d0bb | Ancient machine, recovery/computer operations |
| Aeon | #a5c9e4 | Singularity, research/analysis |

All six have exactly ten V5.1 evolution levels: Origin, Awakening, Manifestation, Adaptation, Neural Expansion, Distributed Mind, Guardian, Ascendant, Transcendence, Singularity. Names, shapes and existing animation formulas are in `vendor/ethereal-v5/src/evolution.mjs`, `animation-engine.mjs`, `entities.mjs`. Do not claim stages are intelligence scores. Full parent frame W=38 H=36; child W=16 H=18. Each pixel is a shade index 0..5. Use actual original palettes, not approximated new colors. `palette` blends selected base/tint with task color (65% task for Spectral, 38% for tinted palettes), monochrome stays monochrome; shade weights relative to background .24/.48/.74, then accent, then 56% white highlight. Exact hex rounding is in original `themes.mjs`.

| Theme | Background | Tint |
|---|---|---|
| Spectral | #090e14 | character base |
| Monochrome | #090a0b | #d4d8dc |
| Amber CRT | #100d08 | #e8b95c |
| Phosphor | #07100b | #8ce694 |
| Arctic | #081119 | #b5e2fa |
| Void | #0d0a17 | #bd9af2 |
| Blood Moon | #170b0e | #e78e99 |
| Solar | #151008 | #ffd289 |
| Ocean | #071318 | #66d9df |
| Sakura | #170e16 | #eab2d2 |
| Copper | #15100d | #dca77e |
| Obsidian | #08090c | #8d98ad |

All 20 approved activities and task colors: Idle #8ab8b0, Materialize #a8ded2, Thinking #b8a0e9, Research #7bbbe9, Working #86d7b3, Spawning #b7a2f0, Absorbing #7fd8db, Compacting #9daeea, Repairing #efae77, Scanning #e6d18c, Evolving #d5a9f1, Talking #9fd8d2, Sleeping #6c8395, Success #a6df93, Listening #a2ccc5, Approval #f2c17e, Shielding #8daed1, Switching #a7b1f0, Merging #9fcfce, Error #eb8993. Task labels are always visible so status does not rely solely on color. Original child role animation enhancements and eight original experimental names (Hive consciousness, Neural bloom, Shadow traversal, Celestial shield, Model reconstruction, Memory orbit, Agent fusion, Transcendence burst) are included as original code and independently accessible in motion lab. All skins can use any role; never use a skin as authority to assign model/tool permission.

## Pixel grammar and motion
Terminal cells are rectangular; pair two vertical shade pixels into `▀` with foreground and background. No braille microdots. Default Medium, Large and XL available; lab scale 1/1.3/1.65, workspace detailed scale depends on zoom. Use integer coordinates, pixel-aligned drawing, no subpixel blur. Dark background and muted gray-blue station lines, no decorative bright gaming theme unless selected. Grid sparsely dotted. Browser visual cell rendering uses 8×12 canvas-cell approximations, not literal font geometry; production font aspect depends on terminal. Desktop layout canvas left, inspector/editor right, event/replay below, responsive stacked layout on narrow screens. On terminal, reserved frame surface, headers/footers and host-owned controls; not stdout from native renderer. No mandatory permanent side panel in chat; open dedicated screen.

Smoothness: movement 1.6 s independent from scheduling; use cubic smoothstep `p*p*(3-2*p)`, interpolate along cumulative path length accounting for cell aspect. Relayout interpolates ~0.55 s. Do not introduce motion delay in scheduler. Default 12 FPS and configurable up to 24; avoid animations when hidden, use reduced motion; stop pending timers on disposal. When selected, outline entity/station; following agent is camera movement only. Distinct stance/limb movement, visible arm joints, directional trails, bobbing, body color and task-specific overlays. Basic spacing for co-located actors, no guarantees of full collision avoidance. Use fit/pan/zoom to avoid visual overlap. In crowded scenes, show simplified marker then detailed sprite on zoom. Do not fake multiple agents to make scene look busy.

## Physical behavior library — all selected motion studies
Each study is callable as `behaviorFrame({skin,behavior,level,t,theme,colorMode,size,pointer})`; frame width 104, height 64. All six canonical bodies available, including all ten levels and all themes. Study timing normally repeats on a ~4 s phase; compaction uses original 6 s cycle; traversal and sprint use ping-pong travel. Geometry is actual code, not only this description. These are visual demonstrations; live overlays reuse canonical sprites and represent real events. Full multi-actor staging is not automatically fabricated in host view.

| Study | Detailed choreography | Live cue |
|---|---|---|
| Traversal | Body bob, articulated alternating legs, smooth directional motion, four trailing pixels | Actual assignment/path movement |
| Sprint | Faster ping-pong, longer stride, energetic trail | Explicit urgent travel cue; never faster execution |
| Greeting | Approach, extend arms and acknowledge other entity | Actual interaction, local gesture |
| Carry artifact | Two supporting arms, solid data cube, directional travel | Explicit artifact ID + carry event |
| Operate station | Physical arms move to miniature keyboard and changing screen lines | Actual tool operation/working |
| Collaboration | Two entities face each other, visible cube passes between | Actual collaborating agents/transfer |
| Gathering | Parent plus small third entity converges on shared task | Actual agents at same station |
| Knowledge bloom | Six expanding sensory branches, cubes, incoming knowledge | Retrieval/Absorbing; only real artifacts in live |
| Portal travel | Entity dissolves at origin, particles travel, reconstructs at destination | Portal cue, assignment transition |
| Recovery | Original damaged blocks reconstruct; no actual success implied | Repairing actual recovery |
| Shielding | Protective ring and artifact barrier | Actual sensitive/protected action |
| Compaction | Retract, shrink, concentrated memory core, rebuild | Real compaction; live holds until validated commit |
| Child spawning | Children separate from parent and travel outward | Actual agent creation, no fake child |
| Fusion | Child entities converge, dissolve and integrate into parent | Actual merging and eventual removal |
| Resting | Dormant core, contracted body | Waiting/idle |
| Celebration | Brief upward motion + energy release | Verified success only |
| Observe user | Pointer-directed sensory appendage (browser lab) | Actual selection/attention cue |
| Evolution | Dismantle/rebuild crown and sensory structures | Visual stage/capability evaluation event only |
| Data transport | Physical cube travel in lab, packet along actual graph edge in live | Explicit transfer record |
| Agent collaboration | Artifact handoff gesture | Explicit real interaction |
| Emergency recovery | Entity approaches failed artifact and repairs | Actual Recovery branch/agent |
| Station awakening | Station screen/terminal turns active with physical arms | Actual task starts |
| Checkpoint creation | Original compaction/core visual | Actual checkpoint operation |
| Turning | Direction reorientation | Actual route heading change |
| Stop | Ease to rest, retract locomotion limbs | Real arrival/visual deceleration |
| Nod | Small vertical acknowledgement | Actual cue |
| Pick up | Reach down, raise cube | Explicit artifact ID |
| Deposit | Lower cube to station | Explicit artifact ID |
| Assistance | Additional child joins demonstration | Actual collaborating agent |
| Waiting | Quiet contracted form | Waiting or blocked; blocked uses Approval |

The original eight V5.1 experiments remain unchanged; accessible with their exact names. Unique lab control count is 57 because some motion study names overlap original activity/experimental names; the set merges duplicate names. For an exact V5.1 standalone activity scene use the original preview or `canonicalFrame`. The lab can use representative full parent forms for each skin. Child-sized role-specific frames are rendered in workflow and original vendor preview. The new lab animation timing, props and geometry are intentional improvements rather than a pixel-identical copy of the previous simplified chat canvases.

## Colony
A miniature digital workplace, not a static workflow diagram. Central parent station when present; child stations spread horizontally in rows above/below; corridors follow actual dependency paths, wider dark bands for colony, fine lines showing dependency. Each station is a rectangular room with name, state, actual progress if available, small workstation display. Agent floats/moves along corridor to its assigned station and uses canonical animation, with visible arm/sensor/scanner overlays. Research/knowledge/library shows shelves of information strips, engineering and computer-use shows terminal, verification shows scanning bar, recovery shows repair block, memory/checkpoint uses core-themed activity, other types reuse role-appropriate station screens. Task-specific detailed machinery in the original chat illustrations is art direction, not separate independent host hardware. The user can inspect task, model, dependencies, artifacts and agent identity through host inspector. In preview: real graph edits in simulator, automatic recovery branch, drag, fit, pan, zoom, follow, replay. All graph topology comes from host in live mode. Idle parent shown in simulated plan where present, never inserted as real extra task.

## Neural universe
Use actual graph topology; not a fixed six-node circle. Real planning/root node centrally if available, otherwise first topological root. 1 task = center; 2 = center plus second orbit station; N uses expanding elliptical rings (48 x 26 world-cell radii increments, capacity based on ring circumference). Agents may travel directly between nodes, packets move along real edges. Preserve edges and IDs. More tasks appear/disappear with authoritative revision, positions ease to new arrangement; user drag overrides only geometry. Compact view for large N; focus/zoom on task or agent. Never pretend all tasks fit at normal size. For huge graphs host may select a real subgraph; grouping/nested worlds are future host-level capabilities.

## Living graph / dynamic editing
Use dependency depth (Kahn topological order) to place layers; same store and agents as Colony and Neural. No duplicated workflow. Add task station with named type, prerequisites, optional downstream queued node. Connect/disconnect, delete queued nonprotected task and rewire prerequisites, rename, move. Reject cycles, missing dependencies, active edits and required tasks disconnected from output. The host determines permitted operation types. Newly discovered missing research can be introduced by actual authoritative workflow event; recovery branch must be actual failure handling. Automatic simulated recovery can be tested locally. User can edit pending tasks while simulation runs; host integration must repeat permission/revision checks. Conditional branches/split/merge/nested workflows and task reassignment are represented when host sends revised topology; UI authoring of those advanced operations is not supplied as a standalone backend. Do not invent a dependency editor for active tasks or mutate state from layout changes.

## Workstation/role mappings (default choices; no permissions implied)
Planning Ethereal/Thinking; Research Aeon/Research; Implementation Wraith/Working; Verification Seraph/Scanning; Recovery Relic/Repairing; Memory Ethereal/Absorbing; Computer Relic/Working; Documents Vesper/Working; Creative Vesper/Working; Analysis Aeon/Thinking; Browser Aeon/Research; Security Seraph/Shielding; Deployment Relic/Working; Collaboration Ethereal/Talking; Checkpoint Ethereal/Compacting; Output Ethereal/Working. All roles are free to use other skins and actual activities. Verification color is not verification evidence. Parent + multiple child states can coexist at same station. Child art and behavior remain canonical. If host has multiple agents for a node, display stable IDs, spacing and optional inspector selection. Do not silently collapse identities.

## Interaction, optional directions and exact boundaries
- Build/edit, live view, inspect, replay should be separate explicit UI intents. Preview has validated edit forms, view controls, selection, drag/pan/zoom/follow, timeline scrubber and event stream. Terminal demo has keyboard commands and physical lab. Actual native input bindings are host-specific.
- Pause visualization must not pause real execution. Demo Run/Pause controls simulation only; production adapter exposes hide/reduced motion/replay without scheduling control.
- Multiverse (multiple sessions), nested intelligence worlds, ghost workflow comparison, persistent time-travel, rich collision-aware roaming, automatic conditional workflow authoring, and detailed object/tool manipulation per host event were also discussed as experimental directions. They are not all implemented as live standalone features. Preserve design intent, use existing host APIs and build only missing visual controls if explicitly desired. Do not advertise them as currently supported. `reference/FEATURE-MATRIX.md` is authoritative for supplied capabilities.
