# Third-party attribution
Keel itself does not bundle third-party skills. `setup.sh` fetches these at pinned commits (packs/sources.lock.json) and installs adapted copies under your KEEL_HOME vault; their licenses apply and are preserved in the vault (`.keel-manifest.json`, original LICENSE files copied with each skill).
| Source | License | Used for |
|---|---|---|
| obra/superpowers | MIT | debugging, TDD, verification, planning, brainstorming skills |
| blader/humanizer | MIT | prose specialist skill |
| pbakaus/impeccable | Apache-2.0 | visual design skill |
| Leonxlnx/taste-skill | MIT | art-direction skill |
| anthropics/claude-plugins-official (frontend-design) | Apache-2.0 | visual design fallback |
| FastMCP (PrefectHQ), pydantic-monty | Apache-2.0 / MIT | Code Mode runtime (installed by `keel cm-setup`) |
Frontmatter of each skill is regenerated at approval (dropped fields recorded); skill bodies are byte-identical to the source.
