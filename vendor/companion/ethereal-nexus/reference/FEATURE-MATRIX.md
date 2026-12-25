# Delivery coverage and limitations

| Approved item | Supplied implementation / evidence | Remaining host work |
|---|---|---|
| All 6 characters, 10 levels, 20 activities, 12 themes | Exact original V5.1 vendor; canonical parent frame tests and palette tests; original sprite artwork and references | Mount actual host renderer, verify terminal font |
| Medium solid pixels, large/XL, task-aware colors | Shared cell compositor, settings, preview and terminal | Native settings/UI |
| Interactive colony | Working browser and ANSI simulation, dynamic rooms, paths, props, agents | Host graph/task/agent snapshots, real UI controls |
| Neural universe | 0–2000 node model, expanding rings, 1/2/N support, camera, smooth repositioning | Host task graph; subgraph strategy for >2000 |
| Living graph / dynamic workflow editing | DAG layers, add/connect/disconnect/remove/rename, live simulation, local atomic validation | Revision/permission checked real mutations, actual editor controls |
| Physical animation lab | 30 named motion studies; all original activities and 8 experiments; 57 distinct choices, all skins and stages; shared renderer | Native lab route, actual UI controls |
| Physical workflow movement | Canonical sprites, assignment travel, articulated limbs, task overlays, packet motion from explicit transfers, child merge path | Map real events and artifact references |
| Agent role-specific motion | Original V5.1 enhanced child implementation, local gestures, station props | Correct real role mapping and explicit cues |
| Full-scene collaboration/greeting/portal/object handling | Visual lab demos; local live overlays for real cues | Additional scene choreography if desired, actual event data, no invented agents |
| Recovery | Simulation inserts recovery node; actual live failed states and graph updates projected | Existing recovery engine authoritative |
| Compaction | Original 6s lab; validated-commit gate live; tests | Host actual committed/failed operations |
| Task progress and verification | Explicit snapshot fields; no fake live success | Source actual progress/evidence; null if unknown |
| Editing during execution | Simulator validated queued edits, cycles, required task reachability, host adapter requests | Host commit validation and approvals |
| Session isolation, replay, event log | Bounded in-memory revision history, replay read-only, stable IDs, timer lifecycle | Durable host history and events if available |
| Drag, pan, zoom, follow | Browser controls; terminal commands; cell camera/hits | Native OpenTUI pointer/key bindings |
| Live performance | Diff, idle/hidden/reduced-motion scheduling, actor culling, CPU benchmark | Real terminal performance measurement and dense workload tuning |
| Nested worlds, multiverse, ghost alternatives | Design requirements and optional direction; parentId metadata; no standalone full nested or multi-session UI | Explicit host capabilities + UI if requested |
| Full obstacle avoidance, sophisticated world physics | Basic visual actor spacing, eased movement, not a pathfinding game engine | Advanced collision logic only if justified by host use |
| Real workflow conditional authoring, split/merge, reassignment | Authoritative topology changes rendered; local editor supports add/edges/remove/rename | Existing workflow APIs / authorization |
| Exact selected chat visuals | Original Ethereal V5.1 preserved unchanged; Nexus adapted to terminal cells, reference screenshots and code | Compare actual native TUI against package, not old simplified Canvas mockups |

All standalone tests are local simulated/structural tests, not live host acceptance. See logs and README for reproducibility and scope.
