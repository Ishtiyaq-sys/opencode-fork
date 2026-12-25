# Approved V5 visual and behavior specification

## Identity and defaults
Ethereal V5 is a living digital organism, not a traditional cartoon bot. Medium solid terminal pixels (`█ ▀ ▄ ▌ ▐`), dark backgrounds, six identities, task-based coloration, physical motion, ten evolutionary stages and a child-agent network. All six remain selectable. Default parent Ethereal; default stage 3 Manifestation; default Spectral; Task-aware; Medium; 1× speed; Manual mode; 3 child entities in the lab (real mode starts from actual agents). Parent graphical grid 38×36 logical pixels, child grid 16×18. Medium/Large/XL browser font sizes 15/19/24px with responsive cap `(arena width−4)/(38×.603)` and minimum 9px cap behavior from original. Main pre line-height 1, child pre 10px/1 monospace. Main terminal-compatible cell 38×18, child 16×9. No external fonts are included; DejaVu Sans Mono then monospace fallback. The exact palette interpolation and geometry are in code. Preserve static sprites including Unicode whitespace in `sprites.json`.

| Character | Visual identity | Base runtime color | Stage ten art title |
|---|---|---|---|
| Ethereal | Organic floating consciousness, liquid tail, sensory growth | #a4d4c6 | Omni-organism |
| Wraith | Living shadow, shifting cloak, shadow appendages | #b3b9d3 | Dark sovereign |
| Seraph | Celestial intelligence, wings, halos | #e3d8ac | Celestial sovereign |
| Vesper | Alien crescent | #c2a8e4 | Infinite crescent |
| Relic | Ancient cybernetic consciousness, mechanical teeth | #d0d0bb | Ancient machine god |
| Aeon | Self-reconstructing central singularity, rings | #a5c9e4 | Living singularity |

Introductory static card Seraph uses #dfd3ae and Aeon #9dbfdc, as in the approved lineup; canonical runtime base colors above differ intentionally. Preserve this distinction.

## All ten evolutionary forms
| Stage | Name | Concept | Scale |
|---:|---|---|---:|
| 1 | Origin | Dormant energy core | .25 |
| 2 | Awakening | Eyes and basic consciousness | .45 |
| 3 | Manifestation | Recognizable physical identity | .75 |
| 4 | Adaptation | Temporary limbs and sensory appendages | .85 |
| 5 | Neural Expansion | External processing structures | .93 |
| 6 | Distributed Mind | Independent child organisms | 1 |
| 7 | Guardian | Protective shell | 1.04 |
| 8 | Ascendant | More neural pathways and appendages | 1.09 |
| 9 | Transcendence | Crown and multiple energy structures | 1.14 |
| 10 | Singularity | Most elaborate physical manifestation | 1.20 |

The original procedural renderer uses a common stage-1 seed, body scaling and threshold-dependent structures, not 60 independently authored hand-drawn sprites. Keep that exact behavior, and use all ten storyboard glyph designs plus six stage-ten static designs as references. For a later art enhancement, require explicit visual approval rather than silently altering V5. Actual software evolution is tracked separately from appearance.

## Activities (all 20)
| State | Task color | Description / animation |
|---|---|---|
| Idle | #8ab8b0 | Quietly observing the workspace; bobbing and blinking |
| Materialize | #a8ded2 | Gather scattered blocks; four-second assembly |
| Thinking | #b8a0e9 | Expanding cognitive pathways; orbiting nodes |
| Research | #7bbbe9 | Deploying sensors to explore sources |
| Working | #86d7b3 | Temporary execution limbs and miniature terminal |
| Spawning | #b7a2f0 | Separating child organisms |
| Absorbing | #7fd8db | Draw knowledge blocks toward core |
| Compacting | #9daeea | Contract, concentrate, reconstruct; six-second sequence |
| Repairing | #efae77 | Rebuild damaged structure; four-second sequence |
| Scanning | #e6d18c | Scanning ring, moving inspection line |
| Evolving | #d5a9f1 | Disassembly and reconstruction; four-second loop |
| Talking | #9fd8d2 | Communicating, animated waveform |
| Sleeping | #6c8395 | Retreating into a dormant core, closed eyes |
| Success | #a6df93 | Verified completion, energy release |
| Listening | #a2ccc5 | Receiving question, subdued waveform |
| Approval | #f2c17e | Waiting for authorization, question mark |
| Shielding | #8daed1 | Protective rings |
| Switching | #a7b1f0 | Model connection reconfiguration, scanning bands |
| Merging | #9fcfce | Integrating child result; converging child forms |
| Error | #eb8993 | Fragmented region, interruption |

Original compaction storyboard in `sprites.json`: full context → retract appendages → pull information inward → concentrated memory core → reconstruct from retained context. Canonical geometry scales whole organism down to .21, with inward-moving particles, brackets and bright core. p=elapsed%6/6; .45 and .68 phase boundaries; smoothstep; reconstruction reverses fraction. For live use hold until actual compaction committed and verified. Never equate visual percent with backend percent.

## Themes and color calculations
| Theme | Background | Fixed accent |
|---|---|---|
| Spectral | #090e14 | skin base color |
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

Task-aware blend: mix theme/skin accent with task accent at .38 if explicit theme accent, .65 if Spectral; Monochrome stays monochrome. Fixed mode uses accent unchanged. RGB interpolation per channel with Math.round. Six shades: background, mix(background,accent,.24), mix(.48), mix(.74), accent, mix(accent,white,.56). Theme picker swatches in `themes.mjs`. Visual status also has text, not solely colors.

## V5 interactive controls and timing
Parent buttons all six skins. Evolution slider 1–10 with Origin/Neural/Singularity markers. Twenty activity buttons. Twelve swatched theme choices. Task-aware/Fixed theme. Medium/Large/XL. Four modes: Manual, Activities, Evolution, Workflow. Four speeds: 0.5×, 1×, 2×, Pause. Timer 125ms, elapsed time += .125×speed. Activities advance every 5s, evolution stages every 4s, workflow steps every 4.5s. Transitions use previous/current grid, p increments .14 per draw with deterministic scatter, switching grid source at halfway. Parent click/Enter/Space triggers simulated Talking; no actual conversation in lab. Reset restores defaults. Child count slider 0–4. Spawn increments count and selects new child, switches parent to Spawning and Manual. Merge decrements count, selects last remaining child, parent Merging and Manual. Child selector, skin, role and activity inputs. Click child selects it. Child time offsets i*.43, each independently animated. Child count label DORMANT if zero, otherwise N ENTITIES. Lab labels explicitly simulated.

### Child defaults and roles
Child 1 Wraith / Implementer / Working. Child 2 Aeon / Researcher / Research. Child 3 Seraph / Verifier / Scanning. Child 4 Relic / Recovery / Repairing (not initially active). All 12 selectable role names: Implementer, Researcher, Verifier, Recovery, Planner, Designer, Analyst, Browser agent, Document agent, Security, Creative agent, Computer use. All six skins selectable for each child; all 20 activity labels selectable. Original mini() defines specialized geometry for Sleeping, Working, Research/Absorbing, Scanning, Repairing, Thinking, Success, Error and Merging; remaining labels mostly reuse the default pose with activity tint. Preserve this exactly. Additional child animation directions: coding arms/terminal, research sensors, planning orbiting nodes, verification scan ring, computer use mechanical appendages, document processing absorbing/sorting blocks, creative particle rearrangement, recovery reconstruction, waiting smaller inactive form, completion energy release, failure damage, merging return result. The latter role-specific additions are production proposals, not all distinct original runtime animations.

### Complete ten-phase simulated workflow
| Phase | Child count | Parent | Child 1 / 2 / 3 / 4 |
|---|---:|---|---|
| Planning | 0 | Thinking | Thinking / Sleeping / Sleeping / Sleeping |
| Spawn specialists | 3 | Spawning | Materialize / Materialize / Materialize / Sleeping |
| Research and implementation | 3 | Working | Working / Research / Thinking / Sleeping |
| Absorb research | 3 | Absorbing | Working / Success / Scanning / Sleeping |
| Detect a failed check | 4 | Repairing | Error / Success / Scanning / Repairing |
| Recover and retest | 4 | Scanning | Working / Success / Scanning / Success |
| Independent verification | 3 | Scanning | Success / Success / Scanning / Sleeping |
| Merge verified results | 3 | Merging | Merging / Merging / Merging / Sleeping |
| Compact and checkpoint | 0 | Compacting | Sleeping / Sleeping / Sleeping / Sleeping |
| Verified completion | 0 | Success | Success / Success / Success / Success |

## Experimental reference designs (all eight)
These were illustrated as future concepts, not independently animated buttons in the original approved lab. Literal art and exact colors are included in `sprites.json`. Map to existing activities for prototypes, and implement distinct versions later only as optional extensions, without changing canonical V5.
| Name | Color | Physical direction | Related current state |
|---|---|---|---|
| Hive consciousness | #b6a8df | Separate into coordinated organisms | Spawning |
| Neural bloom | #beaedf | External structures unfold like petals | Thinking |
| Shadow traversal | #a6aec7 | Wraith dissolves and reappears elsewhere | Materialize + movement |
| Celestial shield | #e4d4a5 | Seraph wings extend into barrier | Shielding |
| Model reconstruction | #a8bce4 | Detach/replace processing core | Switching |
| Memory orbit | #91d2d4 | Knowledge blocks orbit before absorption | Absorbing |
| Agent fusion | #a8d5be | Children converge and reconstruct parent | Merging |
| Transcendence burst | #d2b9ef | Energy release after validated evolution | Evolving / Success |

## Original UI concepts (all three)
A. Living workspace, recommended default: opencode / AUTO / BALANCED; main prompt `Investigate and improve the application.`; architecture inspected, relevant session context recovered, implementation and research in progress. Floating parent at right above prompt, `ETHEREAL · IV`; bottom `3 agents · Context 31% · /companion`. Background #090e14, border #283741 and prompt #3a4b57, main text #c0cbd4, accent #a4d4c6 and #91bddc, muted #8fa4b2.

B. Intelligence monitor: title INTELLIGENCE MONITOR, LEVEL VIII; large stage-eight visual in #b8b0df; `ETHEREAL / ASCENDANT`, `Coordinating distributed execution`; 10-segment progress bar with first 8 highlighted; six metrics illustrated (Agents 4, Context 31%, Cost $0.042, Tasks 6 / 9, Checkpoint #08, Verification Active). Panel cards #111b25, unfilled bars #26333d. All example metrics illustrative.

C. Distributed network: parent Ethereal (Parent orchestrator), animated children in a two-column grid: Wraith/Implementation/Writing code #87d5b0; Aeon/Research/Retrieving sources #91bce9; Seraph/Verification/Running checks #e4d19a; Relic/Recovery/Awaiting work #8b969e. Branch lines #52646f, borders #2b3944, status ● RUNNING. Separate conceptual four-child horizontal diagram also in approved reference sprite data. When a child is created, it detaches; accepted results merge back. Actual count and activity are event-driven in live app, not fabricated.

## Laboratory CSS and labels
Shell #090e14, border #2a3743, radius 9px, padding 12px, text #a6bbc5, 12px monospace, overflow hidden. Header 10px with 1px spacing, `ETHEREAL SYSTEM / V.05` and status. Arena padding 18px 0 4px; centered; clickable. Parent name 20px bold, 5px tracking; form 10px, 2px tracking, margin 7px; description 11px minimum 29px, margin 14px 0 6px. Bars ten segments 5px high, 4px gap, 8px 4px margin; unfilled #28343f. ORIGIN / stage / SINGULARITY label 9px #70858e. Operation bar 4px. Child section border #293641, margin top 16px padding 12px. Cards flex basis 105px, min 95px max 145px; 1px border, radius 5px, padding 5px 2px; pre 10px/1. Child status tint matches task palette. Footer SIMULATED HARNESS EVENTS / CLICK AN ENTITY, 9px #82929e. Native HTML controller reconstructs original control behavior; ChatGPT host widget chrome is not exported.

## Production components and requirements
Entity renderer; physical animation engine; ten-stage evolution; child entity manager; companion intelligence/session awareness. Event-driven, initial ~8 FPS, reduced motion, configurable FPS, disable, responsive sizing, optional custom packs, idle suspension, mouse/keyboard/slash commands. Default floating workspace; complex workloads optional distributed network. Use authorized read-only context for companion questions without interrupting main agent. Backend, UI, DB and orchestration integration verified per slice. All illustrated metrics are examples; actual context/cost/recovery/verification must be real. This is the full approved design direction, not a declaration that live functionality already exists.
