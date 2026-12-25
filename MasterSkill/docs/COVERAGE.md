# Capability coverage matrix

Generated 2026-12-02 22:22 by `keel/scripts/coverage_report.py` from the registry. States are read from the database, never asserted by hand.

**Definitions.** *operational*: executed end to end on this machine against fixtures, with its output checked by an independent validator (evidence file recorded); *tested*: executed with checked output (or, for skills, delivered completely in a real Claude Code session); *approved (untested)*: reviewed and installable, no execution evidence; *discovered*: indexed instruction-only candidate, **not reviewed, not installable**; *blocked*: refused by review. Fixture success is not production reliability, and instruction-only skills are not integrations.

Registry: 18,600 capability versions. By state: discovered 17,624, blocked 926, tested 37, operational 11, approved 2.

Domain status: none: 11, operational: 9, tested: 9, approved (untested): 2 (of 31 domains).

| Domain | Status | Providers (state) | Discovered candidates* | Gaps / limits |
|---|---|---|---|---|
| Software: frontend / web | operational | `skill/impeccable` (tested), `skill/frontend-design` (tested), `skill/design-taste-frontend` (tested), `validator/web` (tested), `recipe/chrome-screenshot` (tested), `workflow/webpage-make-and-verify` (operational) | 583 | **not_built**: browser interaction testing (click/type flows); only static DOM, console errors, a11y basics and screenshots. Playwright not installed |
| Software: debugging / testing / planning | tested | `skill/systematic-debugging` (tested), `skill/test-driven-development` (tested), `skill/verification-before-completion` (tested), `skill/writing-plans` (tested), `skill/brainstorming` (tested), `validator/tests-weakened` (tested) | 1,747 | — |
| Software: backend / APIs / databases | tested | `cli/git` (tested) | 1,826 | **missing_binary**: psql/postgres client, docker, podman not installed; sqlite3 present but no vetted sqlite skill approved; **not_built**: no approved backend/API skill; 1,000+ candidates discovered (unreviewed) |
| Software: DevOps / cloud | tested | `cli/git` (tested) | 784 | **missing_binary**: docker, podman, aws, gcloud, az absent (kubectl, terraform, gh present, unverified); **credentials**: cloud accounts not configured |
| Software: mobile | approved (untested) | `cli/adb` (approved) | 354 | **hardware**: no Android device/emulator attached (adb devices empty); **missing_binary**: Flutter/Xcode toolchains absent |
| Software: game development | none | — | 75 | **missing_binary**: godot absent; no approved game skill |
| Software: security review | none | — | 1,365 | **not_built**: Cisco skill-scanner used manually in research; not wired into `keel review`. semgrep/trivy absent |
| Computer control: Linux admin / terminal | none | — | 96 | **not_built**: native Bash is the provider; no approved sysadmin skill |
| Computer control: browser automation | tested | `recipe/chrome-screenshot` (tested), `validator/web` (tested) | 1,317 | **not_built**: no interactive browser driver (Playwright/CDP client) installed or approved |
| Computer control: desktop GUI / accessibility | tested | `recipe/spectacle-screenshot` (tested) | 1,534 | **missing_binary**: xdotool/ydotool absent; KWin does not support grim/wlr protocols; AT-SPI tooling not integrated |
| Computer control: Android | approved (untested) | `cli/adb` (approved) | 238 | **hardware**: no device |
| Research: web research / extraction / citations | operational | `validator/research` (tested), `recipe/pdf-text` (tested), `recipe/ocr-image` (tested), `workflow/research-quote-verification` (operational) | 957 | **not_built**: validator verified against a local HTTP server, not external sites; no approved crawl/extraction skill (firecrawl needs an account) |
| Research: literature / academic | none | — | 93 | **not_built**: OpenAlex/Semantic Scholar clients not integrated; scientific skills discovered, unreviewed |
| Creative: video | operational | `recipe/video-to-mp4` (tested), `recipe/video-to-gif` (tested), `recipe/ffprobe-info` (tested), `validator/video` (tested), `cli/ffmpeg` (tested), `workflow/video-make-and-verify` (operational) | 232 | **missing_binary**: Remotion/Kdenlive/Manim not installed (motion graphics from code unavailable); **not_built**: frame/audio content is checked statistically (decode, black, silence, contact sheet); aesthetic review needs a model viewing the sheet |
| Creative: motion graphics / animation | tested | `recipe/video-to-gif` (tested), `recipe/blender-python` (tested) | 249 | **missing_binary**: remotion, manim absent |
| Creative: image editing / graphics | operational | `recipe/image-resize` (tested), `recipe/image-convert` (tested), `workflow/image-pipeline` (operational) | 524 | **missing_binary**: inkscape absent (vector editing); krita/gimp are GUI-only here |
| Creative: image / video generation | none | — | 1,013 | **hardware**: RTX 3050 Laptop, 4096 MiB VRAM: most current video models and SDXL-class workflows do not fit; **model**: no weights downloaded; ComfyUI not installed |
| Creative: audio / speech / music | tested | `recipe/audio-extract-wav` (tested), `validator/audio` (tested), `cli/whisper-cli` (approved) | 197 | **model**: whisper.cpp present but no ggml model downloaded (transcription untested); **missing_binary**: no TTS engine (piper/kokoro), no music generator; fluidsynth present without a soundfont |
| Creative: 3D modeling / rendering | operational | `recipe/blender-python` (tested), `validator/three-d` (tested), `workflow/3d-make-and-render` (operational) | 816 | **not_built**: textures/animation/rigging not covered; render is Workbench thumbnail |
| Engineering: CAD / BIM / electronics / robotics | tested | `validator/three-d` (tested) | 8 | **missing_binary**: FreeCAD, OpenSCAD, KiCad, ROS absent; BIM none |
| Engineering: simulation / geospatial | tested | `cli/python-science` (tested) | 58 | **missing_binary**: geopandas/QGIS absent |
| Documents: Word / PDF / ebooks | operational | `recipe/pandoc-convert` (tested), `recipe/typst-compile` (tested), `recipe/pdf-to-png` (tested), `recipe/pdf-text` (tested), `validator/doc` (tested), `workflow/document-make-and-render` (operational) | 493 | **license**: Anthropic document skills (pdf/docx/pptx/xlsx) have no license metadata; not approved; **not_built**: ebook (epub) output untested |
| Documents: spreadsheets | operational | `validator/xlsx` (tested), `workflow/spreadsheet-make-and-verify` (operational), `cli/python-science` (tested) | 77 | — |
| Documents: presentations / diagrams / dashboards | operational | `workflow/presentation-make-and-render` (operational), `validator/doc` (tested) | 301 | **missing_binary**: graphviz (dot) and mermaid-cli absent: diagrams unsupported; dashboards need a page + web validator |
| Data / science / ML | operational | `recipe/python-script` (tested), `cli/python-science` (tested), `workflow/data-analysis` (operational) | 2,077 | **missing_binary**: scikit-learn, torch, duckdb absent; matplotlib present but plotting not separately verified |
| Business / marketing / finance / HR / legal | none | — | 1,179 | **not_built**: instruction-only skills discovered (hundreds), none reviewed; no executors; professional-advice limits apply |
| Education | none | — | 47 | **not_built**: discovered candidates only (education-agent-skills, tutor-skills) |
| Personal assistance: documents / drive / sheets / slides | none | — | 817 | **not_built**: claude.ai Google Docs/Sheets/Slides/Drive connectors are connected natively and work outside Keel; not registered as capabilities yet |
| Personal assistance: calendar / email / reminders / automation | none | — | 616 | **credentials**: Calendar/Gmail connectors not connected; official Workspace CLI not installed or authorized; **not_built**: scheduler/jobs/notifications (M9) not implemented |
| Personal assistance: smart home / travel / shopping / India-specific | none | — | 105 | **not_built**: no vetted provider found (smart-home and India-specific skill hits are noise); Home Assistant needs a running instance |
| Authorized software analysis (optional) | none | — | 1,240 | **missing_binary**: gdb present; ghidra, radare2, jadx, frida absent; **not_built**: optional isolated profile not implemented |

\* keyword-matched instruction skills in the registry that are `discovered` only (noisy upper bound).

## Executable capabilities (first-party)

| id | kind | state |
|---|---|---|
| `cli/adb` | cli | approved |
| `cli/ffmpeg` | cli | tested |
| `cli/git` | cli | tested |
| `cli/python-science` | cli | tested |
| `cli/whisper-cli` | cli | approved |
| `mcp/filesystem` | mcp | operational |
| `recipe/audio-extract-wav` | recipe | tested |
| `recipe/blender-python` | recipe | tested |
| `recipe/chrome-screenshot` | recipe | tested |
| `recipe/ffprobe-info` | recipe | tested |
| `recipe/image-convert` | recipe | tested |
| `recipe/image-resize` | recipe | tested |
| `recipe/ocr-image` | recipe | tested |
| `recipe/pandoc-convert` | recipe | tested |
| `recipe/pdf-text` | recipe | tested |
| `recipe/pdf-to-png` | recipe | tested |
| `recipe/python-script` | recipe | tested |
| `recipe/spectacle-screenshot` | recipe | tested |
| `recipe/typst-compile` | recipe | tested |
| `recipe/video-to-gif` | recipe | tested |
| `recipe/video-to-mp4` | recipe | tested |
| `validator/audio` | validator | tested |
| `validator/doc` | validator | tested |
| `validator/json` | validator | tested |
| `validator/prose` | validator | tested |
| `validator/research` | validator | tested |
| `validator/tests-weakened` | validator | tested |
| `validator/three-d` | validator | tested |
| `validator/video` | validator | tested |
| `validator/web` | validator | tested |
| `validator/xlsx` | validator | tested |
| `workflow/3d-make-and-render` | workflow | operational |
| `workflow/data-analysis` | workflow | operational |
| `workflow/document-make-and-render` | workflow | operational |
| `workflow/image-pipeline` | workflow | operational |
| `workflow/presentation-make-and-render` | workflow | operational |
| `workflow/prose-edit-preservation` | workflow | operational |
| `workflow/research-quote-verification` | workflow | operational |
| `workflow/spreadsheet-make-and-verify` | workflow | operational |
| `workflow/video-make-and-verify` | workflow | operational |
| `workflow/webpage-make-and-verify` | workflow | operational |

## Skills in the registry (by state)

| id | state | license |
|---|---|---|
| `skill/brainstorming` | tested | MIT |
| `skill/design-taste-frontend` | tested | MIT |
| `skill/frontend-design` | tested | Apache-2.0 |
| `skill/humanizer` | tested | MIT |
| `skill/impeccable` | tested | Apache-2.0 |
| `skill/systematic-debugging` | tested | MIT |
| `skill/test-driven-development` | tested | MIT |
| `skill/verification-before-completion` | tested | MIT |
| `skill/writing-plans` | tested | MIT |
